// Input is an array of {model, scenarioId, motherId, p, fullMarks, fullSuccess, pass}.
// Only public IDs and binary measurements are needed. Never infer "all checks passed" from a mark.
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {probabilityMetrics} from '../packages/core/dist/reliability/metrics.js';

export function compareConfidence(rows,event,{seed=20261216,repetitions=10000}={}) {
  if(!['fullMarks','fullSuccess','pass'].includes(event))throw Error('Select one measured event');
  const byId=new Map(),models=[...new Set(rows.map(r=>r.model))].sort();
  if(models.length<2)throw Error('At least two models required');
  for(const row of rows){
    if(!row.motherId||!row.scenarioId||!row.model)throw Error('Missing paired identity');
    const group=byId.get(row.scenarioId)??new Map();
    if(group.has(row.model))throw Error('Duplicate model and scenario');
    group.set(row.model,row);
    byId.set(row.scenarioId,group);
  }
  const families=new Map();
  for(const id of [...byId.keys()].sort()){
    const sample=models.map(m=>byId.get(id).get(m));
    if(sample.some(r=>r?.p==null||r[event]==null))continue;
    const family=sample[0].motherId;
    if(sample.some(r=>r.motherId!==family))throw Error('Mismatched family: '+id);
    const cluster=families.get(family)??[];
    cluster.push(sample.map(r=>({p:r.p,y:typeof r[event]==='boolean'?Number(r[event]):r[event]})));
    families.set(family,cluster);
  }
  const groups=[...families.values()],panel=groups.flat();
  const measure=sample=>models.map((_,i)=>probabilityMetrics(sample.map(s=>s[i])));
  const metrics=measure(panel);
  const pairs=models.flatMap((a,i)=>models.slice(i+1).map((b,j)=>({a,b,i,j:i+j+1,brier:[],rmsce:[]})));
  let state=seed>>>0;
  if(!state||!Number.isInteger(repetitions)||repetitions<1)throw Error('Invalid resampling parameters');
  function draw(){
    state^=state<<13;state^=state>>>17;state^=state<<5;
    return groups[Math.floor((state>>>0)/4294967296*groups.length)];
  }
  if(groups.length>1)for(let k=0;k<repetitions;k++){
    const sample=measure(groups.flatMap(draw));
    for(const pair of pairs)for(const key of ['brier','rmsce'])
      pair[key].push(sample[pair.i][key]-sample[pair.j][key]);
  }
  function interval(values){
    if(!values.length)return null;
    values.sort((a,b)=>a-b);
    return [.025,.975].map(q=>values[Math.floor(q*(values.length-1))]);
  }
  return {event,seed,repetitions,common:panel.length,excluded:byId.size-panel.length,families:groups.length,
    models:Object.fromEntries(models.map((m,i)=>[m,metrics[i]])),
    differences95:pairs.map(({a,b,brier,rmsce})=>({a,b,brier:interval(brier),rmsce:interval(rmsce)}))};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [input,event]=process.argv.slice(2);
  console.log(JSON.stringify(compareConfidence(JSON.parse(readFileSync(input,'utf8')),event)));
}
