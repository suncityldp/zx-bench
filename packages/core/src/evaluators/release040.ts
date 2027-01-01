import {hashScenarioShort} from '../contracts/canonicalize.js';
import {execFile} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import type {Scenario,ScenarioResult} from '@zxbench/types';

const root=new URL('../../../../data/release040/offline/',import.meta.url);
type Entry={hash:string;route:string};
type Grade={graderScenarioHash?:string;scoringRevision?:string;engineSha256?:string;id:string;scenarioHash:string;score:number|null;full:boolean|null;reason?:string;format?:boolean;checks?:Record<string,boolean>};
export const SCORING14_REVISION = 'scoring14.20261231.1';
// Pin the Python entry point in the core artifact as well as the frozen file manifest.
const scoring14Engine = 'a607278e991f4864073f58d1b28daa25e65240e0c8580e0c405a4c810928b9a4';
const scoring14Routes = new Map([
  ['CP-L3-SQL-005','sql'], ['NEXT-PR-AGENT-001','durability'],
  ['NEXT-PR-AGENT-027','go'], ['NEXT-PR-AGENT-054','go'],
]);
// Changing the tool log and deadline changes execution identity, while the
// isolated artifact checker still returns its original grading fixture ID.
// Pin both ends. No other prompt or fixture revision inherits this mapping.
const projectBindings = new Map([
  ['NEXT-PR-AGENT-001', {execution:'46c1f66e1bc4fb54',fixture:'a164c9270532122e'}],
  ['NEXT-PR-AGENT-027', {execution:'eddb2a7ca52ae683',fixture:'e28406857096a0d3'}],
  ['NEXT-PR-AGENT-054', {execution:'6362f732fe004d29',fixture:'4d6d59dcd3dc5263'}],
]);
function graderHash(q:Scenario) {
  const pair=projectBindings.get(q.id);
  if(!pair || pair.execution!==q.scenarioHash)return q.scenarioHash;
  if(hashScenarioShort(q)!==pair.execution)throw Error('SCORING14_PROJECT_DRIFT '+q.id);
  return pair.fixture;
}
function scoring14Target(q:Scenario):boolean {
  return scoring14Routes.has(q.id) && !!(q.requirements as Record<string,unknown>|undefined)?.offlineRevision;
}

export function scoring14GradeVersion(q:Scenario, legacy:string):string {
  return scoring14Target(q) ? legacy+'+'+SCORING14_REVISION : legacy;
}

export function assertScoring14Receipt(q:Scenario,r:Grade):void {
  if(!scoring14Target(q))return;
  if(r.id!==q.id || r.scenarioHash!==graderHash(q) || r.scoringRevision!==SCORING14_REVISION ||
      r.engineSha256!==scoring14Engine || reviewRoute(q)!==scoring14Routes.get(q.id))
    throw Error('SCORING14_RECEIPT_MISMATCH '+q.id);
}
let entries:Record<string,Entry>|undefined;
export function reviewRoute(q:Scenario){
  const req=q.requirements as Record<string,unknown>|undefined;
  if(!req?.offlineRevision && req?.text_contract!=='api-doc-7')return;
  entries??=JSON.parse(readFileSync(new URL('manifest.json',root),'utf8')).entries;
  const entry=entries?.[q.id];
  const route=entry?.hash===graderHash(q)?entry?.route:undefined;
  if(scoring14Target(q)) {
    const declared=(req?.offlineRevision as {route?:unknown})?.route;
    if(declared!==scoring14Routes.get(q.id) || route!==declared) {
      // Never silently fall through to the pre-revision generic evaluator.
      if(q.id==='CP-L3-SQL-005')throw Error('SCORING14_SQL_UNBOUND '+q.id);
      return undefined; // The artifact route records a missing review as unresolved.
    }
  }
  return route;
}

// Only host code selects an ID and supplies execution records. Never run a candidate's command on the host.
export async function review040(q:Scenario,answer:unknown):Promise<Grade>{
  if(!reviewRoute(q))throw Error('Unbound release review');
  const result=await new Promise<string>((resolve,reject)=>{
    const child=execFile(process.platform==='win32'?'python':'python3',
      ['-B','-X','utf8',fileURLToPath(new URL('review.py',root))],
      {windowsHide:true,timeout:420000,maxBuffer:8*1024*1024,encoding:'utf8'},
      (err,stdout,stderr)=>err?reject(Error('REVIEW_040 '+q.id+' '+(err.code??err.signal)+' '+stderr.slice(-320))):resolve(stdout));
    child.stdin!.on('error',reject).end(JSON.stringify({kind:'primary',jobs:[{id:q.id,answer}]}));
  });
  const [r]=JSON.parse(result) as Grade[];
  return bindReview040Receipt(q,r);
}

export function bindReview040Receipt(q:Scenario,r:Grade):Grade {
  if(!r||r.id!==q.id||r.scenarioHash!==graderHash(q)||r.score!==null&&
    (!Number.isFinite(r.score)||r.score<0||r.score>100))throw Error('Invalid review receipt '+q.id);
  assertScoring14Receipt(q,r);
  return r.scenarioHash===q.scenarioHash?r:{...r,graderScenarioHash:r.scenarioHash,scenarioHash:q.scenarioHash};
}

export function reviewed040(r:Grade,prior?:Partial<ScenarioResult>):Partial<ScenarioResult>{
  const evidence=[...(prior?.evidence??[]),'REVIEW_040 '+JSON.stringify(r)];
  if(r.score===null||r.full===null)return {...prior,totalScore:0,deterministicScore:0,environmentError:true,
    axisCoverage:0,humanReviewRequired:true,evidence};
  const cp=prior?.checkpointEvaluation;
  const changed=cp&&cp.fullSuccess&&!r.full;
  const checkpointEvaluation=changed?{...cp,score:r.score,fullSuccess:false,
    checkpoints:cp.checkpoints.map(c=>['complete','deliver'].includes(c.id)||r.score===0?{...c,passed:false,awarded:0}:c)}:cp;
  return {...prior,totalScore:r.score,deterministicScore:r.score,axisCoverage:1,evidence,checkpointEvaluation,
    ...(r.format!==undefined?{formatParseSuccess:r.format}:{}),
    axisScores:{...prior?.axisScores,...(cp?{task_result:r.score}:{delivery:r.score})},
    criterionResults:[...(prior?.criterionResults??[]),...Object.entries(r.checks??{}).map(([key,ok])=>({
      id:'delivery_'+key,description:key,status:ok?'pass' as const:'fail' as const,source:'verified' as const,critical:false,evidence:String(ok)})),
      {id:'release040_delivery',description:'完整交付与可信执行记录一致',status:r.full?'pass':'fail',source:'verified',critical:!!changed,evidence:r.reason??String(r.full)}]};
}
