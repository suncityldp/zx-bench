from pathlib import Path
import hashlib,importlib.util,json,sys
R=Path(__file__).resolve().parent
def read(p):return json.loads(p.read_text(encoding='utf-8-sig'))
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
answer,output=map(Path,sys.argv[1:3]);assert not output.exists(),'NO_NORMAL_REPLAY'
try:text=answer.read_text(encoding='utf-8');capture={'available':True,'decoded':True}
except (OSError,UnicodeError) as error:text=None;capture={'available':False,'decoded':False,'errorClass':type(error).__name__,'error':str(error)}
if text is None:result={'state':'artifact_capture_unknown','score':None,'full':None,'businessObserved':False,'capture':capture}
else:
 spec=importlib.util.spec_from_file_location('frozen_quorum25',R/'scoring.py');scorer=importlib.util.module_from_spec(spec);spec.loader.exec_module(scorer)
 graded=scorer.grade_text(text,read(R/'reference.json'))
 result={'state':'normal_scored','score':graded['score'],'full':graded['strictFull'],'businessObserved':True,'businessCorePass':graded['businessCorePass'],'formatOnlyNonFull':graded['formatPass'] is False,'formatParseSuccess':graded['formatPass'],'cases':[{'id':c['id'],'testIndex':i,'full':c['pass'],'weight':c['weight']} for i,c in enumerate(graded.get('criteria',[]))],'sourceGrade':graded,'capture':capture}
result.update(sourceId='NEXT-DE-QUORUM-DELIVERY-EVIDENCE-001',sourceVersion='3.0.0-quorum-evidence-draft',gradingCoverage='whole_source',providerCompletionObserved=None,oldScoresChanged=False)
output.parent.mkdir(parents=True,exist_ok=True)
with output.open('x',encoding='utf-8') as f:json.dump(result,f,ensure_ascii=False,indent=2);f.write('\n')
print(json.dumps({k:result[k] for k in ['state','score','full']}))
