import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from pathlib import Path
from importlib import util
import sys
from program_batch import home,read,save,submission_body

spec=util.spec_from_file_location('sqlite',Path(__file__).with_name('grade-A068.py'))
m=util.module_from_spec(spec);spec.loader.exec_module(m)

def evaluate(spec,query):
    results={g['id']:m.run(query,spec['schemas'],g) for g in spec['groups']}
    problems={}
    for tag,r in results.items():
        if r.get('wrongTaxonomy'):
            k,data=next(iter(r['wrongTaxonomy'].items()))
            problems[tag]={'reason':'派单分配或闭单归属结果不能由实际容量约束与历史时点匹配共同得到','target':k,**data}
        elif any(s in r.get('message','').lower() for s in ('multiple recursive references:', 'recursive reference in a subquery:',
                 'recursive aggregate queries not supported','recursive queries cannot use window functions','circular reference:')):
            problems[tag]={'reason':'所交付 SQL 无法运行负责实际派单匹配的递推','error':r['message']}
    score=sum(g['weight'] for g in spec['groups'] if results[g['id']].get('matched'))
    return {'state':'normal_scored','score':score,'full':score==100,'fixtureReports':results,'coreFailures':problems,
            'parseSucceeded':bool(problems) or any(r['observed'] for r in results.values()),
            'perAnswerSemanticCertificateRequired':False}

if __name__=='__main__':
    c,a,out=map(Path,sys.argv[1:])
    body=submission_body(a.read_text(encoding='utf-8-sig'),('sql','sqlite'))
    out.parent.mkdir(parents=True,exist_ok=True)
    save(out,evaluate(read(c),body))
