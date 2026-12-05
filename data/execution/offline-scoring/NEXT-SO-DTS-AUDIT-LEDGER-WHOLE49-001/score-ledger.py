import json,re,sys
from pathlib import Path
from decimal import Decimal,InvalidOperation
R=Path(__file__).resolve().parent;gold=json.loads((R/'host/accepted-keys.json').read_text(encoding='utf-8'));expected={r['sumFact']:r for r in gold['answer']['ledger']};universe=gold['universe']
class DeliveryError(ValueError):pass
def dec(v):
 if type(v) not in (int,float,str):raise DeliveryError('Expected numeric decimal scalar')
 try:d=Decimal(str(v))
 except InvalidOperation:raise DeliveryError('Uninterpretable decimal scalar')
 if not d.is_finite():raise DeliveryError('Nonfinite decimal scalar')
 return d
def same_value(a,b):
 if a is None or b is None:return a is None and b is None
 return dec(a)==dec(b)
def concept(s):
 if s.startswith('{'):return s
 if ':' in s:
  pre,local=s.split(':',1)
  return '{'+gold['publicPrefixes'][pre]+'}'+local if pre in gold['publicPrefixes'] else s
 return s
def signature(e):return (e['sourceFact'],concept(e['concept']),dec(e['weight']))
text=sys.stdin.read();value=None;error=None
try:
 stripped=re.sub(r'^```(?:json)?\s*\n([\s\S]*?)\n```\s*$',r'\1',text.strip(),flags=re.I);value=json.loads(stripped)
 if not isinstance(value,dict) or not isinstance(value.get('ledger'),list) or not isinstance(value.get('summary'),dict):raise DeliveryError('Expected ledger array and summary object')
 actual={}
 for row in value['ledger']:
  if not isinstance(row,dict) or not isinstance(row.get('sumFact'),str) or type(row.get('bound')) is not bool or not isinstance(row.get('entries'),list) or 'reportedValue' not in row:raise DeliveryError('Incomplete typed ledger record')
  if row['sumFact'] in actual:raise DeliveryError('Repeated ledger record identifier')
  if row['reportedValue'] is not None:dec(row['reportedValue'])
  for e in row['entries']:
   if not isinstance(e,dict) or not isinstance(e.get('sourceFact'),str) or not isinstance(e.get('concept'),str) or 'weight' not in e or 'value' not in e:raise DeliveryError('Incomplete typed contribution entry')
   dec(e['weight'])
   if e['value'] is not None:dec(e['value'])
  actual[row['sumFact']]=row
 facts=[];passed=0;core_wrong=0;basic_wrong=0;missing=[]
 for fid in universe:
  want=expected.get(fid);row=actual.get(fid)
  if want is None:
   correct=row is None;core=not correct;basic=False;kind='reporting_scope_membership'
  elif row is None:
   correct=False;core=True;basic=False;kind='required_ledger_occurrence_omitted';missing.append(fid)
  else:
   relation=row['bound']==want['bound'] and sorted(signature(e) for e in row['entries'])==sorted(signature(e) for e in want['entries'])
   numbers=same_value(row['reportedValue'],want['reportedValue'])
   if relation:
    by_sig={signature(e):e for e in row['entries']}
    numbers=numbers and all(same_value(by_sig[signature(e)]['value'],e['value']) for e in want['entries'])
   core=not relation;basic=relation and not numbers;correct=relation and numbers;kind='effective_relationship_and_occurrence_scope'
  passed+=int(correct);core_wrong+=int(core);basic_wrong+=int(basic)
  facts.append({'id':fid,'kind':kind,'correct':correct,'coreCorrect':not core,'copiedValueOnlyWrong':bool(basic),'given':row,'expected':want,'jointRecordOneDeduction':True})
 extras=sorted(set(actual)-set(universe))
 for fid in extras:core_wrong+=1;facts.append({'id':fid,'kind':'unrequested_or_invented_ledger_occurrence','correct':False,'coreCorrect':False,'given':actual[fid]})
 header=value.get('accountId')==gold['answer']['accountId'] and value.get('currency')==gold['answer']['currency'];s=value['summary'];true_summary=s==gold['answer']['summary'];pred={'boundCount':sum(r['bound'] for r in value['ledger']),'unboundCount':sum(not r['bound'] for r in value['ledger'])};neutral=not true_summary and core_wrong>0 and s==pred;meta=header and (true_summary or neutral);passed+=int(meta);basic_wrong+=int(not meta)
 facts.append({'id':'header_and_summary','kind':'typed_header_and_derived_summary','correct':header and true_summary,'neutralizedWithoutClaimingCorrect':bool(neutral and header),'given':{'accountId':value.get('accountId'),'currency':value.get('currency'),'summary':s},'expected':{'accountId':gold['answer']['accountId'],'currency':gold['answer']['currency'],'summary':gold['answer']['summary']}})
 denominator=len(universe)+1+len(extras);score=100*passed/denominator
 result={'state':'normal_scored','score':score,'full':score==100,'facts':facts,'coreWrong':core_wrong,'coreMissing':len(missing),'missingLedgerOccurrenceIds':missing,'basicWrong':basic_wrong,'unknown':0,'formatOrProofPoints':0,'pureSummaryOrCopiedValueCannotBePrimary':True,'causalNeutralizedSummary':bool(neutral and header),'constructedRecords':len(actual),'denominator':denominator,'parseError':None}
except (DeliveryError,json.JSONDecodeError,TypeError) as e:result={'state':'delivery_unknown','score':None,'full':None,'facts':[],'coreWrong':None,'basicWrong':None,'unknown':1,'errorClass':type(e).__name__,'parseError':str(e)}
print(json.dumps(result))
