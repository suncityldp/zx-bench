import type { Scenario } from '@zxbench/types';
import { canonicalSnapshotHash, snapshotHash } from '../contracts/pack.js';
export interface AdoptionPolicy {
  version:'fixed-infrastructure-v1'|'lineage-v2'; baseRunId:string; supplementalRunId:string;
  scenarioIds:string[]; reasons:Record<string,string>;
}
export interface AdoptionRun<T> { id:string; status:string; modelConfigId:string; scenarios:Scenario[]; results:T[] }
/** All declared replacements are adopted, including lower scores. Never choose by score. */
export function adoptCompleteResults<T extends {scenarioId:string}>(base:AdoptionRun<T>,supplement:AdoptionRun<T>,policy:AdoptionPolicy) {
  if(!['fixed-infrastructure-v1','lineage-v2'].includes(policy.version)||policy.baseRunId!==base.id||policy.supplementalRunId!==supplement.id
    ||base.id===supplement.id||base.modelConfigId!==supplement.modelConfigId) throw Error('ADOPTION_IDENTITY_MISMATCH');
  if(base.status!=='completed'||supplement.status!=='completed')throw Error('ADOPTION_INCOMPLETE_RUN');
  const ids=new Set(policy.scenarioIds),originals=new Map(base.scenarios.map(s=>[s.id,s]));
  if(!ids.size||ids.size!==policy.scenarioIds.length||[...ids].some(id=>!policy.reasons[id]?.trim()))throw Error('ADOPTION_WHITELIST_INVALID');
  if(base.scenarios.length!==originals.size||base.results.length!==originals.size||new Set(base.results.map(r=>r.scenarioId)).size!==originals.size
    ||base.results.some(r=>!originals.has(r.scenarioId)))throw Error('ADOPTION_BASE_INCOMPLETE');
  if(supplement.scenarios.length!==ids.size||new Set(supplement.scenarios.map(s=>s.id)).size!==ids.size||supplement.results.length!==ids.size||new Set(supplement.results.map(r=>r.scenarioId)).size!==ids.size
    ||supplement.results.some(r=>!ids.has(r.scenarioId)))throw Error('ADOPTION_SUPPLEMENT_INCOMPLETE');
  for(const s of supplement.scenarios) {
    const old=originals.get(s.id);
    if(!ids.has(s.id)||!old||canonicalSnapshotHash(old)!==canonicalSnapshotHash(s))throw Error('ADOPTION_QUESTION_HASH_MISMATCH');
  }
  const replacements=new Map(supplement.results.map(r=>[r.scenarioId,r]));
  const lineage=(r:T)=>{let meta:any=(r as any).outputMetadata;try{if(typeof meta==='string')meta=JSON.parse(meta);}catch{meta={};}return (r as any).lineage??meta?.evaluationAudit?.lineage??null;};
  return {results:base.results.map(r=>replacements.get(r.scenarioId)??r),
    provenance:{policy,originalResultHash:snapshotHash(base.results),supplementalResultHash:snapshotHash(supplement.results),
      retained:base.results.length-ids.size,replaced:ids.size,
      rows:base.results.map(r=>({scenarioId:r.scenarioId,adoptedRunId:ids.has(r.scenarioId)?supplement.id:base.id,originalRunId:base.id,
        ...(policy.version==='lineage-v2'?{originalLineage:lineage(r),adoptedLineage:lineage(replacements.get(r.scenarioId)??r)}:{})}))}};
}
