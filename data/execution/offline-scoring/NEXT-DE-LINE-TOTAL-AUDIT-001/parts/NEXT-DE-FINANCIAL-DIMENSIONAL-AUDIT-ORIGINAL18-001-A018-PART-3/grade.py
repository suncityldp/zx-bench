from pathlib import Path
from fractions import Fraction
import hashlib,json,sys
R=Path(__file__).resolve().parent
def ref(p):return {'path':p.as_posix(),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()}
def save(p,x):
    p.parent.mkdir(parents=True,exist_ok=True)
    with p.open('x',encoding='utf-8') as f:json.dump(x,f,ensure_ascii=False,indent=2);f.write('\n')
ap=Path(sys.argv[1]);out=Path(sys.argv[2]);assert not (out/'normal-grade.json').exists(),'NO_NORMAL_REPLAY'
expected=json.loads((R/'host/qualified-expected.json').read_text(encoding='utf-8'));assert expected['qualified'] is True
gold={x['factId']:x['include'] for x in expected['decisions']}
s=ap.read_text(encoding='utf-8').strip();error=None;result=None
if s.startswith('```'):
    lines=s.splitlines()
    if lines[0].strip().lower() not in ['```','```json'] or lines[-1].strip()!='```':error={'class':'AnswerContractError','phase':'final_delivery','message':'Expected one complete outer JSON fence'}
    else:s='\n'.join(lines[1:-1])
if error is None:
    try:result=json.loads(s)
    except json.JSONDecodeError as e:error={'class':type(e).__name__,'phase':'json_parse','message':str(e)}
answers={}
if error is None:
    if not isinstance(result,dict) or not isinstance(result.get('decisions'),list):error={'class':'AnswerContractError','phase':'returned_shape','message':'Expected decisions array'}
    else:
        for row in result['decisions']:
            if not isinstance(row,dict) or not isinstance(row.get('factId'),str) or type(row.get('include')) is not bool:error={'class':'AnswerContractError','phase':'decision_shape','message':'Expected string factId and Boolean include'};break
            key=row['factId']
            if key not in gold or key in answers:error={'class':'AnswerContractError','phase':'fact_identity','message':'Unknown or duplicate fact id'};break
            answers[key]=row['include']
        if error is None and set(answers)!=set(gold):error={'class':'AnswerContractError','phase':'fact_coverage','message':'Every original fact must have exactly one decision'}
partial=[{'factId':k,'observed':v,'expected':gold[k],'full':v==gold[k]} for k,v in answers.items()]
cases=partial if error is None else []
score=None if error else Fraction(100*sum(c['full'] for c in cases),len(gold))
n={'state':'delivery_or_format_unknown' if error else 'normal_scored','score':None if score is None else float(score),'scoreExact':None if score is None else str(score),'full':None if error else all(c['full'] for c in cases),'mode':'json','cases':cases,'observedPartialDecisions':partial if error else [],'knownFalseDecisions':[x['factId'] for x in partial if not x['full']],'substantiveErrorFacts':[x['factId'] for x in cases if not x['full']],'error':error,'answer':ref(ap),'public':ref(R/'public/complete-input.txt'),'contract':ref(R/'answer-contract.json'),'expected':ref(R/'host/qualified-expected.json'),'grader':ref(Path(__file__)),'actualProgramExecutions':0,'APIJudge':0,'arithmeticProofWitnessFormattingPoints':0,'scope':'Actual financial fact eligibility only; no unique private reasoning cause inferred','oldScoresChanged':False}
if result is not None:save(out/'observed-result.json',result)
save(out/'normal-grade.json',n)
print(json.dumps({k:n[k] for k in ['state','score','scoreExact','full','substantiveErrorFacts','error']}))
