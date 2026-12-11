import json,pathlib,hashlib,itertools,functools,importlib.util,sys,time
R=pathlib.Path('J:/AI/zxbench-next-data/verification/webui-release-20261211/stable');O=pathlib.Path('J:/AI/zxbench-runtime/audits/v037-full-closure-20261211/three-source-oracles');O.mkdir(exist_ok=True)
def read(p):return json.loads(p.read_text(encoding='utf-8-sig'))
def save(name,value):(O/name).write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n',encoding='utf8')
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def load(path,name):
 spec=importlib.util.spec_from_file_location(name,path);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module
save('protocol.json',{'scope':'Three previously unavailable model-assisted reviews replaced with independent executable source oracles. Algorithms independently implemented from public materials before reading frozen expected values. Complete finite minimax enumeration, posterior bit-mask dynamic programming, and a separate integer optimization model plus exhaustive failure-state witness validation. Not human gold or proof of every possible grader implementation edge.','startedAt':time.time(),'sourceScriptSha256':digest(pathlib.Path(__file__))})

# All 126 possible four-station worlds; no code or expected answer from the source oracle.
stations='ABCDEFGHI';prices=dict(zip(stations,[3,4,2,3,1,2,2,2,1]));readings=[(set('ABDEG'),2),(set('BDFHI'),2),(set('ACEFH'),3)]
worlds=[frozenset(w)for w in itertools.combinations(stations,4)if sorted(abs(len(set(w)&s)-n)for s,n in readings)==[0,0,1]]
plans=[frozenset(w)for n in range(10)for w in itertools.combinations(stations,n)];cost=lambda p:sum(prices[s]for s in p);letters=lambda p:''.join(sorted(p));regions=[(set(s),threshold,penalty)for s,threshold,penalty in [('ACDE',3,9),('BFGH',2,6),('DEGI',2,8),('ACFI',3,5),('ABEH',2,7),('CGHI',2,4)]]
loss=lambda world,plan:sum(penalty for region,threshold,penalty in regions if len((world-plan)&region)>=threshold)
baseline={world:min(loss(world,plan)for plan in plans if cost(plan)<=2)for world in worlds}
probes=[('u','ABDHI',1,2),('v','ACFG',2,3),('w','BEGHI',2,2),('x','ADFHI',1,3),('y','ABDE',2,2),('z','CEFI',1,2)];trees=[]
for name,covered,fee,divisor in probes:
 groups={str(result):[world for world in worlds if len(world&set(covered))%divisor==result]for result in range(divisor)};groups={k:v for k,v in groups.items()if v};policy={};witness={};worst=[];spend=[]
 for result,group in groups.items():
  candidates=[]
  for plan in plans:
   if fee+cost(plan)>5:continue
   regret=max(loss(world,plan)-baseline[world]for world in group);candidates.append((regret,cost(plan),letters(plan),plan))
  regret,amount,label,plan=min(candidates,key=lambda c:c[:3]);policy[result]=label;witness[result]=min(letters(world)for world in group if loss(world,plan)-baseline[world]==regret);worst.append(regret);spend.append(fee+amount)
 trees.append({'probe':name,'regret':max(worst),'spend':max(spend),'policy':policy,'witness':witness})
best=min(trees,key=lambda t:(t['regret'],t['spend'],t['probe']));computed={**best,'alternatives':{tree['probe']:tree['regret']for tree in trees}};base=R/'data/execution/receipt-scoring/NEXT-O803-MX3-01-P2';gold=read(base/'grading.json')['expected'];save('minimax-regret.json',{'id':'NEXT-O803-MX3-01-P2','publicInputSha256':digest(base/'task.txt'),'worlds':len(worlds),'allPossibleRepairPlans':len(plans),'baselineByWorld':{letters(w):v for w,v in baseline.items()},'computed':computed,'frozenExpected':gold,'agrees':computed==gold});assert computed==gold,(computed,gold);print('MX3-P2 independently enumerated: agrees',flush=True)

# State is two bit masks: worlds with unused/used error budget. An unused-error
# possibility dominates an otherwise identical used-error possibility.
base=R/'data/execution/offline-scoring/NEXT-TR-NATIVE-CSV-REGION-REVISION-001';text=(base/'task.txt').read_text(encoding='utf8');data=json.loads(text[text.index('\n{\n  "ledgerOrder"')+1:]);n=len(data['ledgerOrder']);all_worlds=(1<<n)-1;actions=tuple(sorted(data['audits']));targets=[]
for name in data['ledgerOrder']:
 counts=data['ledgers'][name];targets.append(''.join(sorted(sorted('ABCDE',key=lambda c:(-counts[ord(c)-65],c))[:3])))
def oracle(errors):
 @functools.cache
 def solve(unused,used,left):
  possible={targets[i]for i in range(n)if(unused|used)>>i&1}
  if len(possible)==1:return 0,{'release':next(iter(possible))}
  best=None
  for q,action in enumerate(actions):
   if not left>>q&1:continue
   fee,noisy,signals=data['audits'][action];children={};impossible=False
   for signal in sorted(set(signals)):
    matching=sum(1<<i for i,value in enumerate(signals)if value==signal);next_unused=unused&matching;next_used=(used&matching)|((unused&~matching&all_worlds)if errors and noisy else 0);next_used&=~next_unused
    if not(next_unused|next_used):continue
    value=solve(next_unused,next_used,left&~(1<<q))
    if value is None:impossible=True;break
    children[signal]=value
   if impossible:continue
   candidate=(fee+max(v[0]for v in children.values()),action,{'inspect':action,'byResult':{s:v[1]for s,v in children.items()}})
   if best is None or candidate[:2]<best[:2]:best=candidate
  return None if best is None else (best[0],best[2])
 result=solve(all_worlds,0,(1<<len(actions))-1);return result,solve.cache_info()._asdict()
trusted,trusted_stats=oracle(0);noisy,noisy_stats=oracle(1);contract=read(base/'contract.json');answer={};computed_cases={}
for name,row in contract['cases'].items():
 result=trusted if row['config'][0]==0 else noisy;possible=result is not None and result[0]<=row['config'][1];computed_cases[name]={'minimumWorstCaseCost':None if result is None else result[0],'canRelease':possible,'agrees':possible==row['canRelease']};answer[name]=result[1]if possible else None
grade=load(base/'grade.py','independently_checked_csv_grade').grade(contract,json.dumps(answer));save('adaptive-ledger.json',{'id':'NEXT-TR-NATIVE-CSV-REGION-REVISION-001','publicInputSha256':digest(base/'task.txt'),'independentAlgorithm':'dominance-reduced unused/used-error bitmask minimax, queries used once, immediate publication at a unique target','computedCases':computed_cases,'states':{'trusted':trusted_stats,'oneError':noisy_stats},'answer':answer,'actualFrozenGrade':grade});assert all(r['agrees']for r in computed_cases.values())and grade['score']==100;print('Adaptive ledger independently solved: agrees',flush=True)

# Independent MILP: choose normal options and a separate feasible recovery
# combination for each allowed single/pair failure state. No source grader
# replay/optimization code is called when building or solving this model.
import numpy as np,scipy
from scipy.optimize import milp,Bounds,LinearConstraint
from scipy.sparse import coo_matrix
base=R/'data/execution/offline-scoring/NEXT-SC-TOKEN-PRESENCE-UNION-SCHEMA-001';text=(base/'task.txt').read_text(encoding='utf8');public=json.loads(next(line for line in text.splitlines()if line.startswith('{"workflows"')));options=[];by_workflow={}
for workflow in public['workflows']:
 by_workflow[workflow['name']]=[]
 for option in workflow['options']:
  i=len(options);options.append({**option,'workflow':workflow['name'],'cell':workflow['cell'],'primary':set(option['primary']),'recoveries':[set(r)for r in option['recoveries']]});by_workflow[workflow['name']].append(i)
tokens=sorted(set().union(*(o['primary']for o in options)));holders={token:[i for i,o in enumerate(options)if token in o['primary']]for token in tokens};rows=[];lower=[];upper=[];variables=len(options)
def variable():
 global variables
 value=variables;variables+=1;return value
def constraint(coeff,lo=-np.inf,hi=np.inf):rows.append(coeff);lower.append(lo);upper.append(hi)
for name,ids in by_workflow.items():constraint({i:1 for i in ids},lo=1 if name in public['required']else 0,hi=1)
for token in tokens:constraint({i:1 for i in holders[token]},hi=1)
for i,option in enumerate(options):
 choices=[]
 for recovery in option['recoveries']:
  y=variable();choices.append(y)
  for token in recovery:constraint({y:1,**{j:1 for j in holders[token]if j!=i}},hi=1)
 constraint({**{y:1 for y in choices},i:-1},lo=0,hi=0)
for i,j in itertools.combinations(range(len(options)),2):
 a,b=options[i],options[j]
 if a['workflow']==b['workflow']or a['cell']!=b['cell']or a['primary']&b['primary']:continue
 choices=[]
 for ar,br in itertools.product(a['recoveries'],b['recoveries']):
  if ar&br:continue
  z=variable();choices.append(z)
  for token in ar|br:constraint({z:1,**{k:1 for k in holders[token]if k not in(i,j)}},hi=1)
 constraint({**{z:1 for z in choices},i:-1},hi=0);constraint({**{z:1 for z in choices},j:-1},hi=0);constraint({**{z:1 for z in choices},i:-1,j:-1},lo=-1)
rr=[];cc=[];vv=[]
for row,coefficients in enumerate(rows):
 for column,value in coefficients.items():rr.append(row);cc.append(column);vv.append(value)
matrix=coo_matrix((vv,(rr,cc)),shape=(len(rows),variables)).tocsc();objective=np.zeros(variables);objective[:len(options)]=-1
print('Credential independent MILP:',variables,'binary variables',len(rows),'constraints',flush=True)
result=milp(objective,integrality=np.ones(variables,dtype=np.int32),bounds=Bounds(0,1),constraints=LinearConstraint(matrix,np.array(lower),np.array(upper)),options={'mip_rel_gap':0})
if not result.success:save('credentials-unavailable.json',{'status':int(result.status),'message':str(result.message)});raise RuntimeError(result.message)
selected=[i for i in range(len(options))if result.x[i]>.5];chosen=[options[i]for i in selected];cases=[()]+[(i,)for i in selected]+[(i,j)for i,j in itertools.combinations(selected,2)if options[i]['cell']==options[j]['cell']];failures=[]
for failed in cases:
 held=set().union(*(options[i]['primary']for i in selected if i not in failed))if len(selected)>len(failed)else set()
 if not failed:continue
 valid=any(not(set().union(*recovery)&held)and sum(map(len,recovery))==len(set().union(*recovery))for recovery in itertools.product(*(options[i]['recoveries']for i in failed)))
 if not valid:failures.append([options[i]['id']for i in failed])
contract=read(base/'contract.json');answer={'enable':[o['id']for o in chosen]};grade=load(base/'grade.py','independently_checked_credential_grade').evaluate(answer,contract);report={'id':'NEXT-SC-TOKEN-PRESENCE-UNION-SCHEMA-001','publicInputSha256':digest(base/'task.txt'),'independentAlgorithm':'integer model with separate recovery certificates for all allowed single/two-in-cell failures; independent exhaustive witness replay','solver':{'library':'scipy.optimize.milp/HiGHS','version':scipy.__version__,'status':int(result.status),'message':str(result.message),'mipGap':float(result.mip_gap),'mipDualBound':float(result.mip_dual_bound),'nodes':int(result.mip_node_count)},'variables':variables,'constraints':len(rows),'computedMaximum':len(chosen),'frozenMaximum':contract['maxEnabled'],'failureStatesChecked':len(cases),'witnessFailures':failures,'answer':answer,'actualFrozenGrade':grade,'agrees':len(chosen)==contract['maxEnabled']and not failures and grade['score']==100};save('credential-recoverability.json',report);assert report['agrees'];print('Credential optimum independently proved:',len(chosen),'agrees',flush=True)
