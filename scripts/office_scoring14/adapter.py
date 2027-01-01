"""Runtime adapter for the eight Office Files 2.1 spreadsheet cases.
The caller is the existing verifier in its own sandbox. No file is opened by this adapter.
"""
from layout_v3 import score
from copy import deepcopy
def snapshot(values, formulas):
 """Pair the existing verifier's matching LibreOffice recalc outputs. Skip hidden boilerplate only via business roles."""
 assert values.sheetnames==formulas.sheetnames
 result={}
 for sheet in values:
  refs=formulas[sheet.title];target=result[sheet.title]={}
  for row in sheet.iter_rows():
   for cell in row:
    if cell.value in (None,''):continue
    target[cell.coordinate]=[cell.value,refs[cell.coordinate].data_type=='f']
 return result
def revise(task, evaluation, actual, counterfactual=None):
 """Run after original criterion generation, before the original frozen denominator is applied.
 actual and counterfactual are snapshot() maps of the original and seeded calculation.
 Missing artifact / failed preflight are never converted into positive results.
 """
 assert task in ('OFF-R-001','OFF-R-018','OFF-R-020','OFF-R-021','OFF-R-022','OFF-R-025','OFF-R-027','OFF-R-028')
 out=deepcopy(evaluation)
 checks=out['checks']
 base={c['name']:c['passed']for c in checks}
 if len(base)!=len(checks)or len(base)not in(10,11)or not all(type(v)is bool for v in base.values()):raise ValueError('Incompatible rubric')
 if not actual or any(not t['passed']for t in out.get('preflight_checks',[])):return out,{}
 changed,trail=score(task,base,actual,counterfactual)
 for c in checks:
  k=c['name'];c['passed']=changed[k]
  if base[k]!=changed[k]:
   c['detail']='分项复验。'+str(trail[k].get('counterexample')or trail[k]['cells'])
 if task=='OFF-R-001':
  gates=out.setdefault('scoring',{}).setdefault('output_gate_failures',[])
  for k in ['jia_owner_shipping_team','yi_owner_receiving_team']:
   tag='critical_delivery:'+k
   if tag in gates and changed[k]:gates.remove(tag)
   if tag not in gates and not changed[k]:gates.append(tag)
 return out,trail
