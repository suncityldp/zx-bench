"""Author and score a Compose override against three isolated configuration renders."""
import json
import os
import shutil
import subprocess
import sys
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory

import yaml


SID = 'SO-CN-033'
VERSION = '2.0.0-compose-release-overlay'
ALLOWED = {
    'web': {'ports','environment','volumes'},
    'api': {'ports','environment','volumes','depends_on'},
    'migrate': {'profiles'},
    'export': {'profiles','depends_on'},
}
class OverlayLoader(yaml.SafeLoader):
    pass


def tagged(loader,node):
    if isinstance(node,yaml.MappingNode):
        return loader.construct_mapping(node)
    if isinstance(node,yaml.SequenceNode):
        return loader.construct_sequence(node)
    return loader.construct_scalar(node)


OverlayLoader.add_constructor('!override',tagged)
OverlayLoader.add_constructor('!reset',tagged)


def read(path):
    return json.loads(path.read_text('utf-8-sig'))


def save(path,data):
    with path.open('x',encoding='utf-8') as output:
        output.write(data if isinstance(data,str) else json.dumps(data,ensure_ascii=False,indent=2)+'\n')


def ref(path):
    path = Path(path)
    return dict(path=path.as_posix(),sha256=sha256(path.read_bytes()).hexdigest())


def overlay_text(answer):
    text = answer.strip()
    if text.startswith('```') and text.endswith('```'):
        text = text.split('\n',1)[1][:-3]
    parsed = yaml.load(text,Loader=OverlayLoader)
    if not isinstance(parsed,dict) or set(parsed)!={'services'} or not isinstance(parsed['services'],dict):
        raise ValueError('expected an override with only services')
    for service,fields in parsed['services'].items():
        if service not in ALLOWED or not isinstance(fields,dict) or not fields.keys()<=ALLOWED[service]:
            raise ValueError('unknown service or unapproved overlay field')
    return text


def render(directory,context):
    environment = {key:os.environ[key] for key in ('SystemRoot','WINDIR','PATH','ProgramFiles','ProgramData') if key in os.environ}
    environment.update(TEMP=str(directory),TMP=str(directory),**context['env'])
    command = [shutil.which('docker') or 'docker','compose','--ansi','never','--project-name','ledger-audit','--project-directory',str(directory),
               '--env-file',str(directory/'empty.env'),'-f','base.yml','-f','override.yml']
    if context['profile']:
        command += ['--profile',context['profile']]
    run = subprocess.run(command+['config','--format','json'],cwd=directory,env=environment,
                         timeout=12,encoding='utf-8',capture_output=True)
    return json.loads(run.stdout) if run.returncode==0 else None


def mounts(service):
    return {entry['target']:(entry.get('type'),entry.get('source'),entry.get('read_only',False))
            for entry in service.get('volumes',[])}


def dependencies(service):
    return {key:(val.get('condition'),val.get('required',True))
            for key,val in service.get('depends_on',{}).items()}


CHECKS = dict(services=15,listener=20,environment=20,volumes=20,readiness=25)


def observations(model,ctx):
    services = (model or {}).get('services',{})
    web,api,migrate,export = (services.get(key,{}) for key in ('web','api','migrate','export'))
    handoff = ctx['profile']=='handoff'
    listeners = web.get('ports') or []
    right_ports = (len(listeners)==1 and not api.get('ports') and
                   (listeners[0].get('host_ip'),str(listeners[0].get('published')),listeners[0].get('target'),
                    listeners[0].get('protocol','tcp'))==('127.0.0.1',str(ctx['port']),80,'tcp'))
    volumes_ok = (mounts(web)=={'/etc/site':('volume','web_release',True),'/srv/docs':('volume','docs',True)}
                  and mounts(api)=={'/var/lib/ledger':('volume','ledger_'+ctx['color'],False),
                                   '/var/log/ledger':('volume','audit',True)})
    readiness_api = dependencies(api)
    expected_api = {'db':('service_healthy',True)}
    if handoff or 'migrate' in readiness_api:
        expected_api['migrate'] = ('service_completed_successfully',False)
    readiness_ok = (readiness_api==expected_api and dependencies(web)=={'api':('service_healthy',True)}
        and (not handoff or (dependencies(export)=={'api':('service_healthy',True),
                     'migrate':('service_completed_successfully',True)} and dependencies(migrate)=={'db':('service_healthy',True)})))
    expected_services = {'web','api','db'}|({'migrate','export'} if handoff else set())
    return dict(services=set(services)==expected_services and (not handoff or
                  (migrate.get('profiles')==['handoff'] and export.get('profiles')==['handoff'])),
        listener=right_ports,
        environment=web.get('environment')==dict(BRAND='CityArchive',TRACK=ctx['track'],NOTICE=ctx['notice'])
                    and api.get('environment')==dict(STORE='db',BATCH=ctx['batch']),
        volumes=volumes_ok,readiness=readiness_ok)


def grade(answer,contract):
    try:
        overlay = overlay_text(answer)
    except (ValueError,yaml.YAMLError,IndexError,TypeError):
        return dict(sourceId=SID,sourceVersion=VERSION,state='answer_unparsed',formatWeight=0,
                    businessObserved=False,businessFull=None,businessScore=None,score=None)
    cases = []
    contexts = contract['contexts']
    with TemporaryDirectory(prefix='compose-render-') as temporary:
        directory = Path(temporary)
        save(directory/'empty.env','')
        save(directory/'base.yml',contract['base'])
        save(directory/'override.yml',overlay)
        for ctx in contexts:
            model = render(directory,ctx)
            for target,passed in observations(model,ctx).items():
                cases.append(dict(context=ctx['name'],target=target,passed=passed,rendered=model is not None,
                                  weight=CHECKS[target]/len(contexts),axis='business'))
    score = round(sum(case['weight'] for case in cases if case['passed']),8)
    return dict(sourceId=SID,sourceVersion=VERSION,state='normal_scored',formatWeight=0,
                businessObserved=True,businessFull=score==100,businessScore=score,score=score,cases=cases)


contract,answer,output=map(Path,sys.argv[1:])
save(output,grade(answer.read_text('utf-8-sig'),read(contract)))
