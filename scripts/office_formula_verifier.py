"""Evaluate the frozen working file with and without changes to its source data."""
import hashlib
import json
import math
from pathlib import Path
import subprocess

from office_storage import ROOT

CALCULATOR = ROOT/'scripts/office_calc_values.py'


def calculate(workbook, scenario, image, original=None):
    mounts = [(workbook,'/input.xlsx'),(scenario,'/scenario.json'),(CALCULATOR,'/calculate.py')]
    if original is not None:
        mounts.append((original,'/original.xlsx'))
    cmd = ['docker','run','--rm','--pull','never','--network','none','--read-only','--user','65534:65534',
           '--cap-drop','ALL','--security-opt','no-new-privileges','--memory','2g','--pids-limit','180','--cpus','2',
           '--tmpfs','/tmp:rw,nosuid,size=512m','--env','HOME=/tmp']
    for path,target in mounts:
        cmd.extend(['--mount',f'type=bind,src={path.resolve()},dst={target},readonly'])
    result=subprocess.run(cmd+['--entrypoint','python3',image,'-B','/calculate.py'],capture_output=True,timeout=120)
    if result.returncode:
        raise RuntimeError('Native workbook calculation failed: '+result.stderr.decode(errors='replace')[-1500:])
    return json.loads(result.stdout)


def matches(value,reference):
    if isinstance(value,(int,float)) and isinstance(reference,(int,float)):
        return math.isclose(value,reference,rel_tol=1e-7,abs_tol=1e-8)
    return value==reference


def grade_formula(case, directory, manifest, context):
    private=case/'private'
    for name,digest in manifest['verifierFiles'].items():
        if hashlib.sha256((private/name).read_bytes()).hexdigest()!=digest:
            raise ValueError('Frozen formula reference changed')
    if hashlib.sha256(CALCULATOR.read_bytes()).hexdigest()!=manifest['calculatorSha256']:
        raise ValueError('Frozen calculation program changed')
    spec=json.loads((private/'scenario.json').read_bytes())
    expected=json.loads((private/'oracle.json').read_bytes())
    observed=calculate(directory/'receipt/artifacts'/manifest['expectedArtifact'],private/'scenario.json',
                       spec['verifierImage'],case/'public/业务原表.xlsx')
    checks=[{'name':kind+':'+cell,'passed':cell in observed.get(kind,{}) and matches(observed[kind][cell],value),
             'group':kind} for kind,group in expected.items() for cell,value in group.items()]
    raw={'checks':checks,'artifactError':observed.get('artifactError'),'passed_count':sum(c['passed'] for c in checks),
         'total_count':len(checks),'nativeEngineImage':spec['verifierImage']}
    output=directory/'source-evaluation.json'
    output.write_text(json.dumps(raw,ensure_ascii=False,indent=2),encoding='utf8')
    requirements=[{'id':c['name'],'kind':'formula-result','decision':'pass' if c['passed'] else 'fail'} for c in checks]
    requirements.append({'id':'public-inputs','kind':'input-integrity','decision':context['sourceRunInputIntegrity']})
    return {'caseId':manifest['caseId'],'requirements':requirements,'overallAcceptance':
            'pass' if all(c['decision']=='pass' for c in requirements) else 'fail',
            'formalEligible':False,'scope':'Original values and response to source edits on the sealed workbook',
            'sourceResultSha256':hashlib.sha256(output.read_bytes()).hexdigest(),'verifierImageId':spec['verifierImage']}
