import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from pathlib import Path
import json
import subprocess
import sys
from program_batch import home,read,runner,save

def outcome(machine,word):
    front=set(machine['start'])
    for token in [*word,None]:
        while True:
            expanded=front|{target for p in front for target in machine['moves'].get(p,{}).get('@',[])}
            if front==expanded:
                break
            front=expanded
        if token is not None:
            front={target for p in front for target in machine['moves'].get(p,{}).get(token,[])}
    return {value for p in front for value in machine['closingProfiles'].get(p,[])}

def label(left,right):
    if not left and not right:
        return 'noRecord'
    if len(left)>1 or len(right)!=1:
        return 'manual'
    return 'preserve' if left==right else 'migrate'

def score(groups,observed,receipt):
    issues={}
    if receipt['state']=='program_execution_error':
        issues['program']={'reason':'完整程序未能在约定环境载入，无法生成验证器','error':receipt['summary']}
    if observed is None:
        return {'state':'normal_scored','score':0,'full':False,'coreFailures':issues,'execution':receipt,
                'parseSucceeded':bool(issues),'perAnswerSemanticCertificateRequired':False}
    values=[r.get('result') if isinstance(r,dict) else None for r in observed]
    values=[r if isinstance(r,dict) else {} for r in values]
    response=subprocess.run([sys.executable,'-B','-X','utf8',str(Path(__file__).with_name('grade-A112-schema-worker.py'))],
      input=json.dumps([{'schema':v.get('schema'),'checks':g['checks']} for v,g in zip(values,groups)]),
      capture_output=True,text=True,encoding='utf-8',timeout=40,check=True)
    check=json.loads(response.stdout)
    facts={}
    for g,run,out,cell in zip(groups,check,values,observed):
        ok=run['state']=='schema_executed' and not run['wrong']
        if run['state']=='schema_executed' and run['wrong']:
            i,actual,wanted=run['wrong'][0]
            issues[g['id']]={'reason':'执行的验证器错判静默转移或多可达账务档位',
                  'target':g['checks'][i][0],'accepted':actual,'expected':wanted}
        if isinstance(cell,dict) and 'error' in cell:
            issues[g['id']]={'reason':'程序未能处理一份合法的迁移配置','error':cell['error'],'detail':cell['detail']}
        mark=out.get('manualWitness','missing')
        expected=g['minimum']
        if mark is None and expected is not None:
            ok=False
            issues.setdefault(g['id'],{'reason':'错误断言不存在必须人工接管的迁移链','shortestLength':expected})
        elif mark is not None:
            if not isinstance(mark,list) or not all(isinstance(t,str) and t in g['input']['symbols'] for t in mark):
                ok=False
            else:
                decision=label(*(outcome(g['input'][k],mark) for k in ('legacy','current')))
                if decision!='manual' or len(mark)!=expected:
                    ok=False
                    if decision!='manual':
                        issues.setdefault(g['id'],{'reason':'交付的完整链实际不需要人工接管','chain':mark,'decision':decision})
        facts[g['id']]=ok
    total=sum(g['weight'] for g in groups if facts[g['id']])
    return {'state':'normal_scored','score':total,'full':total==100,'coreFailures':issues,'execution':receipt,
            'parseSucceeded':True,'facts':facts,'perAnswerSemanticCertificateRequired':False}

if __name__=='__main__':
    c,a,out=map(Path,sys.argv[1:])
    groups=read(c)['groups']
    body=a.read_text(encoding='utf-8-sig').strip()
    f=chr(96)*3
    if body.startswith(f) and body.endswith(f):
        body=body.split('\n',1)[1][:-3].strip()
    out.parent.mkdir(parents=True,exist_ok=True)
    observed,record=runner.execute(body,[g['input'] for g in groups],out.parent)
    save(out,score(groups,observed,record))
