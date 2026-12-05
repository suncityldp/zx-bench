import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from pathlib import Path
import json,subprocess,sys
from program_batch import read,save,home

def evaluate(schema,rules):
    if not isinstance(schema,dict):
        return {'state':'normal_scored','score':0,'full':False,'parseSucceeded':False,'coreFailures':{}}
    grader=Path(__file__).with_name('grade-A108-memoized-jsonschema-worker.py')
    material=[{'schema':schema,'checks':item['checks']} for item in rules['groups']]
    p=subprocess.run([sys.executable,'-B','-X','utf8',str(grader)],input=json.dumps(material),
                     capture_output=True,text=True,encoding='utf-8',timeout=40,check=True)
    results=json.loads(p.stdout)
    n=0
    issues={}
    states={}
    for item,report in zip(rules['groups'],results):
        states[item['id']]=report['state']
        if report.get('wrong'):
            index,valid,expected=report['wrong'][0]
            issues[item['id']]={'reason':'验证器错判了按失败原因进入不同流水状态的恢复轨迹',
                                'fixture':item['checks'][index][0],'accepted':valid,'expected':expected}
        elif report['state']=='schema_executed':
            n+=item['weight']
    return {'state':'normal_scored','score':n,'full':n==100,'parseSucceeded':True,
            'validatorStates':states,'coreFailures':issues,'perAnswerSemanticCertificateRequired':False}

if __name__=='__main__':
    contract,answer,dest=map(Path,sys.argv[1:])
    code=answer.read_text(encoding='utf-8-sig').strip()
    fence=chr(96)*3
    if code.startswith(fence) and code.endswith(fence):
        code=code[code.index('\n')+1:-3].strip()
    try:
        data=json.loads(code)
    except ValueError:
        data=None
    dest.parent.mkdir(parents=True,exist_ok=True)
    save(dest,evaluate(data,read(contract)))

