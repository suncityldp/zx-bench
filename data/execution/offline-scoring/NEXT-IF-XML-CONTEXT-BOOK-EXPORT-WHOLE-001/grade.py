from pathlib import Path
import datetime,hashlib,json,sys,xml.etree.ElementTree as ET
R=Path(__file__).parent

def read(p):return json.loads(Path(p).read_text(encoding='utf-8-sig'))
def ref(p):
 p=Path(p);return {'path':p.as_posix(),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()}
def save(p,x):
 p=Path(p);p.parent.mkdir(parents=True,exist_ok=True)
 with p.open('x',encoding='utf-8')as f:json.dump(x,f,ensure_ascii=False,indent=2);f.write('\n')
def sig(e):
 text=e.text or ''
 if len(e) and not text.strip():text=''
 return [e.tag,dict(e.attrib),text,[[sig(c),c.tail if c.tail and c.tail.strip()else'']for c in e]]
def children(e,tag):return []if e is None else[e for e in e if e.tag==tag]
def cleanContainer(e):return e is not None and not(e.text or'').strip()and all(not(x.tail or'').strip()for x in e)
def fields(e):
 if e is None:return None
 if e.attrib or len(e)!=6 or any(len(x)for x in e):return None
 d={}
 for x in e:
  if x.tag in d:return None
  if x.attrib=={'null':'true'} and not(x.text or''):d[x.tag]=None
  elif not x.attrib:d[x.tag]=x.text or''
  else:return None
 return d if set(d)=={'id','title','author','year','priceCents','note'}else None

def grade(answer):
 catalog=read(R/'contract.json')
 expectedNative=catalog['expectedNativeRecords']
 expectedRoot=ET.parse(R/'transformed.xml').getroot()
 content=answer.read_text(encoding='utf-8-sig')
 base={'caseId':'X99','answerArtifact':ref(answer)}
 unknownReason=None if content.strip() else 'answer_capture_unknown'
 if unknownReason:
  result={**base,'state':unknownReason,'taskScore':None,'totalScore':None,'taskFull':None,'full':None,'modelScore':None,'modelFull':None,'businessObserved':False,'modelObserved':False};return result
 try:root=ET.fromstring(content)
 except ET.ParseError as error:
  result={**base,'state':'xml_parse_unknown','taskScore':None,'totalScore':None,'taskFull':None,'full':None,'modelScore':None,'modelFull':None,'businessObserved':False,'modelObserved':False,'captureSucceeded':True,'parseSucceeded':False,'errorClass':type(error).__name__,'error':str(error),'formatContract':{'valid':False,'errorClass':type(error).__name__,'error':str(error)},'notAnObservedObjectError':True};return result
 ns=children(root,'native');ts=children(root,'transformed');native=ns[0]if len(ns)==1 else None;transformed=ts[0]if len(ts)==1 else None;recordRoots=children(native,'records');recordsRoot=recordRoots[0]if len(recordRoots)==1 else None;records=children(recordsRoot,'record');normalized=[fields(e)for e in records];ids=[v.get('id')if v is not None else None for v in normalized];byId={v['id']:v for v in normalized if v is not None};facts={};errors={};details={}
 facts['n01']=ids==[x['id']for x in expectedNative]and len(byId)==2 and recordsRoot is not None and not recordsRoot.attrib and len(recordsRoot)==2
 for key,index in [('n02',0),('n03',1)]:
  wanted=expectedNative[index];got=byId.get(wanted['id']);facts[key]=got is not None and all(got[k]==wanted[k]for k in ['title','author','year','priceCents'])
 facts['n04']=all(byId.get(x['id'])is not None and byId[x['id']]['note']==x['note']for x in expectedNative)and len(records)==2 and all(v is not None for v in normalized)
 resultRoots=children(transformed,'results');results=resultRoots[0]if len(resultRoots)==1 else None;packetIds=[x.get('id')for x in children(results,'packet')];groups=[]
 for i,pid in enumerate(['P1','P2','P3','P4']):
  ident=f'e{i*2+1:02}';payload=f'e{i*2+2:02}';want=next(x for x in expectedRoot if x.get('id')==pid);packets=[]if results is None else[x for x in results if x.tag=='packet'and x.get('id')==pid];packet=packets[0]if len(packets)==1 else None;entries=children(packet,'entry');wentry=want[0];identityFields=['doc','kind','id','rev'];chosen=entries[0]if len(entries)==1 else None
  identityCorrect=packet is not None and len(packet)==1 and chosen is not None and all(chosen.get(k)==wentry.get(k)for k in identityFields)
  facts[ident]=identityCorrect;facts[payload]=identityCorrect and sig(packet)==sig(want)
  wantedIdentity={k:wentry.get(k)for k in identityFields};actualIdentity=[{k:x.get(k)for k in identityFields}for x in entries];actualObjectWrong=bool(entries)and not identityCorrect
  details[pid]={'expectedIdentity':wantedIdentity,'actualIdentities':actualIdentity,'identityCorrect':identityCorrect,'payloadCorrect':facts[payload],'objectAssociationWrong':actualObjectWrong,'wholePacket':sig(packet)if packet is not None else None}
  bad=[k for k in [ident,payload]if not facts[k]]
  if bad:
   category='object_or_evidence_representation'if actualObjectWrong else'important_delivery_omission'if not identityCorrect else'payload_or_serialization_only'
   for k in bad:errors[k]=category
   groups.append({'deliveryGroup':pid,'affectedFacts':bad,'deduction':sum(x['weight']for x in catalog['facts']if x['id']in bad),'reason':'One actual lost packet delivery value, not a claimed internal mental cause. Dependent payload earns no free completion when the selected object is wrong.','internalModelCause':'unknown'})
 for k in ['n01','n02','n03','n04']:
  if not facts[k]:errors[k]='native_contract_only'
 weights={x['id']:x['weight']for x in catalog['facts']};nativeScore=sum(weights[k]for k,v in facts.items()if k.startswith('n')and v);expertScore=sum(weights[k]for k,v in facts.items()if k.startswith('e')and v);businessFull=all(facts.values());formatValid=root.tag=='delivery'and not root.attrib and [x.tag for x in root]==['native','transformed']and len(ns)==len(ts)==1 and not native.attrib and not transformed.attrib and [x.tag for x in native]==['records']and [x.tag for x in transformed]==['results']and results is not None and not results.attrib and len(results)==4 and packetIds==['P1','P2','P3','P4']and all(cleanContainer(e)for e in [root,native,transformed,recordsRoot,results,*records])
 total=nativeScore+expertScore;primary=[f'e{i*2+1:02}'for i in range(4)];primaryErrors=[k for k in primary if errors.get(k)=='object_or_evidence_representation'];expertFull=all(v for k,v in facts.items()if k.startswith('e'));result={**base,'state':'normal_scored','taskScore':total,'totalScore':total,'taskFull':businessFull and formatValid,'full':businessFull and formatValid,'native':{'score':nativeScore,'maximum':20,'full':all(v for k,v in facts.items()if k.startswith('n'))},'expert':{'score':expertScore,'maximum':80,'full':expertFull},'modelScore':expertScore/80*100,'modelFull':expertFull,'businessFull':businessFull,'businessObserved':True,'modelObserved':True,'captureSucceeded':True,'parseSucceeded':True,'formatContract':{'valid':formatValid,'notUsedAsCognitiveError':True},'factVerdicts':facts,'falseFacts':[k for k,v in facts.items()if not v],'errorKinds':errors,'packetOutcomes':details,'deliveryLossGroups':groups,'substantiveErrorFacts':primaryErrors,'businessCorePass':False if primaryErrors else True if all(facts[k]for k in primary)else None};return result

answer,out=map(Path,sys.argv[1:]);result=grade(answer);result['score']=result['totalScore'];save(out,result)
