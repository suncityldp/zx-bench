import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from pathlib import Path
import subprocess
import json
import sys
from program_batch import home,read,save,runner,submission_body

def evaluate(groups, observed, execution):
    if observed is None:
        return {'state':'normal_scored','score':0,'full':False,'parseSucceeded':False,'coreFailures':{},
                'execution':execution,'perAnswerSemanticCertificateRequired':False}
    packet=[{'schema':a.get('result'),'checks':g['checks']} for a,g in zip(observed,groups)]
    run=subprocess.run([sys.executable,'-B','-X','utf8',str(Path(__file__).with_name('grade-A111-channel-schema-worker.py'))],input=json.dumps(packet),
                       capture_output=True,text=True,encoding='utf-8',timeout=40,check=True)
    grades=json.loads(run.stdout);facts={};failures={}
    for a,g,result in zip(observed,groups,grades):
        name=g['id']
        facts[name]=result['state']=='schema_executed' and not result['wrong']
        if result['state']=='schema_executed' and result['wrong']:
            i,actual,expected=result['wrong'][0]
            failures[name]={'reason':'实际验证器错误接受或拒绝了带跨版通道占用或陈旧撤销的业务回执',
                            'fixture':g['checks'][i][0],'accepted':actual,'expected':expected}
        elif 'error' in a:
            failures[name]={'reason':'生成程序未能处理一份合法的批次策略','error':a['error'],'detail':a['detail']}
    score=sum(g['weight'] for g in groups if facts[g['id']])
    return {'state':'normal_scored','score':score,'full':score==100,'parseSucceeded':True,'facts':facts,
            'validatorStates':[a['state'] for a in grades],'coreFailures':failures,
            'execution':execution,'perAnswerSemanticCertificateRequired':False}

if __name__=='__main__':
    c,a,out=map(Path,sys.argv[1:])
    groups=read(c)['groups']
    code=submission_body(a.read_text(encoding='utf-8-sig'),('python','py'))
    out.parent.mkdir(parents=True,exist_ok=True)
    answers,record=runner.execute(code,[g['input'] for g in groups],out.parent)
    save(out,evaluate(groups,answers,record))
