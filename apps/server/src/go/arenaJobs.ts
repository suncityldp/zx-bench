import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {goEvidenceHash} from '../../../../packages/core/dist/go/katagoProtocol.js';

const invalid=()=>Object.assign(Error('GO_JOB_PROGRESS_INVALID'),{code:'GO_JOB_PROGRESS_INVALID'});
const check=(ok:unknown)=>{if(!ok)throw invalid();};
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const date=(value:unknown)=>typeof value==='string'&&Number.isFinite(Date.parse(value));
const text=(value:unknown)=>typeof value==='string'&&value.length<=200?value:null;
const number=(value:unknown)=>Number.isSafeInteger(value)&&Number(value)>0?value as number:null;
function noSecrets(value:any):void{if(!value||typeof value!=='object')return;for(const [key,item] of Object.entries(value)){
 check(!/^(apiKey|api_key|authorization|password|access_token|secret|bearer)$/i.test(key));noSecrets(item);
}}
const key=(row:any)=>`${row.ply}:${row.attempt}:${row.color}`;
function turn(row:any){check(Number.isSafeInteger(row.ply)&&row.ply>0&&Number.isSafeInteger(row.attempt)&&row.attempt>0&&['B','W'].includes(row.color));}
type Events={plies:number;responses:number;accepted:number;rejected:number;empty:number;knownOutputTokens:number;unknownUsageResponses:number;contextResets:number;reasoningRestarts:number;contextCompactions:number;errors:number;lastKey:string|null};
type Intents={count:number;last:{ply:number;attempt:number;color:string;intentAt:string;beforeHash?:string;promptHash?:string}|null};
type Cache={offset:number;size:number;mtimeMs:number;birthtimeMs:number;ino:number;value:any};

/** Partial journals are progress evidence only. No process probe, score or reasoning is exposed. */
export class GoArenaJobs {
 private cache=new Map<string,Cache>();
 private queues=new Map<string,Promise<any>>();
 constructor(private root:string,private now:()=>number=Date.now){}
 private async plain(file:string){check(!(await fs.lstat(file)).isSymbolicLink());}
 private async optional(file:string){try{await this.plain(file);return true;}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return false;throw e;}}
 private async json(file:string){await this.plain(file);const value=JSON.parse(await fs.readFile(file,'utf8'));noSecrets(value);return value;}
 private journal<T>(file:string,initial:()=>T,reduce:(value:T,row:any)=>void):Promise<T>{
  const pending=(this.queues.get(file)??Promise.resolve()).catch(()=>{}).then(()=>this.readJournal(file,initial,reduce));
  this.queues.set(file,pending);return pending.finally(()=>{if(this.queues.get(file)===pending)this.queues.delete(file);});
 }
 private async readJournal<T>(file:string,initial:()=>T,reduce:(value:T,row:any)=>void):Promise<T>{
  if(!await this.optional(file)){this.cache.delete(file);return initial();}
  const handle=await fs.open(file,'r');
  try{
   const stat=await handle.stat(),prior=this.cache.get(file);
   // Append-only files reuse aggregates; replacement, truncation or same-size edits rebuild them.
   const reuse=prior&&prior.birthtimeMs===stat.birthtimeMs&&prior.ino===stat.ino&&stat.size>=prior.size&&
    (stat.size>prior.size||stat.mtimeMs===prior.mtimeMs);
   const next:Cache={offset:reuse?prior.offset:0,size:stat.size,mtimeMs:stat.mtimeMs,birthtimeMs:stat.birthtimeMs,ino:stat.ino,value:structuredClone(reuse?prior.value:initial())};
   if(reuse&&stat.size===prior.size)return structuredClone(next.value);
   let position=next.offset,buffer=Buffer.alloc(0);
   while(position<stat.size){
    const chunk=Buffer.alloc(Math.min(65536,stat.size-position)),{bytesRead}=await handle.read(chunk,0,chunk.length,position);if(!bytesRead)break;
    position+=bytesRead;buffer=Buffer.concat([buffer,chunk.subarray(0,bytesRead)]);let newline;
    while((newline=buffer.indexOf(10))>=0){const line=buffer.subarray(0,newline);check(line.length<=4*1024*1024);
     if(line.length){const row=JSON.parse(line.toString('utf8'));noSecrets(row);reduce(next.value,row);}
     next.offset+=newline+1;buffer=buffer.subarray(newline+1);
    }
    check(buffer.length<=4*1024*1024);
   }
   // An in-flight final line is reread when its newline arrives; never invent a completed response.
   this.cache.set(file,next);return structuredClone(next.value);
  }finally{await handle.close();}
 }
 private async game(directory:string,n:number){
  const file=path.join(directory,`game-${n}.manifest.json`);if(!await this.optional(file))return null;
  const manifest=await this.json(file);check(manifest.version==='zx-go-gobench-api-v1'&&manifest.players?.B&&manifest.players?.W);
  const events=await this.journal<Events>(path.join(directory,`game-${n}.events.jsonl`),()=>({plies:0,responses:0,accepted:0,rejected:0,empty:0,knownOutputTokens:0,unknownUsageResponses:0,contextResets:0,reasoningRestarts:0,contextCompactions:0,errors:0,lastKey:null}),(v,e)=>{
   turn(e);v.lastKey=key(e);if(e.afterHash){check(e.accepted===true&&e.ply===v.plies+1);v.plies++;}
   if(e.errorCode)v.errors++;
   if(manifest.players[e.color]?.kind!=='model_adapter'||!e.output)return;
   v.responses++;if(e.accepted===true)v.accepted++;else v.rejected++;
   check(typeof e.output.content==='string');if(!e.output.content.trim())v.empty++;
   const usage=e.output.usage;if(usage?.source==='provider'&&Number.isSafeInteger(usage.outputTokens)&&usage.outputTokens>=0)v.knownOutputTokens+=usage.outputTokens;else v.unknownUsageResponses++;
   if(e.conversation?.resetReason==='context-capacity')v.contextResets++;
   if(e.conversation?.resetReason==='reasoning-restart')v.reasoningRestarts++;
   if(e.conversation?.resetReason==='reasoning-compaction')v.contextCompactions++;
  });
  const intents=await this.journal<Intents>(path.join(directory,`game-${n}.requests.jsonl`),()=>({count:0,last:null}),(v,e)=>{
   turn(e);check(date(e.intentAt));v.count++;v.last={ply:e.ply,attempt:e.attempt,color:e.color,intentAt:e.intentAt,beforeHash:e.beforeHash,promptHash:e.promptHash};
  });
  const terminalFilePresent=await this.optional(path.join(directory,`game-${n}.json`));
  const pending=!terminalFilePresent&&intents.last&&key(intents.last)!==events.lastKey?intents.last:null;
  let generation:null|{reasoningChars:number;answerChars:number;lastGeneratedAt:string|null;ageMs:number|null}=null;
  const progressFile=path.join(directory,`game-${n}.progress.json`);
  if(pending&&await this.optional(progressFile)){
   const p=await this.json(progressFile);
   if(key(p)===key(pending)&&p.beforeHash===pending.beforeHash&&p.promptHash===pending.promptHash&&
    Number.isSafeInteger(p.reasoningChars)&&p.reasoningChars>=0&&Number.isSafeInteger(p.answerChars)&&p.answerChars>=0&&
    (p.lastGeneratedAt===null||date(p.lastGeneratedAt))){
    generation={reasoningChars:p.reasoningChars,answerChars:p.answerChars,lastGeneratedAt:p.lastGeneratedAt,
     ageMs:p.lastGeneratedAt===null?null:Math.max(0,this.now()-Date.parse(p.lastGeneratedAt))};
   }
  }
  let elapsedMs:number|null=null;
  const checkpointFile=path.join(directory,`game-${n}.checkpoint.json`);
  if(await this.optional(checkpointFile)){
   const c=await this.json(checkpointFile),{checkpointHash,...body}=c;
   check(checkpointHash===goEvidenceHash(body)&&c.manifestHash===goEvidenceHash(manifest)&&Number.isSafeInteger(c.elapsedMs)&&c.elapsedMs>=0);
   elapsedMs=c.elapsedMs+(pending?Math.max(0,this.now()-Date.parse(pending.intentAt)):0);
  }
  const conditions=Object.entries(manifest.players).filter(([,p]:any)=>p.kind==='model_adapter').map(([color,p]:any)=>{
   const policy=manifest.conversationPolicies?.[color];return {color,modelName:text(p.modelId),contextWindowTokens:number(policy?.contextWindowTokens),maxOutputTokens:number(policy?.maxOutputTokens),requestTimeoutMs:number(policy?.parameters?.timeout),minAnswerHeadroom:number(policy?.minAnswerHeadroom),idleTimeoutMs:number(policy?.idleTimeoutMs),reasoningBudgetTokens:number(policy?.reasoningBudgetTokens),recoveryPolicy:text(policy?.recoveryPolicy),unboundedRequest:['zx-gobench-openai-conversation-v2','zx-gobench-openai-conversation-v3'].includes(policy?.version)&&policy.requestHardTimeoutMs===null};
  });
  const {lastKey,...counts}=events;
  const softWallMs=number(manifest.guard?.softWallMs),hardWallMs=number(manifest.guard?.wallMs);
  return {game:n,terminalFilePresent,verified:false,requests:intents.count,...counts,pending:pending?{ply:pending.ply,attempt:pending.attempt,color:pending.color,intentAt:pending.intentAt}:null,conditions,generation,elapsedMs,softWallMs,hardWallMs,softWallExceeded:!terminalFilePresent&&elapsedMs!==null&&softWallMs!==null&&elapsedMs>=softWallMs};
 }
 async list(){
  const base=path.join(this.root,'work/go-phase8'),jobs:any[]=[],quarantined:string[]=[];
  let entries;try{entries=await fs.readdir(base,{withFileTypes:true});}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return {jobs,quarantined};throw e;}
  await this.plain(path.dirname(base));await this.plain(base);const realBase=await fs.realpath(base);
  for(const entry of entries){if(!entry.isDirectory()||!/^[a-z0-9][a-z0-9-]{0,75}-job$/.test(entry.name))continue;
   try{
    const jobDirectory=path.join(base,entry.name),id=entry.name.slice(0,-4),directory=path.join(base,id);
    check((await fs.realpath(jobDirectory)).toLowerCase()===path.join(realBase,entry.name).toLowerCase());
    const plan=await this.json(path.join(jobDirectory,'plan.json')),{planHash,...body}=plan;
    check(['zx-gobench-local-job-v1','zx-gobench-gtp-job-v1'].includes(plan.version)&&planHash===hash(body)&&plan.root===path.resolve(this.root)&&plan.jobDirectory===jobDirectory&&
     Array.isArray(plan.argv)&&plan.argv[1]===directory&&(plan.version==='zx-gobench-gtp-job-v1'?plan.argv[0]==='local-gtp':['baseline','katago','local','local-fast','local-ceiling'].includes(plan.argv[0])));
    const state=await this.json(path.join(jobDirectory,'state.json'));
    check(state.planHash===planHash&&['starting','running','completed','failed',...(plan.version==='zx-gobench-gtp-job-v1'?['waiting']:[])].includes(state.status)&&date(state.updatedAt));
    const heartbeatAgeMs=Math.max(0,this.now()-Date.parse(state.updatedAt));
    let games:any[]=[];if(await this.optional(directory)){
     check((await fs.realpath(directory)).toLowerCase()===path.join(realBase,id).toLowerCase());
     games=(await Promise.all([1,2].map(n=>this.game(directory,n)))).filter(Boolean);
    }
    jobs.push({id,mode:plan.argv[0],planHash,lastRecordedStatus:state.status,errorCode:text(state.errorCode),startedAt:date(state.startedAt)?state.startedAt:null,
     updatedAt:state.updatedAt,heartbeatAgeMs,heartbeatStale:['starting','running','waiting'].includes(state.status)&&heartbeatAgeMs>20000,
     processIdentityVerified:false,progressVerified:false,formalRankingReady:false,games});
   }catch{quarantined.push(entry.name);}
  }
  return {jobs:jobs.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)),quarantined};
 }
}
