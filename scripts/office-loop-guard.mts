import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

export const officeLoopPolicy = {
  finalInstruction:'请停止探索，立即提交完整、独立、可执行的 Python 程序。从 /input 原件生成全部 /output 交付物，不依赖 /workspace。只输出程序，不再调用工具。',
  version:'office-loop-v2', reserveFraction:0.08, framingTokens:512, warnHits:4, finishHits:7, window:14,
  reviewEvery:24, warnMinutes:15, finalMinutes:8,
} as const;

const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const scanner=fileURLToPath(new URL('./office_workspace_hash.py',import.meta.url));
type Snapshot={index:Record<string,[string,string]>;changed:Record<string,string>;removed:boolean};

export class OfficeLoopGuard {
  private index:Snapshot['index']={};
  private seen=new Set<string>();
  private recent:string[]=[];
  private count=0;
  finalizing=false;

  toolTime(remainingMs:number) {
    return Math.max(0,remainingMs-officeLoopPolicy.finalMinutes*60000);
  }

  scan(python:string,workspace:string,remainingMs:number):Snapshot|null {
    if(remainingMs<=0)return null;
    const result=spawnSync(python,['-I','-B','-X','utf8',scanner,workspace],{
      input:JSON.stringify(this.index),encoding:'utf8',windowsHide:true,
      timeout:Math.min(5000,remainingMs),maxBuffer:8*1024*1024,
    });
    if(result.error && !['ETIMEDOUT','ENOBUFS'].includes((result.error as NodeJS.ErrnoException).code??''))throw result.error;
    if(result.status!==0||result.error)return null;
    return JSON.parse(result.stdout);
  }

  observe(code:string,output:string,exitCode:number|null,files:Snapshot|null,remainingMs:number) {
    const policy=officeLoopPolicy;
    const changed=files?Object.values(files.changed):[];
    const novel=changed.some(h=>!this.seen.has(h));
    const duplicate=changed.length>0&&!novel;
    if(files)this.index=files.index;
    for(const h of changed)this.seen.add(h);
    const resultHash=hash(JSON.stringify([exitCode,output]));
    const actionHash=hash(code.trim());
    const artifactHashes=[...new Set(changed)].sort();
    // Compare actual observations, excluding the ever-changing time and turn fields.
    // A new file with identical contents may have a different generated filename.
    const key=duplicate?hash(JSON.stringify([artifactHashes,resultHash])):hash(actionHash+resultHash);
    if(!files||files.removed||novel)this.recent=[];
    else {
      this.recent.push(key);
      if(this.recent.length>policy.window)this.recent.shift();
    }
    const hits=this.recent.filter(k=>k===key).length;
    this.count++;
    const reason=this.toolTime(remainingMs)===0?'time-reserve':
      hits>=policy.finishHits?'stalled':hits===policy.warnHits?'repeat':
      remainingMs<=policy.warnMinutes*60000?'time-warning':
      this.count%policy.reviewEvery===0?'checkpoint':'continue';
    if(reason==='time-reserve'||reason==='stalled')this.finalizing=true;
    const guidance=this.finalizing?policy.finalInstruction:
      reason==='repeat'?(duplicate?'多次生成内容相同的文件。':'同一操作多次返回相同结果。')+
        '请更换方法或直接交卷。继续重复将结束探索。':
      reason==='time-warning'?'剩余时间不足 15 分钟。先完成可运行的交付程序，避免反复微调。':
      reason==='checkpoint'?'请核对交付要求。若已能完成任务，立即交卷；只验证尚未解决的具体问题。':undefined;
    return {reason,guidance,hits,duplicate,artifactHashes,actionHash,resultHash,scanned:files!==null,finalizing:this.finalizing};
  }
}

export async function officeContextWindow(baseUrl:string,name:string,key?:string) {
  // A missing discovery endpoint must not turn a model's advertised output cap into its context.
  const url=new URL(baseUrl.replace(/\/$/,'')+'/models');
  const reply=await fetch(url,{signal:AbortSignal.timeout(4000),redirect:'error',
    headers:key?{Authorization:'Bearer '+key}:{}}).catch(()=>null);
  if(!reply?.ok)return null;
  const body=await reply.json().catch(()=>null);
  const item=Array.isArray(body?.data)?body.data.find((row:{id:string})=>row.id===name):null;
  const size=item?.meta?.n_ctx??item?.context_length??item?.max_model_len;
  return Number.isSafeInteger(size)&&size>0?size:null;
}

export function budgetObservation(window:number|null,used:number,observation:string) {
  const reserve=window===null?null:Math.ceil(window*officeLoopPolicy.reserveFraction);
  const left=window===null?null:window-used-officeLoopPolicy.framingTokens;
  const available=left===null?Infinity:Math.max(0,left-reserve!);
  // Bound the serialized tool payload, including escaped characters. One byte per token is conservative.
  let lo=0,hi=Math.min(observation.length,32000);
  const size=(n:number)=>Buffer.byteLength(JSON.stringify(observation.slice(0,n)));
  while(lo<hi){
    const mid=Math.ceil((lo+hi)/2);
    if(size(mid)<=available)lo=mid;
    else hi=mid-1;
  }
  const bytes=size(lo);
  const finalize=left!==null&&left-bytes<=2*reserve!;
  return {output:observation.slice(0,lo),truncated:lo<observation.length,
    context:{window,used,reserve,bytes,finalize}};
}
