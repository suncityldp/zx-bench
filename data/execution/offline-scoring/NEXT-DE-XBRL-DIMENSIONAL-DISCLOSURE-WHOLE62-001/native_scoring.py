import json
TOP={'rows','totalRecognizedCents','recoveredRows','recoveredFootnotes','committedTransactionIds'}
def _keys(x,ks):
 if not isinstance(x,dict) or set(x)!=ks:raise ValueError('Keys differ from public five-field contract')
def _integer(x):
 if type(x) is not int:raise ValueError('Expected JSON integer, not boolean or string')
 return x
def _percent(x):
 x=_integer(x)
 if not 0<=x<=100:raise ValueError('Percentage outside public0..100 contract')
 return x
def _parse(x):
 _keys(x,TOP)
 for k in ['rows','recoveredRows','recoveredFootnotes','committedTransactionIds']:
  if not isinstance(x[k],list):raise ValueError('Expected public arrays')
 _integer(x['totalRecognizedCents'])
 for r in x['rows']:
  _keys(r,{'id','recognizedCents'});_integer(r['recognizedCents'])
  if type(r['id']) is not str:raise ValueError('Expected account ID')
 for r in x['recoveredRows']:
  _keys(r,{'id','status','acceptancePercent','footnoteId'});_percent(r['acceptancePercent'])
  if type(r['id']) is not str or r['status'] not in ['settled','cancelled','deferred'] or r['footnoteId'] is not None and type(r['footnoteId']) is not str:raise ValueError('Invalid recovery row field type or public status')
 for r in x['recoveredFootnotes']:
  _keys(r,{'id','allowRecognition','percent'});_percent(r['percent'])
  if type(r['id']) is not str or type(r['allowRecognition']) is not bool:raise ValueError('Invalid footnote ID or boolean')
 if any(type(t) is not str for t in x['committedTransactionIds']):raise ValueError('Expected transaction ID strings')
 return x
def _recognition(meta,state,notes):
 if state['status']=='deferred':amount=0
 elif state['status']=='cancelled':
  note=notes.get(state['footnoteId']);amount=meta['amountCents']*note['percent']//100 if note is not None and note['allowRecognition'] else 0
 else:amount=meta['amountCents']*state['acceptancePercent']//100
 return -amount if meta['kind']=='credit' else amount
def grade_text(text,expected):
 try:a=_parse(json.loads(text))
 except (ValueError,TypeError,json.JSONDecodeError) as e:return {'score':0,'strictFull':False,'formatPass':False,'businessCorePass':None,'arithmeticPass':None,'state':'public_JSON_contract_failure','error':{'name':type(e).__name__,'message':str(e)}}
 e=_parse(expected);facts=[];diff=[];details=[];calculations=[]
 er={r['id']:r for r in e['recoveredRows']};ar={r['id']:r for r in a['recoveredRows']};en={r['id']:r for r in e['recoveredFootnotes']};an={r['id']:r for r in a['recoveredFootnotes']};ev={r['id']:r for r in e['rows']};av={r['id']:r for r in a['rows']}
 def fact(field,actual,want,kind):
  p=actual==want;facts.append({'field':field,'pass':p})
  if not p:diff.append({'field':field,'kind':kind,'actual':actual,'expected':want})
 def detail(field,actual,want,kind):
  p=actual==want;details.append({'field':field,'pass':p})
  if not p:diff.append({'field':field,'kind':kind,'actual':actual,'expected':want})
 fact('recoveredRows.ids',sorted(ar),sorted(er),'output_coverage');fact('recoveredFootnotes.ids',sorted(an),sorted(en),'output_coverage');fact('rows.ids',sorted(av),sorted(ev),'output_coverage')
 for i in sorted(set(ar)&set(er)):
  r,s=ar[i],er[i];fact('recoveredRows.'+i+'.status',r['status'],s['status'],'effective_status')
  if r['status']==s['status']=='settled':fact('recoveredRows.'+i+'.acceptancePercent',r['acceptancePercent'],s['acceptancePercent'],'effective_acceptance')
  if r['status']==s['status']=='cancelled':
   fact('recoveredRows.'+i+'.footnoteId',r['footnoteId'],s['footnoteId'],'footnote_source')
   if r['footnoteId']==s['footnoteId'] and s['footnoteId'] in en and s['footnoteId'] in an:
    f=s['footnoteId'];fact('recoveredFootnotes.'+f+'.allowRecognition',an[f]['allowRecognition'],en[f]['allowRecognition'],'footnote_permission')
    if en[f]['allowRecognition'] and an[f]['allowRecognition']:fact('recoveredFootnotes.'+f+'.percent',an[f]['percent'],en[f]['percent'],'footnote_rate')
  for k in ['status','acceptancePercent','footnoteId']:detail('recoveredRows.'+i+'.'+k,r[k],s[k],'recovered_detail')
 for f in sorted(set(an)&set(en)):
  for k in ['allowRecognition','percent']:detail('recoveredFootnotes.'+f+'.'+k,an[f][k],en[f][k],'recovered_detail')
 committed_match=set(a['committedTransactionIds'])==set(e['committedTransactionIds']);detail('committedTransactionIds',sorted(set(a['committedTransactionIds'])),sorted(set(e['committedTransactionIds'])),'commit_trace')
 # Static account amounts/kinds are source-bound metadata loaded by the normal driver through this module's adjacent public archive.
 from pathlib import Path
 archive=json.loads((Path(__file__).parent/'host/published-archive.json').read_text(encoding='utf-8'));meta={r['id']:r for r in archive['accounts']};covered=set(ar)==set(er)==set(meta) and set(an)==set(en) and set(av)==set(ev)
 own_arithmetic=None
 if covered:
  for i in sorted(meta):
   want=_recognition(meta[i],ar[i],an);passed=av[i]['recognizedCents']==want;calculations.append({'field':'rows.'+i+'.recognizedCents','actual':av[i]['recognizedCents'],'ownBasisExpected':want,'pass':passed})
   if not passed:diff.append({'field':'rows.'+i+'.recognizedCents','kind':'own_basis_arithmetic','actual':av[i]['recognizedCents'],'expected':want})
  total=sum(r['recognizedCents'] for r in a['rows']);passed=a['totalRecognizedCents']==total;calculations.append({'field':'totalRecognizedCents','actual':a['totalRecognizedCents'],'ownRowsExpected':total,'pass':passed})
  if not passed:diff.append({'field':'totalRecognizedCents','kind':'own_basis_arithmetic','actual':a['totalRecognizedCents'],'expected':total})
  own_arithmetic=all(x['pass'] for x in calculations)
 amount_diagnostics=[{'id':i,'actual':av[i]['recognizedCents'],'sourceCorrectExpected':ev[i]['recognizedCents'],'pass':av[i]['recognizedCents']==ev[i]['recognizedCents']} for i in sorted(set(av)&set(ev))]
 def ordered(xs):return xs==sorted(set(xs))
 ordering=all(ordered([r['id'] for r in a[k]]) for k in ['rows','recoveredRows','recoveredFootnotes']) and ordered(a['committedTransactionIds']);core=all(x['pass'] for x in facts);detail_pass=covered and all(x['pass'] for x in details);secondary=own_arithmetic is True and ordering and (detail_pass if core else True);score=(85 if core else 0)+(15 if secondary else 0)
 return {'score':score,'strictFull':score==100,'formatPass':True,'businessCorePass':core,'arithmeticPass':own_arithmetic,'orderingPass':ordering,'recoveredDetailsPass':detail_pass,'committedIdsPass':committed_match,'secondaryPass':secondary,'recoveryDetailDeductionApplied':core,'state':'source_native_scored','primaryFacts':facts,'detailComparisons':details,'arithmeticComparisons':calculations,'correctSourceAmountComparisonsDiagnosticOnly':amount_diagnostics,'differences':diff,'criteria':[{'id':'recognition_effective_recovery_state','weight':85,'pass':core},{'id':'own_basis_math_order_and_correct_core_details','weight':15,'pass':secondary}],'interpretation':'Recognition-effective state separate from calculation. When state is wrong, correct own-basis arithmetic is not charged for the same propagated money difference; correct-source amount comparisons are diagnostic only. Sorting/detail/commit-trace omissions never block available business facts or become cognition claims by themselves.100requires complete correct states/helpers/amounts/order.'}
