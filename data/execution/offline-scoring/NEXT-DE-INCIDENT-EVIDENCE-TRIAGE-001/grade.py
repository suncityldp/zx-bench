
from pathlib import Path
import json,subprocess,sys

sys.path.insert(0,str(Path(__file__).resolve().parent))
from operation import score_answer as component_grade
from grade_redesign import parse_format

def read(p):return json.loads(Path(p).read_text(encoding='utf-8-sig'))
def save(p,data):
    with p.open('x',encoding='utf-8') as f:json.dump(data,f,ensure_ascii=False,indent=2)

def grade(contract, raw, directory):
    try:answer=parse_format(raw.strip(),{'format':'json'})
    except ValueError:answer=None
    fmt=isinstance(answer,dict) and isinstance(answer.get('baseline'),dict) and isinstance(answer.get('operation'),dict)
    if not fmt:
        return {'state':'normal_scored','score':0,'full':False,'parseSucceeded':False,'facts':{}}
    baseline_answer=directory/'baseline.json'
    baseline_out=directory/'baseline-grade.json'
    save(baseline_answer,answer['baseline'])
    cmd=[{'{answer}':str(baseline_answer),'{output}':str(baseline_out)}.get(p,p) for p in [str(Path(__file__).resolve().parent.parent/'retained-content/grade.mjs') if a=='@baseline-entry' else str(Path(__file__).resolve().parent/'baseline.json') if a=='@baseline-task' else a for a in contract['baselineGrader']]]
    subprocess.run(cmd,check=True,capture_output=True,encoding='utf-8')
    orig=read(baseline_out)
    op=component_grade(json.dumps(answer['operation'],ensure_ascii=False),contract['operation'])
    whole=orig['state']=='normal_scored' and isinstance(orig['score'],(int,float))
    return {'state':'normal_scored' if whole else 'component_grade_unavailable',
      'score':min(orig['score'],op['score']) if whole else None,'full':bool(whole and orig['full'] and op['full']),
      'parseSucceeded':True,'facts':{'retained':orig['full'],**op['facts']},'partScores':{'retained':orig['score'],'operation':op['score']},
      'gradingCoverage':'whole_source','perAnswerSemanticCertificateRequired':False}

if __name__=='__main__':
    contract,answer,dst=map(Path,sys.argv[1:])
    save(dst,grade(read(contract),answer.read_text(encoding='utf-8-sig'),dst.parent))
