from pathlib import Path
from decimal import Decimal,InvalidOperation
from collections import Counter
import json,sys
R=Path(__file__).resolve().parent
WEIGHTS={'invoice_archive':20,'bank_identity':25,'bank_values':25,'invoice_settlement':20,'euro_scope':10}
def integer_value_eq(a,b):
 if type(a) not in [int,float]:return False
 v=Decimal(str(a));return v.is_finite() and v==v.to_integral_value() and v==b
def evidence_list(x):return [a.strip() for a in x.split(',')] if isinstance(x,str) else x
def evaluate(got):
 expected=json.loads((R/'host/reference.json').read_text(encoding='utf-8'))
 def contract():
  if set(got)!=set(expected) or not isinstance(got['notes'],str) or not isinstance(got['rows'],list) or not isinstance(got['bankRows'],list):return False
  if any(not isinstance(x,dict) or set(x)!=set(expected['rows'][0]) for x in got['rows']):return False
  return all(isinstance(x,dict) and set(expected['bankRows'][0])<=set(x) and isinstance(x['evidence'],(str,list)) and evidence_list(x['evidence']) and all(isinstance(y,str) for y in evidence_list(x['evidence'])) and isinstance(x['account'],str) and (x['currency'] is None or isinstance(x['currency'],str)) and type(x['amount']) in [str,int,float] for x in got['bankRows'])
 if not isinstance(got,dict) or not contract():return {'state':'delivery_contract_unknown','score':None,'full':None,'facts':{},'errorClass':'AnswerSchemaMismatch'}
 basefields=['id','amountCents','date','status'];f1=len(got['rows'])==len(expected['rows']) and integer_value_eq(got['netCents'],expected['netCents']) and all(all(a[k]==b[k] for k in basefields if k!='amountCents') and integer_value_eq(a['amountCents'],b['amountCents']) for a,b in zip(got['rows'],expected['rows']))
 truth={};anchors={}
 for item in expected['bankRows']:
  key=item['evidence'][0].upper();truth[key]=item
  for e in item['evidence']:anchors[e.upper()]=key
 bindings=[];errors=[]
 for i,item in enumerate(got['bankRows']):
  keys={anchors.get(e.strip().upper(),'UNBOUND:'+e) for e in evidence_list(item['evidence'])};key=next(iter(keys)) if len(keys)==1 else 'CONFLICTING:'+str(i);bindings.append((key,item))
  if key not in truth:errors.append({'row':i,'kind':'unbound_or_conflicting_sources'})
 counts=Counter(k for k,_ in bindings);f2=set(counts)==set(truth) and all(v==1 for v in counts.values()) and all(k in truth and item['account'].strip().upper()==truth[k]['account'].upper() for k,item in bindings)
 f3=bool(bindings);value_errors=[]
 for k,item in bindings:
  if k not in truth:f3=False;continue
  target=truth[k];actual=Decimal(str(item['amount']));want=Decimal(target['amount']);ccy=item['currency'].upper() if item['currency'] is not None else None
  if not actual.is_finite() or actual!=want:f3=False;value_errors.append({'key':k,'kind':'sign_condition' if actual.is_finite() and abs(actual)==abs(want) else 'magnitude_or_extraction_unattributed'})
  if ccy!=target['currency']:f3=False;value_errors.append({'key':k,'kind':'currency_evidence_condition'})
 f4=len(got['rows'])==len(expected['rows']) and all(a['id']==b['id'] and ((a['settledCents'] is None and b['settledCents'] is None) or (b['settledCents'] is not None and integer_value_eq(a['settledCents'],b['settledCents']))) and a['covered'] is b['covered'] for a,b in zip(got['rows'],expected['rows']))
 f5=integer_value_eq(got['euroSubtotalCents'],expected['euroSubtotalCents']) and got['allCapturedEuroSumCents'] is None
 facts={'invoice_archive':f1,'bank_identity':f2,'bank_values':f3,'invoice_settlement':f4,'euro_scope':f5};score=sum(WEIGHTS[k] for k,v in facts.items() if v)
 core=[];secondary=[]
 if not f2:core.append('bank_identity')
 if any(x['kind'] in ['sign_condition','currency_evidence_condition'] for x in value_errors):core.append('bank_values')
 if any(x['kind']=='magnitude_or_extraction_unattributed' for x in value_errors):secondary.append('bank_values_magnitude')
 if not f4 and f1 and f2 and f3:
  aligned=len(got['rows'])==len(expected['rows']) and all(a['id']==b['id'] for a,b in zip(got['rows'],expected['rows']))
  if aligned and any(a['covered'] is not b['covered'] or (a['settledCents'] is None)!=(b['settledCents'] is None) for a,b in zip(got['rows'],expected['rows'])):core.append('invoice_settlement_condition')
  else:secondary.append('invoice_settlement_numeric_or_unattributed')
 if got['allCapturedEuroSumCents'] is not None:core.append('unsupported_complete_euro_sum')
 if got['euroSubtotalCents']!=expected['euroSubtotalCents']:secondary.append('euro_subtotal_or_upstream')
 return {'state':'normal_scored','score':score,'full':score==100,'facts':facts,'weights':WEIGHTS,'observedRepresentationOrConditionFailures':core,'secondaryOrUnattributedFailures':secondary,'sourceBindingErrors':errors,'bankValueErrors':value_errors,'unknownIsNeverAutoPass':True,'notesNotKeywordOrStyleScored':True,'scoreMeaning':'Fixed earned value of five distinct requested result groups. No per-occurrence penalties, extra note penalties or max-single-penalty cap. Downstream failures remain linked, not independent cognitive causes.'}
if __name__=='__main__':
 try:
  answer=json.loads(Path(sys.argv[1]).read_text(encoding='utf-8-sig'));result=evaluate(answer)
 except json.JSONDecodeError as e:result={'state':'delivery_contract_unknown','score':None,'full':None,'facts':{},'errorClass':type(e).__name__,'error':str(e)}
 except (KeyError,TypeError,InvalidOperation) as e:result={'state':'delivery_contract_unknown','score':None,'full':None,'facts':{},'errorClass':type(e).__name__,'error':str(e)}
 print(json.dumps(result,ensure_ascii=False))
