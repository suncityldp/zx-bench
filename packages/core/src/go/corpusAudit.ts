import { isDeepStrictEqual } from 'node:util';
import type { GoPosition } from '@zxbench/types';
import { GoState,GoDatasetError,indexCoordinate } from './state.js';
import { gradeGoState } from './stateScoring.js';
import { validateGoDevelopmentCorpus,goDevelopmentStateGold,goPositionFeatures } from './developmentCorpus.js';
import type { GoDevelopmentCorpus,GoDevelopmentEntry,GoDevelopmentMother } from './developmentCorpus.js';
import { buildKataGoQuery,verifyKataGoEvidence,kataGoValueForPlayer,goEvidenceHash } from './katagoProtocol.js';
import type { KataGoIdentity,KataGoAnalysisEvidence } from './katagoProtocol.js';
import type { GoAnalysisEngine } from './decisionScoring.js';

export const GO_CORPUS_AUDIT_VERSION='go-corpus-reference-audit-v1' as const;
export const GO_CORPUS_AUDIT_POLICY={policyVisits:32,lowVisits:128,highVisits:512,highSearchRepeats:2,
  tolerancePp:1,contrastMinimumLossPp:2,maxEngineCalls:448,wallTimeoutMs:600000} as const;
export const GO_CORPUS_EXTENDED_AUDIT_VERSION='go-corpus-reference-audit-v2' as const;
export const GO_CORPUS_EXTENDED_AUDIT_POLICY={...GO_CORPUS_AUDIT_POLICY,lowVisits:512,highVisits:2048,wallTimeoutMs:900000} as const;
export type GoCorpusAuditVersion=typeof GO_CORPUS_AUDIT_VERSION|typeof GO_CORPUS_EXTENDED_AUDIT_VERSION;
type AuditPolicy=typeof GO_CORPUS_AUDIT_POLICY|typeof GO_CORPUS_EXTENDED_AUDIT_POLICY;
function policyFor(version:GoCorpusAuditVersion):AuditPolicy {
  check(version===GO_CORPUS_AUDIT_VERSION||version===GO_CORPUS_EXTENDED_AUDIT_VERSION,'CORPUS_AUDIT_VERSION');
  return version===GO_CORPUS_AUDIT_VERSION?GO_CORPUS_AUDIT_POLICY:GO_CORPUS_EXTENDED_AUDIT_POLICY;
}
interface RuleRow {entryId:string;analysis?:KataGoAnalysisEvidence;failureCode?:string}
interface Pair {move:string;low:KataGoAnalysisEvidence;high:KataGoAnalysisEvidence}
interface Comparison {kind:'near_change'|'remote_control'|'recovery_root';search:KataGoAnalysisEvidence;reference:KataGoAnalysisEvidence;candidate?:KataGoAnalysisEvidence}
interface ReferenceRow {motherId:string;searches:KataGoAnalysisEvidence[];pairs:Pair[];comparisons:Comparison[];failureCode?:string}
export interface GoCorpusAudit {
  schemaVersion:1;version:GoCorpusAuditVersion;purpose:'development-reference-audit';referenceCalibrated:false;
  corpusHash:string;engineIdentity:KataGoIdentity|null;policy:AuditPolicy;
  rules:RuleRow[];references:ReferenceRow[];engineCalls:number;elapsedMs:number;
  summary:ReturnType<typeof deriveSummary>;auditHash:string;
}
const check=(ok:boolean,code:string)=>{if(!ok)throw new GoDatasetError(code,code);};
const best=(e:KataGoAnalysisEvidence)=>e.response.moveInfos.find(m=>m.order===0)!.move;
function verifyAnalysis(e:KataGoAnalysisEvidence,identity:KataGoIdentity|null,p:GoPosition,visits:number,allowPass:boolean,forcedMove?:string,includePolicy=false){
  check(!!identity,'CORPUS_AUDIT_IDENTITY');verifyKataGoEvidence(e,identity!);
  const query=buildKataGoQuery(p,{maxVisits:visits,allowPass,includePolicy,...(forcedMove?{forcedMove}:{})},e.request.id).query;
  check(isDeepStrictEqual(query,e.request),'CORPUS_AUDIT_ANALYSIS_BINDING');
}
function policyMatches(entry:GoDevelopmentEntry,e:KataGoAnalysisEvidence){const state=new GoState(entry.contract.position);
  return Array.from({length:82},(_,i)=>{const move=i===81?'pass':indexCoordinate((8-Math.floor(i/9))*9+i%9);return state.analyze(move).legal===(e.response.policy![i]!==-1);}).every(Boolean);
}
function comparisonPosition(c:GoDevelopmentCorpus,m:GoDevelopmentMother,kind:Comparison['kind']):GoPosition {
  if(kind==='recovery_root'){check(!!m.recovery,'CORPUS_AUDIT_COMPARISON');return m.recovery!.rootPosition;}
  const entry=c.entries.find(e=>e.motherId===m.id&&e.condition===kind);check(!!entry&&m.group==='adaptation','CORPUS_AUDIT_COMPARISON');return entry!.contract.position;
}
function deriveSummary(c:GoDevelopmentCorpus,rules:RuleRow[],references:ReferenceRow[],identity:KataGoIdentity|null,version:GoCorpusAuditVersion){
  const policy=policyFor(version);
  validateGoDevelopmentCorpus(c);check(rules.length===c.entries.length&&references.length===24,'CORPUS_AUDIT_COVERAGE');
  const gold=goDevelopmentStateGold();let checkedActions=0;
  const ruleResults=rules.map((row,i)=>{
    const e=c.entries[i],state=new GoState(e.contract.position);check(row.entryId===e.id,'CORPUS_AUDIT_ORDER');
    if(row.analysis){verifyAnalysis(row.analysis,identity,e.contract.position,policy.policyVisits,e.contract.task.allowPass,undefined,true);checkedActions+=82;}
    check(!state.ended||(!row.analysis&&!row.failureCode),'CORPUS_AUDIT_ENDED');
    check(state.ended||!!row.analysis||!!row.failureCode,'CORPUS_AUDIT_INCOMPLETE');
    return {entryId:e.id,status:state.ended?'ended-local-only':row.analysis&&policyMatches(e,row.analysis)?'passed':row.failureCode?'environment_missing':'policy_mismatch'};
  });
  const stateGoldPassed=gold.every(f=>gradeGoState(c.entries.find(e=>e.motherId===f.motherId&&e.condition==='base')!.contract,JSON.stringify(f.expected)).score===100);
  check(stateGoldPassed,'CORPUS_AUDIT_STATE_GOLD');
  const baseEntries=c.entries.filter(e=>e.condition==='base'&&e.contract.task.kind!=='state_tracking');
  const strategic=references.map((row,i)=>{
    const e=baseEntries[i],m=c.mothers.find(m=>m.id===e.motherId)!,p=e.contract.position,state=new GoState(p),player=state.toMove;
    check(row.motherId===m.id,'CORPUS_AUDIT_ORDER');
    for(const [j,search] of row.searches.entries())verifyAnalysis(search,identity,p,j===0?policy.lowVisits:policy.highVisits,e.contract.task.allowPass);
    check(row.searches.length<=3,'CORPUS_AUDIT_SEARCH_COUNT');
    const expectedMoves=[...new Set(row.searches.map(best).concat(m.group==='local_global'?[m.localCandidate!]:[]))];
    for(const pair of row.pairs){check(expectedMoves.includes(pair.move),'CORPUS_AUDIT_CANDIDATE');verifyAnalysis(pair.low,identity,p,policy.lowVisits,e.contract.task.allowPass,pair.move);verifyAnalysis(pair.high,identity,p,policy.highVisits,e.contract.task.allowPass,pair.move);}
    check(new Set(row.pairs.map(p=>p.move)).size===row.pairs.length,'CORPUS_AUDIT_DUPLICATE');
    for(const comp of row.comparisons){const cp=comparisonPosition(c,m,comp.kind);
      verifyAnalysis(comp.search,identity,cp,policy.highVisits,false);verifyAnalysis(comp.reference,identity,cp,policy.highVisits,false,best(comp.search));
      if(comp.candidate)verifyAnalysis(comp.candidate,identity,cp,policy.highVisits,false,comp.kind==='recovery_root'?m.localCandidate!:best(row.searches[2]));
      else check(comp.kind!=='recovery_root'&&!new GoState(cp).analyze(best(row.searches[2])).legal,'CORPUS_AUDIT_COMPARISON');
    }
    if(row.failureCode)return {motherId:m.id,stable:false,eligible:false,reason:row.failureCode,acceptableMoves:[] as string[],contrast:'unmeasured'};
    check(row.searches.length===3&&isDeepStrictEqual(row.pairs.map(p=>p.move),expectedMoves),'CORPUS_AUDIT_INCOMPLETE');
    const value=(a:KataGoAnalysisEvidence)=>kataGoValueForPlayer(a.response,player).winrate;
    const drift=Math.max(Math.abs(value(row.searches[1])-value(row.searches[2]))*100,...row.pairs.map(pair=>Math.abs(value(pair.low)-value(pair.high))*100));
    const reference=row.pairs.find(pair=>pair.move===best(row.searches[2]))!.high;
    const negativeLoss=row.pairs.some(pair=>100*(value(reference)-value(pair.high))<-.5);
    const stable=drift<=policy.tolerancePp&&!negativeLoss;
    const acceptableMoves=row.pairs.filter(pair=>100*(value(reference)-value(pair.high))<=policy.tolerancePp).map(p=>p.move);
    let contrast='not-required',supported=true;
    let localLossPp:number|undefined;
    const comparisonDiagnostics:Array<{kind:string;lossPp:number|null;supported:boolean}>=[];
    if(m.group==='local_global'){
      const local=row.pairs.find(p=>p.move===m.localCandidate)!.high;
      localLossPp=best(row.searches[2])===m.localCandidate?0:100*(value(reference)-value(local));
      supported=best(row.searches[2])!==m.localCandidate&&localLossPp>=policy.contrastMinimumLossPp;contrast=supported?'local-lure-supported':'local-global-unconfirmed';
    }
    if(m.group==='adaptation'||m.group==='recovery'){
      const kinds=m.group==='adaptation'?['near_change','remote_control']:['recovery_root'];
      check(isDeepStrictEqual(row.comparisons.map(comp=>comp.kind),kinds),'CORPUS_AUDIT_COMPARISON_COVERAGE');
      const results=row.comparisons.map(comp=>{const cp=comparisonPosition(c,m,comp.kind),side=new GoState(cp).toMove;
        const candidateMove=comp.kind==='recovery_root'?m.localCandidate!:best(row.searches[2]);
        const delta=comp.candidate?100*(kataGoValueForPlayer(comp.reference.response,side).winrate-kataGoValueForPlayer(comp.candidate.response,side).winrate):null;
        // Repeated estimates of the same action diagnose search noise; they cannot make that action worse than itself.
        const same=candidateMove===best(comp.search),loss=same&&delta!==null?0:delta,consistent=!same||delta===null||Math.abs(delta)<=policy.tolerancePp;
        return {kind:comp.kind,lossPp:loss,supported:consistent&&(comp.kind==='remote_control'?loss!==null&&loss>=-.5&&loss<=policy.tolerancePp:loss===null||loss>=policy.contrastMinimumLossPp)};});
      comparisonDiagnostics.push(...results);
      supported=results.every(r=>r.supported);contrast=supported?'paired-contrast-supported':'paired-contrast-unconfirmed';
    }
    const familyRules=ruleResults.filter(r=>c.entries.find(e=>e.id===r.entryId)!.motherId===m.id).every(r=>r.status==='passed');
    return {motherId:m.id,stable,eligible:stable&&supported&&familyRules,reason:!stable?'REFERENCE_UNSTABLE':!supported?'CONTRAST_UNCONFIRMED':!familyRules?'RULE_CHECK_FAILED':'DEVELOPMENT_ONLY',
      maxDriftPp:drift,acceptableMoves,contrast,...(version===GO_CORPUS_EXTENDED_AUDIT_VERSION?{
        referenceMove:best(row.searches[2]),referenceWinratePp:100*value(reference),negativeLoss,
        ...(localLossPp!==undefined?{localLossPp}:{}),comparisons:comparisonDiagnostics}: {})};
  });
  // D tasks have independent exact gold; an unavailable strategic oracle does not erase those facts.
  const stateEligible=c.mothers.filter(m=>m.group==='state_rules').filter(m=>ruleResults.filter(r=>c.entries.find(e=>e.id===r.entryId)!.motherId===m.id).every(r=>r.status!=='policy_mismatch')).map(m=>m.id);
  const eligibleMotherIds=[...stateEligible,...strategic.filter(r=>r.eligible).map(r=>r.motherId)];
  return {motherCount:30,conditionCount:132,originFamilies:new Set(c.mothers.map(m=>m.originFamilyId)).size,stateGoldPassed,
    checkedActions,ruleResults,strategic,stableStrategicMothers:strategic.filter(r=>r.stable).length,eligibleMotherIds,
    quarantinedMotherIds:c.mothers.filter(m=>!eligibleMotherIds.includes(m.id)).map(m=>m.id),
    readiness:eligibleMotherIds.length===30?'development-reference-gate-passed':'reference-gate-open',formalRankingReady:false};
}
export function verifyGoCorpusAudit(c:GoDevelopmentCorpus,a:GoCorpusAudit):GoCorpusAudit {
  const policy=policyFor(a.version);
  const {auditHash,...content}=a;check(a.schemaVersion===1&&a.purpose==='development-reference-audit'
    &&a.referenceCalibrated===false&&a.corpusHash===c.corpusHash&&isDeepStrictEqual(a.policy,policy)&&goEvidenceHash(content)===auditHash,'CORPUS_AUDIT_INTEGRITY');
  check(Number.isSafeInteger(a.engineCalls)&&a.engineCalls>=0&&a.engineCalls<=policy.maxEngineCalls&&Number.isFinite(a.elapsedMs)&&a.elapsedMs>=0,'CORPUS_AUDIT_RESOURCE');
  const successful=a.rules.filter(r=>r.analysis).length+a.references.reduce((n,r)=>n+r.searches.length+r.pairs.length*2+r.comparisons.reduce((n,p)=>n+2+(p.candidate?1:0),0),0);
  const evidence=[...a.rules.flatMap(r=>r.analysis?[r.analysis]:[]),...a.references.flatMap(r=>[
    ...r.searches,...r.pairs.flatMap(p=>[p.low,p.high]),...r.comparisons.flatMap(p=>[p.search,p.reference,...(p.candidate?[p.candidate]:[])])])];
  check(new Set(evidence.map(e=>e.request.id)).size===evidence.length,'CORPUS_AUDIT_REPEATED_REQUEST');
  check(a.engineCalls>=successful&&isDeepStrictEqual(deriveSummary(c,a.rules,a.references,a.engineIdentity,a.version),a.summary),'CORPUS_AUDIT_SUMMARY');return structuredClone(a);
}
export async function runGoCorpusAudit(c:GoDevelopmentCorpus,engine?:GoAnalysisEngine,onProgress?:(message:{stage:string;done:number;total:number})=>void,version:GoCorpusAuditVersion=GO_CORPUS_AUDIT_VERSION):Promise<GoCorpusAudit> {
  const policy=policyFor(version);
  validateGoDevelopmentCorpus(c);const identity=engine?structuredClone(engine.identity):null,rules:RuleRow[]=[],references:ReferenceRow[]=[];
  let engineCalls=0,unavailable:string|undefined=engine?undefined:'ENGINE_UNAVAILABLE';const started=Date.now(),controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),policy.wallTimeoutMs);
  const analyze=async(p:GoPosition,visits:number,allowPass:boolean,forcedMove?:string,includePolicy=false)=>{
    if(unavailable)throw new GoDatasetError(unavailable,unavailable);
    if(controller.signal.aborted||engineCalls>=policy.maxEngineCalls){unavailable='AUDIT_RESOURCE_LIMIT';throw new GoDatasetError(unavailable,unavailable);}
    check(isDeepStrictEqual(engine!.identity,identity),'ENGINE_IDENTITY_DRIFT');engineCalls++;
    return engine!.analyze(p,{maxVisits:visits,allowPass,includePolicy,...(forcedMove?{forcedMove}:{})},{signal:controller.signal});
  };
  const failure=(error:unknown)=>{const code=(error as {code?:string}).code??'ENGINE_ANALYSIS_FAILED';if(code!=='REFERENCE_UNSTABLE')unavailable=code;return code;};
  try {
    for(const e of c.entries){const row:RuleRow={entryId:e.id};rules.push(row);
      if(!new GoState(e.contract.position).ended)try{row.analysis=await analyze(e.contract.position,policy.policyVisits,e.contract.task.allowPass,undefined,true);}catch(error){row.failureCode=failure(error);}
      onProgress?.({stage:'rules',done:rules.length,total:c.entries.length});
    }
    for(const e of c.entries.filter(e=>e.condition==='base'&&e.contract.task.kind!=='state_tracking')){
      const m=c.mothers.find(m=>m.id===e.motherId)!,row:ReferenceRow={motherId:m.id,searches:[],pairs:[],comparisons:[]};references.push(row);
      try {
        for(const visits of [policy.lowVisits,policy.highVisits,policy.highVisits])row.searches.push(await analyze(e.contract.position,visits,e.contract.task.allowPass));
        const moves=[...new Set(row.searches.map(best).concat(m.group==='local_global'?[m.localCandidate!]:[]))];
        for(const move of moves){const low=await analyze(e.contract.position,policy.lowVisits,e.contract.task.allowPass,move),high=await analyze(e.contract.position,policy.highVisits,e.contract.task.allowPass,move);row.pairs.push({move,low,high});}
        const kinds:Comparison['kind'][]=m.group==='adaptation'?['near_change','remote_control']:m.group==='recovery'?['recovery_root']:[];
        for(const kind of kinds){const p=comparisonPosition(c,m,kind),search=await analyze(p,policy.highVisits,false),reference=await analyze(p,policy.highVisits,false,best(search));
          const move=kind==='recovery_root'?m.localCandidate!:best(row.searches[2]);
          const candidate=new GoState(p).analyze(move).legal?await analyze(p,policy.highVisits,false,move):undefined;row.comparisons.push({kind,search,reference,...(candidate?{candidate}:{})});}
      }catch(error){row.failureCode=failure(error);}
      onProgress?.({stage:'references',done:references.length,total:24});
    }
    const content={schemaVersion:1 as const,version,purpose:'development-reference-audit' as const,referenceCalibrated:false as const,
      corpusHash:c.corpusHash,engineIdentity:identity,policy,rules,references,engineCalls,elapsedMs:Date.now()-started,
      summary:deriveSummary(c,rules,references,identity,version)};
    return {...content,auditHash:goEvidenceHash(content)};
  }finally{clearTimeout(timer);}
}
