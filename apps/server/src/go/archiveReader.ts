import {Worker} from 'node:worker_threads';
export type GoArchiveKind='arena'|'challenges'|'episodes'|'calibrations'|'strength'|'renewal'|'improvements'|'qwen'|'medium'|'tactical';
type Operation='list'|'report'|'game'|'export';
/** Reuse the original read-only verifiers without blocking HTTP progress and exports. */
export class GoArchiveReader{
 private worker?:Worker;private nextId=0;
 private pending=new Map<number,{resolve:(v:any)=>void;reject:(e:Error)=>void}>();
 private inflight=new Map<string,Promise<any>>();private closed=false;
 constructor(private root:string,private workerUrl=new URL('./archiveWorker.js',import.meta.url)){}
 private fail(code='GO_ARCHIVE_VERIFICATION_FAILED'){
  const worker=this.worker;this.worker=undefined;
  for(const p of this.pending.values())p.reject(Object.assign(Error(code),{code}));
  this.pending.clear();this.inflight.clear();if(worker)void worker.terminate();
 }
 private ensureWorker(){
  if(this.worker)return this.worker;
  const worker=new Worker(this.workerUrl,{workerData:{root:this.root}});this.worker=worker;
  worker.on('message',m=>{
   if(this.worker!==worker)return;const p=this.pending.get(m?.id);
   if(!p||typeof m.ok!=='boolean'||(m.ok&&m.data===undefined)){this.fail();return;}
   this.pending.delete(m.id);
   if(m.ok)p.resolve(m.data);else{const code=/^GO_[A-Z0-9_]+$/.test(m.code??'')?m.code:'GO_ARCHIVE_VERIFICATION_FAILED';p.reject(Object.assign(Error(code),{code}));}
   if(!this.pending.size)worker.unref();
  });
  worker.on('error',()=>{if(this.worker===worker)this.fail();});
  worker.on('exit',()=>{if(this.worker===worker)this.fail();});worker.unref();return worker;
 }
 read(kind:GoArchiveKind,operation:Operation,id?:string,game?:number):Promise<any>{
  if(this.closed)return Promise.reject(Object.assign(Error('GO_ARCHIVE_CLOSED'),{code:'GO_ARCHIVE_CLOSED'}));
  const key=JSON.stringify([kind,operation,id,game]),existing=this.inflight.get(key);if(existing)return existing;
  const requestId=++this.nextId;
  const promise=new Promise<any>((resolve,reject)=>{
   try{const worker=this.ensureWorker();this.pending.set(requestId,{resolve,reject});worker.ref();worker.postMessage({id:requestId,kind,operation,archiveId:id,game});}
   catch{this.pending.delete(requestId);reject(Object.assign(Error('GO_ARCHIVE_VERIFICATION_FAILED'),{code:'GO_ARCHIVE_VERIFICATION_FAILED'}));}
  });
  this.inflight.set(key,promise);void promise.then(()=>{if(this.inflight.get(key)===promise)this.inflight.delete(key);},()=>{if(this.inflight.get(key)===promise)this.inflight.delete(key);});return promise;
 }
 async close(){this.closed=true;const worker=this.worker;this.fail('GO_ARCHIVE_CLOSED');if(worker)await worker.terminate();}
}
