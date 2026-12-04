import {Worker} from 'node:worker_threads';
import type {GoCatalogData} from './catalog.js';
/** Keep the full verifier, but run its CPU-bound proof checks away from API progress polling. */
export function loadGoCatalogInWorker(root:string,workerUrl=new URL('./catalogWorker.js',import.meta.url)):Promise<GoCatalogData>{
  return new Promise((resolve,reject)=>{
    const worker=new Worker(workerUrl,{workerData:{root}});let settled=false;
    const fail=(code='GO_CATALOG_VERIFICATION_FAILED')=>{if(settled)return;settled=true;reject(Object.assign(Error(code),{code}));void worker.terminate();};
    worker.once('message',message=>{
      if(settled)return;
      if(message?.ok!==true||!message.data?.catalog||!(message.data.proofs instanceof Map)){
        fail(/^GO_[A-Z0-9_]+$/.test(message?.code??'')?message.code:'GO_CATALOG_VERIFICATION_FAILED');return;}
      settled=true;resolve(message.data);void worker.terminate();
    });
    worker.once('error',()=>fail());worker.once('exit',()=>{if(!settled)fail();});
  });
}
