import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {goEvidenceHash as hash} from '../../../../packages/core/dist/go/katagoProtocol.js';
const fail=()=>Object.assign(Error('GO_RENEWAL_EVIDENCE_INVALID'),{code:'GO_RENEWAL_EVIDENCE_INVALID'});
const secrets=(v:any):void=>{if(v&&typeof v==='object')for(const [k,x] of Object.entries(v)){if(/^(apiKey|api_key|authorization|secret|password|access_token)$/i.test(k))throw fail();secrets(x);}};
export class GoRenewalArchive{
 private verified=new Set<string>();constructor(private root:string){}
 private async read(id:string,name:string){if(!/^development-renewal-(source|[a-z0-9-]+)-v[0-9]+$/.test(id)||!['corpus.private.json','report.json','progress.json','stopped.json','failure.json'].includes(name))throw fail();
  const base=await fs.realpath(path.join(this.root,'work/go-phase8')),dir=path.join(base,id);if((await fs.lstat(dir)).isSymbolicLink())throw fail();const real=await fs.realpath(dir);if(path.dirname(real).toLowerCase()!==base.toLowerCase())throw fail();const file=path.join(real,name),stat=await fs.lstat(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>100*1024*1024)throw fail();const v=JSON.parse((await fs.readFile(file,'utf8')).replace(/^\uFEFF/,''));secrets(v);return v;}
 private async verifier(file:string){return import(pathToFileURL(path.join(this.root,'scripts',file)).href);}
 async report(id:string){const r=await this.read(id,'report.json'),{reportHash,...b}=r;if(hash(b)!==reportHash)throw fail();if(!this.verified.has(reportHash)){const cross=r.plan?.version==='go-renewal-cross-v1',m=await this.verifier(cross?'go-development-renewal-cross.mjs':'go-development-renewal-pilot.mjs');if(cross)m.replayRenewalCross(r);else m.replayRenewalPilot(r);this.verified.add(reportHash);}return {id,...r};}
 async list(){const sources:any[]=[],reports:any[]=[],active:any[]=[],failed:any[]=[],quarantined:string[]=[];const dirs=await fs.readdir(path.join(this.root,'work/go-phase8'),{withFileTypes:true});for(const e of dirs){if(!e.isDirectory()||!/^development-renewal-(source|[a-z0-9-]+)-v[0-9]+$/.test(e.name))continue;
  try{if(e.name.startsWith('development-renewal-source-')){const c=await this.read(e.name,'corpus.private.json');if(!this.verified.has(c.corpusHash)){const m=await this.verifier('go-development-renewal-verify.mjs');m.verifyRenewalCorpus(c);this.verified.add(c.corpusHash);}sources.push({id:e.name,corpusHash:c.corpusHash,planned:30,qualified:30,conditions:c.entries.reduce((n:number,x:any)=>n+x.conditions.length,0),groups:Object.fromEntries(Object.keys(c.policy.quotas).map(g=>[g,c.entries.filter((x:any)=>x.group===g).length])),validationMothers:c.entries.filter((x:any)=>x.split==='validation').length,sourceFamilies:new Set(c.entries.map((x:any)=>x.sourceFamilyId)).size,constructionMethods:c.constructionMethods,statisticalIndependenceEstablished:false,scope:c.policy.scope,historicalQualificationChanged:false,formalRankingReady:false});}
   else{const r=await this.report(e.name);reports.push({id:e.name,reportHash:r.reportHash,model:r.plan.model.name,corpusHash:r.plan.corpusHash,calls:r.calls,cloudCalls:r.cloudCalls,results:r.results.map((x:any)=>({id:x.id,motherId:x.motherId,condition:x.condition,split:x.split,grade:x.grade,attempts:x.attempts.length,outputTokens:x.output?.usage?.outputTokens??null,latencyMs:x.output?.latencyMs??null})),formalRankingReady:false});}
  }catch(err){if((err as NodeJS.ErrnoException).code==='ENOENT'){let handled=false;for(const name of ['stopped.json','failure.json'])try{const f=await this.read(e.name,name);failed.push({id:e.name,reason:f.reason,qualifiedPreserved:f.preservedQualifiedEntries??null,score:null});handled=true;break;}catch(x){if((x as NodeJS.ErrnoException).code!=='ENOENT'){quarantined.push(e.name);handled=true;break;}}
    if(!handled)try{const p=await this.read(e.name,'progress.json');active.push({id:e.name,progress:p});}catch{active.push({id:e.name,progress:null});}
   }else quarantined.push(e.name);}}
  return {sources,reports,active,failed,quarantined};
 }
}
