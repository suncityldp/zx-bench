import json
FIELDS=['sourceEventId','recipient','phone','postalCode','addressLines']

def _parse(x):
 if not isinstance(x,dict) or set(x)!={'orders'} or not isinstance(x['orders'],list):raise ValueError('Expected one object with orders array')
 for r in x['orders']:
  if not isinstance(r,dict) or set(r)!=set(['orderId','uncertainFields']+FIELDS):raise ValueError('Order keys differ from public contract')
  if type(r['orderId']) is not str:raise ValueError('orderId must be a string')
  for f in FIELDS[:-1]:
   if r[f] is not None and type(r[f]) is not str:raise ValueError(f+' must be string or null')
  if r['addressLines'] is not None and (not isinstance(r['addressLines'],list) or any(type(v) is not str for v in r['addressLines'])):raise ValueError('addressLines must be string array or null')
  if not isinstance(r['uncertainFields'],list) or any(type(f) is not str or f not in FIELDS for f in r['uncertainFields']):raise ValueError('uncertainFields must contain public field names')
 return x

def grade_text(text,expected):
 try:a=_parse(json.loads(text))
 except (ValueError,TypeError,json.JSONDecodeError) as ex:return {'score':0,'strictFull':False,'formatPass':False,'businessCorePass':None,'arithmeticPass':None,'orderingPass':None,'state':'public_JSON_contract_failure','error':{'name':type(ex).__name__,'message':str(ex)}}
 e=_parse(expected);ar={r['orderId']:r for r in a['orders']};er={r['orderId']:r for r in e['orders']};facts=[];diff=[]
 def fact(field,actual,want,kind):
  ok=actual==want;facts.append({'field':field,'pass':ok})
  if not ok:diff.append({'field':field,'kind':kind,'actual':actual,'expected':want})
 ids=[r['orderId'] for r in a['orders']];fact('orders.ids',sorted(ids),sorted(er),'output_coverage')
 for oid in sorted(set(ar)&set(er)):
  for f in FIELDS:fact(oid+'.'+f,ar[oid][f],er[oid][f],'selected_event' if f=='sourceEventId' else 'guaranteed_field')
  fact(oid+'.uncertainFields',sorted(set(ar[oid]['uncertainFields'])),sorted(er[oid]['uncertainFields']),'uncertainty_classification')
 ordering=ids==sorted(set(ids)) and all(r['uncertainFields']==sorted(set(r['uncertainFields'])) for r in a['orders']);core=all(f['pass'] for f in facts);score=(85 if core else 0)+(15 if ordering else 0)
 return {'score':score,'strictFull':score==100,'formatPass':True,'businessCorePass':core,'arithmeticPass':None,'orderingPass':ordering,'secondaryPass':ordering,'state':'source_native_scored','primaryFacts':facts,'differences':diff,'criteria':[{'id':'identified_event_and_fieldwise_guarantees','weight':85,'pass':core},{'id':'public_array_ordering','weight':15,'pass':ordering}],'interpretation':'All source fields and uncertainty classification are semantic. A valid null is never automatically correct. Ordering is separate and never blocks available semantic facts. No proof or calculation task; primary error has one fixed aggregate deduction, not a deduction per propagated field.'}
