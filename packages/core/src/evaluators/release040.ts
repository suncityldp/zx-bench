import {execFile} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import type {Scenario,ScenarioResult} from '@zxbench/types';

const root=new URL('../../../../data/release040/offline/',import.meta.url);
type Entry={hash:string;route:string};
type Grade={id:string;scenarioHash:string;score:number|null;full:boolean|null;reason?:string;format?:boolean;checks?:Record<string,boolean>};
let entries:Record<string,Entry>|undefined;
export function reviewRoute(q:Scenario){
  const req=q.requirements as Record<string,unknown>|undefined;
  if(!req?.offlineRevision && req?.text_contract!=='api-doc-7')return;
  entries??=JSON.parse(readFileSync(new URL('manifest.json',root),'utf8')).entries;
  const entry=entries?.[q.id];
  return entry?.hash===q.scenarioHash?entry?.route:undefined;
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
  if(!r||r.id!==q.id||r.scenarioHash!==q.scenarioHash||r.score!==null&&
    (!Number.isFinite(r.score)||r.score<0||r.score>100))throw Error('Invalid review receipt '+q.id);
  return r;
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
