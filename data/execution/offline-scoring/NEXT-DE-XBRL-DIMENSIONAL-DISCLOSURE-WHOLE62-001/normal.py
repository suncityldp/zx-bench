from pathlib import Path
import json,sys,collections
import xml.etree.ElementTree as ET
from fractions import Fraction
sys.path.insert(0,str(Path(__file__).resolve().parent))
from native_scoring import grade_text
R=Path(__file__).parent
read=lambda p:json.loads(p.read_text(encoding='utf-8-sig'))
text=Path(sys.argv[1]).read_text(encoding='utf-8-sig')
try:a=json.loads(text)
except json.JSONDecodeError as e:
 print(json.dumps({'state':'raw_json_contract_unknown','totalScore':None,'full':None,'businessObserved':False,'modelObserved':False,'errorClass':type(e).__name__,'error':str(e)}));raise SystemExit(0)
gold=read(R/'review-A/reference.json')['disclosure'];nativeExpected=read(R/'host/native.json')
native=grade_text(json.dumps(a.get('native'))if isinstance(a,dict)else'null',nativeExpected);native['maximum']=20;native['sourceRawScore']=native['score'];native['corePass']=native['businessCorePass'];native['scoreScaled']=native['score']/5 if native['formatPass'] else None
expert=a.get('disclosure')if isinstance(a,dict)else None
validList=isinstance(expert,dict)and isinstance(expert.get('acceptedFactIds'),list)and all(type(x)is str for x in expert['acceptedFactIds'])
if not validList:
 print(json.dumps({'state':'disclosure_contract_unknown','totalScore':None,'full':None,'businessObserved':False,'modelObserved':False,'native':dict(native,score=native['scoreScaled']),'expert':{'score':None,'full':None,'unknown':True},'formatContract':{'valid':False,'reason':'Public acceptedFactIds string array missing or malformed.'}}));raise SystemExit(0)
ids=expert['acceptedFactIds'];expected=gold['acceptedFactIds'];counter=collections.Counter(ids);tp=sum(min(counter[k],1)for k in expected);fp=len(ids)-tp;fn=len(expected)-tp;den=2*tp+fp+fn;f1=Fraction(2*tp,den)if den else Fraction(1);score=Fraction(native['score'],5)+80*f1 if native['formatPass']else None
known={x.get('id')for x in ET.parse(R/'public/resources/report.xbrl').getroot()if x.tag=='{urn:zxbench:revenue-dimensions:2026}Revenue'}
setids=set(ids);want=set(expected);falseIds=sorted((setids^want)&known);expectedRoles={x['factId']:set(x['roles'])for x in gold['basis']}
basis=expert.get('basis');basisShape=isinstance(basis,list)and all(isinstance(x,dict)and set(x)=={'factId','roles'}and type(x['factId'])is str and isinstance(x['roles'],list)and all(type(z)is str for z in x['roles'])for x in basis)
proofIssues=[];basisPass=False
if basisShape:
 bid=[x['factId']for x in basis];basisPass=bid==sorted(set(ids))and len(bid)==len(set(bid))
 for b in basis:
  legal=expectedRoles.get(b['factId'],set());ok=bool(b['roles'])and set(b['roles'])<=legal
  if not ok:proofIssues.append({'factId':b['factId'],'kind':'role_witness_not_valid_for_selected_fact','propagatedFromWrongSelection':b['factId']not in want});basisPass=False
else:proofIssues.append({'kind':'basis_contract_missing_or_malformed'})
rootShape=isinstance(a,dict)and set(a)=={'native','disclosure'};discShape=set(expert)=={'acceptedFactIds','basis'};ordering=ids==sorted(set(ids));fmt={'valid':rootShape and discShape and ordering and basisShape and native.get('formatPass',False),'rootKeys':rootShape,'disclosureKeys':discShape,'selectionOrderUnique':ordering,'basisShape':basisShape}
coreFull=setids==want and len(ids)==len(want);strict=(native['strictFull']and coreFull and fmt['valid']and basisPass)if native['formatPass']else None
byFact={k:{'verdict':(k in setids)==(k in want),'errorCategory':None if (k in setids)==(k in want)else'condition_or_scope','expectedAccepted':k in want,'actualAccepted':k in setids}for k in sorted(known)}
r={'state':'normal_scored'if native['formatPass']else'partial_native_contract_unknown','totalScore':float(score)if score is not None else None,'taskScore':float(score)if score is not None else None,'scoreExact':str(score)if score is not None else None,'full':strict,'taskFull':strict,'strictFull':strict,'businessScore':float(score)if score is not None else None,'businessFull':(native['businessCorePass']and coreFull)if native['formatPass']else None,'semanticFull':(native['businessCorePass']and coreFull)if native['formatPass']else None,'businessObserved':native['formatPass'],'modelObserved':True,'modelScore':float(100*f1),'modelFull':coreFull,'native':dict(native,score=native['scoreScaled']),'expert':{'score':float(80*f1),'scoreExact':str(80*f1),'maximum':80,'full':coreFull,'accepted':ids,'expected':expected,'truePositiveCount':tp,'falsePositiveCount':fp,'falseNegativeCount':fn,'byFact':byFact,'proofPass':basisPass,'proofIssues':proofIssues,'actualUnknownFactIds':sorted(setids-known),'duplicates':[k for k,n in counter.items()if n>1]},'formatContract':fmt,'knownFalseFacts':falseIds,'unknownFacts':[],'substantiveErrorFacts':falseIds,'errorKinds':{k:'condition_or_scope'for k in falseIds},'causeGroups':[{'causeId':'observed_source_selection_difference_not_private_causal_diagnosis','affectedFacts':falseIds}]if falseIds else[],'secondaryIssues':proofIssues,'scorePolicy':'Native fixed20 under reused original contract;80multisetF1 actual independent Revenue disclosures. No second numeric proof penalty, no true-negative free points or private-cause claim.'}
print(json.dumps(r,ensure_ascii=False))
