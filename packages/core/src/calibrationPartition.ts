import type { CalibrationCandidate, CalibrationPartition, CalibrationPartitionEntry, CalibrationFamilyHistory, Scenario } from '@zxbench/types';
import { snapshotHash } from './contracts/pack.js';

export const CALIBRATION_FAMILY_SEED = 'zxbench-family-v1-2026-10-20';
const key = (kind: string, value: string) => `${kind}:${JSON.stringify(value)}`;
const string = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const familyIdentity=(keys:string[])=>'cf1:'+snapshotHash(['family:','progressive:','template:','source:'].map(prefix=>keys.find(k=>k.startsWith(prefix))).find(Boolean)!);

/** Relationships must be declared, never inferred from similar answers or favorable scores. */
export function calibrationFamilyKeys(s: Scenario): string[] {
  const r = (s.requirements ?? {}) as Record<string, any>;
  const declared = r.calibrationFamily ?? {};
  if(!string(s.id)||Array.isArray(declared)||typeof declared!=='object')throw Error('Invalid family declaration');
  for(const value of [s.benchmarkSource?.id,r.migrationSourceId,declared.familyId,declared.sharedTemplateId])if(value!=null&&!string(value))throw Error('Family relation IDs must be nonempty strings');
  const keys = [key('source', s.benchmarkSource?.id ?? r.migrationSourceId ?? s.id), key('scenario', s.id)];
  for (const [kind, value] of [
    ['source', r.migrationSourceId], ['family', declared.familyId],
    ['template', declared.sharedTemplateId],
    ['progressive', s.category === 'ultra_progressive_exam' ? r.groupId : undefined],
    // Existing structured-contract families explicitly share task templates across revisions.
    ['template', s.grader === 'structured_contract' && string(r.family) ? `structured_contract/${r.family}` : undefined],
  ]) if (string(value)) keys.push(key(kind!, value));
  return [...new Set(keys)].sort();
}

export function buildCalibrationPartition(scenarios: readonly Scenario[], seed = CALIBRATION_FAMILY_SEED,
  repositoryScenarioIds: readonly string[] = [], history:readonly CalibrationFamilyHistory[] = [], historyAvailable = true): CalibrationPartition {
  if (!string(seed) || !scenarios.length) throw Error('Family partition requires scenarios and a fixed seed');
  const parent = new Map<string, string>();
  const find = (k: string): string => { const p = parent.get(k); if (!p) { parent.set(k, k); return k; } if (p === k) return k; const root = find(p); parent.set(k, root); return root; };
  const link = (a: string, b: string) => { const x=find(a),y=find(b); if(x!==y)parent.set(x<y?y:x,x<y?x:y); };
  const rows = [...new Map(scenarios.map(s => [snapshotHash(s), s])).values()];
  for (const s of rows) { const keys=calibrationFamilyKeys(s); for(const k of keys)link(keys[0],k); }
  for(const h of history){
    if(!h.familyKeys.length||!string(h.evidenceRef)||h.splits.some(s=>!['development','calibration','blind_holdout'].includes(s)))throw Error('Invalid historical family observation');
    for(const k of h.familyKeys)link(h.familyKeys[0],k);
  }
  const groups = new Map<string, Scenario[]>();
  for (const s of rows) { const root=find(calibrationFamilyKeys(s)[0]); groups.set(root,[...(groups.get(root)??[]),s]); }
  const repository = new Set(repositoryScenarioIds);
  const entries: CalibrationPartitionEntry[] = [];
  for (const members of groups.values()) {
    const memberRoot=find(calibrationFamilyKeys(members[0])[0]);
    const observed=history.filter(h=>find(h.familyKeys[0])===memberRoot);
    const familyKeys=[...new Set([...members.flatMap(calibrationFamilyKeys),...observed.flatMap(h=>h.familyKeys)])].sort();
    const familyId=familyIdentity(familyKeys);
    const declarations=members.map(s=>((s.requirements??{}) as Record<string,any>).calibrationFamily??{});
    const usedDevelopment=observed.some(h=>h.splits.includes('development'));
    const repositoryVisible=members.some(s=>repository.has(s.id))||familyKeys.some(k=>['source:','scenario:'].some(prefix=>k.startsWith(prefix)&&repository.has(JSON.parse(k.slice(prefix.length)))));
    const exposure: CalibrationPartitionEntry['exposure'] = usedDevelopment?'development':members.some(s=>s.tier==='public_dev')||declarations.some(d=>d.exposure==='public')?'public'
      :repositoryVisible?'repository_visible'
        :declarations.some(d=>d.exposure==='development')?'development'
          :declarations.every(d=>d.exposure==='unexposed'&&string(d.exposureEvidence))?'attested_unexposed':'unknown';
    const reasons:string[]=[];
    let split:CalibrationCandidate['split'];
    if(exposure==='development'){split='development';reasons.push('declared_development_exposure');}
    else if(members.some(s=>s.tier==='blind_holdout')){
      if(!historyAvailable){split='development';reasons.push('historical_exposure_ledger_unavailable');}
      else if(exposure==='attested_unexposed'&&members.every(s=>s.tier==='blind_holdout')&&!observed.some(h=>h.splits.some(s=>s!=='blind_holdout')))split='blind_holdout';
      else {split='development';reasons.push('holdout_not_verified_or_family_exposed');}
    }else if(observed.some(h=>h.splits.includes('calibration'))){split='calibration';reasons.push('prior_calibration_assignment');}
    else if(members.some(s=>s.tier==='private_validation')){split='calibration';reasons.push('private_validation_family');}
    else split=parseInt(snapshotHash({familyId,seed}).slice(0,8),16)%5===0?'calibration':'development';
    if(usedDevelopment)reasons.push('prior_development_assignment');
    for(const scenarioId of [...new Set(members.map(s=>s.id))].sort())entries.push({scenarioId,
      scenarioContentHashes:members.filter(s=>s.id===scenarioId).map(snapshotHash).sort(),familyId,familyKeys,split,exposure,reasons});
  }
  entries.sort((a,b)=>a.scenarioId.localeCompare(b.scenarioId,'en'));
  const content={schemaVersion:1 as const,policy:'family-v1' as const,seed,
    inputHash:snapshotHash({scenarios:rows.map(snapshotHash).sort(),repositoryScenarioIds:[...repository].sort(),history:history.map(snapshotHash).sort(),...(historyAvailable?{}:{historyAvailable:false})}),entries};
  return {...content,hash:snapshotHash(content)};
}

export function verifyCalibrationPartition(partition:CalibrationPartition):void {
  const {hash,...content}=partition;
  if(partition.schemaVersion!==1||partition.policy!=='family-v1'||!string(partition.seed)||snapshotHash(content)!==hash)throw Error('Family partition integrity failed');
  if(new Set(partition.entries.map(e=>e.scenarioId)).size!==partition.entries.length)throw Error('Duplicate scenario in family partition');
  const splits=new Map<string,string>();
  const linked=new Map<string,string>();
  for(const e of partition.entries){
    if(!e.familyKeys.length||!['development','calibration','blind_holdout'].includes(e.split))throw Error('Invalid family partition entry');
    if(splits.has(e.familyId)&&splits.get(e.familyId)!==e.split)throw Error('Family crosses splits');
    splits.set(e.familyId,e.split);
    if(familyIdentity(e.familyKeys)!==e.familyId)throw Error('Invalid canonical family identity');
    for(const k of e.familyKeys){if(linked.has(k)&&linked.get(k)!==e.familyId)throw Error('Related keys assigned to different families');linked.set(k,e.familyId);}
  }
}

export function assignCalibrationFamily(candidate:CalibrationCandidate,partition:CalibrationPartition):CalibrationCandidate {
  const entry=partition.entries.find(e=>e.scenarioId===candidate.scenario.id);
  if(!entry||!entry.scenarioContentHashes.includes(snapshotHash(candidate.scenario)))throw Error('Candidate not in frozen family partition');
  const {id:_old,collectedAt,...payload}=candidate;
  const content={...payload,split:entry.split,splitSeed:partition.seed,leakageGroup:entry.familyId,
    familyId:entry.familyId,familyKeys:entry.familyKeys,splitPolicyVersion:'family-v1' as const,partitionHash:partition.hash,exposure:entry.exposure};
  return {...content,id:snapshotHash(content),collectedAt};
}

/** Audit stored assignments without changing their original split or provenance. */
export function auditCalibrationIsolation(candidates:readonly CalibrationCandidate[]) {
  if(!candidates.length)return {candidateCount:0,legacyCount:0,conflicts:[] as Array<{familyId:string;splits:string[];candidateIds:string[]}>};
  const partition=buildCalibrationPartition(candidates.map(c=>c.scenario));
  const byId=new Map(partition.entries.map(e=>[e.scenarioId,e]));
  // Persisted expanded keys include relationships discovered outside a selected run.
  const groups=new Map<string,CalibrationCandidate[]>();
  const rows=[...candidates].sort((a,b)=>a.id.localeCompare(b.id,'en')).map(c=>({c,keys:[...new Set([...(c.familyKeys??[]),...byId.get(c.scenario.id)!.familyKeys])].sort()}));
  const parent=new Map<string,string>();
  const find=(k:string):string=>{const p=parent.get(k);if(!p){parent.set(k,k);return k;}if(p===k)return k;const root=find(p);parent.set(k,root);return root;};
  for(const r of rows)for(const k of r.keys){const a=find(r.keys[0]),b=find(k);if(a!==b)parent.set(b,a);}
  for(const r of rows){const id=find(r.keys[0]);groups.set(id,[...(groups.get(id)??[]),r.c]);}
  const conflicts=[...groups.values()].flatMap(cs=>new Set(cs.map(c=>c.split)).size>1?[{
    familyId:familyIdentity([...new Set(cs.flatMap(c=>[...(c.familyKeys??[]),...byId.get(c.scenario.id)!.familyKeys]))].sort()),
    splits:[...new Set(cs.map(c=>c.split))].sort(),candidateIds:[...new Set(cs.map(c=>c.id))].sort()}]:[]).sort((a,b)=>a.familyId.localeCompare(b.familyId,'en'));
  return {candidateCount:candidates.length,legacyCount:candidates.filter(c=>c.splitPolicyVersion!=='family-v1').length,conflicts};
}
