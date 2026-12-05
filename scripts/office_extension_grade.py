"""Score a sealed extension submission. Panel verdicts and evidence remain bound to the receipt."""
import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import uuid4

from office_storage import ROOT
from office_run_packet import sha


def run_container(image,mounts,args):
    command=['docker','run','--rm','--pull','never','--network','none','--read-only','--user','65534:65534',
             '--cap-drop','ALL','--security-opt','no-new-privileges','--pids-limit','128','--memory','1500m',
             '--tmpfs','/tmp:rw,nosuid,nodev,size=384m','--env','HOME=/tmp']
    for origin,dest,readonly in mounts:
        command+=['--mount',f'type=bind,src={origin},dst={dest}'+(',readonly' if readonly else '')]
    return subprocess.run(command+[image,*args],capture_output=True,timeout=180)


def grade(case,run,manifest,context):
    private=case/'private'
    for name,digest in manifest['verifierFiles'].items():
        if sha(private/name)!=digest:
            raise ValueError('Office grader contract changed: '+name)
    frozen=run/'receipt/artifacts'
    if manifest['verifierArgument']=='business-table':
        p=run_container(manifest['inspectorImage'],[(private,'/contract',True),(frozen,'/submitted',True)],
                        ['python','-B','/contract/cells.py','/submitted/result.xlsx','/contract/oracle.json'])
        if p.returncode:raise RuntimeError(p.stderr.decode(errors='replace')[-1000:])
        source=json.loads(p.stdout)
    else:
        values=run/'office-values';values.mkdir(exist_ok=True)
        ocr_file=values/'embedded-text.json'
        if not ocr_file.exists():
            ocr_root=run/'office-ocr';ocr_root.mkdir(exist_ok=True)
            p=run_container(manifest['inspectorImage'],[(frozen,'/submitted',True),(ocr_root,'/ocr',False),
                            (ROOT/'scripts/office_extension_media.py','/media-reader.py',True)],['python','-B','/media-reader.py',*manifest['files'].values()])
            if p.returncode:raise RuntimeError(p.stderr.decode(errors='replace')[-1000:])
            observed=json.loads(p.stdout)
            media=observed['media']
            if not observed['content']:
                source_file=run/'source-evaluation.json'
                source_file.write_text(json.dumps({'checks':[],'scoring':{'output_gate_failures':['no readable new business content']}}),encoding='utf8')
                return {'caseId':manifest['caseId'],'requirements':[{'id':'required-content','kind':'source-check','decision':'fail'},
                    {'id':'public-inputs','kind':'input-integrity','decision':context['sourceRunInputIntegrity']}],
                    'overallAcceptance':'fail','verifierImageId':manifest['inspectorImage'],'sourceResultSha256':sha(source_file),'formalEligible':False}
            if media:
                text=subprocess.check_output(['powershell.exe','-NoProfile','-ExecutionPolicy','Bypass','-File',
                    str(ROOT/'scripts/office_extension_ocr.ps1'),str(ocr_root)],timeout=180)
                recognized=json.loads(text.decode('utf-8-sig'))
                for item in media:item['ocr']=recognized[item['image']]
            ocr_file.write_text(json.dumps(media,ensure_ascii=False),encoding='utf8')
        for name in context['artifactNames']:
            if Path(name).suffix.lower() not in ('.xlsx','.xlsm','.xls'):continue
            output=values/Path(name).parent;output.mkdir(parents=True,exist_ok=True)
            converted=output/(Path(name).stem+'.xlsx')
            if converted.is_file():continue
            p=run_container(manifest['calcImage'],[(frozen,'/submitted',True),(output,'/values',False)],
                            ['soffice','-env:UserInstallation=file:///tmp/lo','--headless','--convert-to','xlsx','--outdir','/values','/submitted/'+name])
            if p.returncode==125:raise RuntimeError('Office workbook calculation container unavailable')
            with (run/'office-values.log').open('ab') as out:out.write(p.stdout+p.stderr)
        criteria=json.loads((private/'criteria.json').read_bytes())
        checks=[]; evidence={}
        def ballot_for(provider):
            verdicts=list(run.glob('panel-'+provider+'-*/verdicts.json'))
            if not verdicts:
                attempt=uuid4().hex[:12]
                tsx=ROOT/'apps/server/node_modules/tsx/dist/cli.mjs'
                if not tsx.exists():tsx=ROOT/'node_modules/tsx/dist/cli.mjs'
                subprocess.run(['node',str(tsx),str(ROOT/'scripts/office-extension-judge.mts'),provider,str(case),str(run),attempt],
                               cwd=ROOT,check=True)
                verdicts=[run/('panel-'+provider+'-'+attempt)/'verdicts.json']
            if len(verdicts)!=1:raise ValueError('Ambiguous office panel verdicts')
            return provider,verdicts[0],json.loads(verdicts[0].read_bytes())
        with ThreadPoolExecutor(max_workers=2) as pool:
            ballots=list(pool.map(ballot_for,('deepseek','qwen')))
        for provider,file,ballot in ballots:
            votes={v['id']:v for v in ballot['verdicts']}
            if len(votes)!=len(criteria) or set(votes)!={c['id'] for c in criteria}:raise ValueError('Office judge omitted a criterion')
            evidence[provider]={'file':file.relative_to(run).as_posix(),'sha256':sha(file)}
            for c in criteria:
                passed=votes[c['id']]['met'] if c['score']>0 else not votes[c['id']]['met']
                for point in range(abs(c['score'])):
                    checks.append({'name':f"{provider}/{c['id']}/{point}",'passed':passed})
        source={'checks':checks,'panel':evidence}
    file=run/'source-evaluation.json'
    file.write_text(json.dumps(source,ensure_ascii=False),encoding='utf8')
    requirements=[{'id':r['name'],'kind':'source-check','decision':'pass' if r['passed'] else 'fail'} for r in source['checks']]
    requirements.append({'id':'public-inputs','kind':'input-integrity','decision':context['sourceRunInputIntegrity']})
    return {'caseId':manifest['caseId'],'requirements':requirements,'overallAcceptance':'pass' if all(r['decision']=='pass' for r in requirements) else 'fail',
            'sourceResultSha256':sha(file),'verifierImageId':manifest['inspectorImage'],'formalEligible':False}
