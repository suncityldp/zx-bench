import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {GoState} from '@zxbench/core';
import {goEvidenceHash} from '../../../../packages/core/dist/go/katagoProtocol.js';
const fail=()=>Object.assign(Error('GO_CHALLENGE_EVIDENCE_INVALID'),{code:'GO_CHALLENGE_EVIDENCE_INVALID'});
function noSecrets(value:unknown):void{if(!value||typeof value!=='object')return;for(const [key,item] of Object.entries(value)){
  if(/^(apiKey|api_key|authorization|password|access_token|secret|bearer)$/i.test(key))throw fail();noSecrets(item);
}}
/** Read-only challenge results. Incomplete batches expose coverage, never provisional scores. */
export class GoChallengeArchive {
  private validated=new Set<string>();
  constructor(private root:string){}
  private async read(directory:string,name:string){
    const file=path.join(directory,name);if((await fs.lstat(file)).isSymbolicLink())throw fail();const value=JSON.parse(await fs.readFile(file,'utf8'));noSecrets(value);return value;
  }
  private async directory(id:string){
    if(!/^[a-z0-9][a-z0-9-]{0,79}$/.test(id))throw fail();const base=await fs.realpath(path.join(this.root,'work/go-phase8')),real=await fs.realpath(path.join(base,id));
    if(path.dirname(real).toLowerCase()!==base.toLowerCase())throw fail();return real;
  }
  private async corpus(hash:string){
    const entries=await fs.readdir(path.join(this.root,'work/go-phase8'),{withFileTypes:true});
    for(const entry of entries.filter(e=>e.isDirectory()&&/^challenge-corpus-v[0-9]+$/.test(e.name))){
      try{const c=await this.read(await this.directory(entry.name),'corpus.private.json'),{corpusHash,...body}=c;
        if(corpusHash===hash&&goEvidenceHash(body)===hash){
          if(!this.validated.has(hash)){
            if(c.version==='go-six-choice-challenge-v1'){const {verifyChoiceCorpus}=await import(pathToFileURL(path.join(this.root,'scripts/go-choice-challenge.mjs')).href);await verifyChoiceCorpus(c);}
            else {const {verifyCorpus}=await import(pathToFileURL(path.join(this.root,'scripts/go-challenge-run.mjs')).href);await verifyCorpus(c);}this.validated.add(hash);
          }return c;
        }
      }catch{}
    }throw fail();
  }
  async report(id:string){
    const directory=await this.directory(id),receipt=await this.read(directory,'receipt.json'),plan=receipt.plan;
    const choice=plan.version==='go-six-choice-challenge-v1';if(!choice&&plan.version!=='go-branch-challenge-local-run-v1')throw fail();
    const corpus=await this.corpus(plan.corpusHash),corpusHash=corpus.corpusHash,
      modulePath=pathToFileURL(path.join(this.root,'scripts/go-challenge-run.mjs')).href,{verifyRun}=await import(modulePath);
    if(choice){const {verifyChoiceRun}=await import(pathToFileURL(path.join(this.root,'scripts/go-choice-challenge.mjs')).href);await verifyChoiceRun(directory,corpus);}
    else await verifyRun(directory,corpus);noSecrets(receipt);
    return {id,verified:true,taskMode:choice?'six_choice':'branch_values',receiptHash:receipt.receiptHash,corpusHash,model:plan.model,formalRankingReady:false,summary:receipt.summary,
      conditions:corpus.conditions.map((c:any,i:number)=>({id:c.id,motherId:c.motherId,horizonPlies:c.contract.objective.horizonPlies,
        metric:c.contract.objective.metric,targets:c.contract.objective.targets,board:new GoState(c.contract.go.position).snapshot().board,prompt:c.prompt,
        shortcutValues:c.shortcuts,admission:c.admission,output:receipt.results[i].output??null,scoring:receipt.results[i].scoring??null,
        status:receipt.results[i].status,errorCode:receipt.results[i].errorCode??null})),
      disclosure:choice?'12 个六候选选点条件，8 个棋盘；后续对手着法不受候选列表限制。32K/600秒，未要求报告分支值；同一程序化来源家族，不进入正式排名。':
        '12 个开发条件，8 个棋盘；同一程序化来源家族。最佳点和分支估值分别评分，不进入正式排名。'};
  }
  async list(){
    const base=path.join(this.root,'work/go-phase8'),reports:any[]=[],incomplete:any[]=[],crossChecks:any[]=[],quarantined:string[]=[];
    let entries;try{entries=await fs.readdir(base,{withFileTypes:true});}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return {reports,incomplete,crossChecks,quarantined};throw e;}
    for(const entry of entries){if(!entry.isDirectory()||!/^challenge-[a-z0-9-]+-v[0-9]+$/.test(entry.name))continue;
      let directory:string,plan:any;try{directory=await this.directory(entry.name);plan=await this.read(directory,'plan.json');}catch{continue;}
      if(plan.version==='go-branch-cross-probe-v1'){
        try{const receipt=await this.read(directory,'receipt.json'),corpus=await this.corpus(plan.corpusHash),
          {verifyProbe}=await import(pathToFileURL(path.join(this.root,'scripts/go-challenge-cross-probe.mjs')).href),result=verifyProbe(receipt,corpus);
          crossChecks.push({id:entry.name,...result,branches:receipt.scoring?.branches??[],disclosure:plan.disclosure});
        }catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')quarantined.push(entry.name);}continue;
      }
      const choice=plan.version==='go-six-choice-challenge-v1';if(!choice&&plan.version!=='go-branch-challenge-local-run-v1')continue;
      try{await fs.access(path.join(directory,'receipt.json'));}catch(e){
        if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;
        let completed=0;try{const text=await fs.readFile(path.join(directory,'results.jsonl'),'utf8');completed=text.trim().split('\n').filter(Boolean).length;}catch{}
        let stop:any;try{
          if(choice)throw Object.assign(Error('not applicable'),{code:'ENOENT'});
          await this.read(directory,'interruption.json');const corpus=await this.corpus(plan.corpusHash),
            {verifyInterruption}=await import(pathToFileURL(path.join(this.root,'scripts/go-challenge-interruption.mjs')).href);stop=await verifyInterruption(directory,corpus);
        }catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT'){quarantined.push(entry.name);continue;}}
        incomplete.push({id:entry.name,model:plan.model,completed,planned:choice?plan.budget.maxRequests:plan.maxRequests,status:stop?'interrupted':'incomplete',
          ...(stop?{attempted:stop.attemptedRequests,resourceLimited:stop.completedRequests,unattempted:stop.unattempted,abilityScore:null,reason:stop.reason}: {})});continue;
      }
      try{const r=await this.report(entry.name);reports.push({id:r.id,taskMode:r.taskMode,model:r.model,receiptHash:r.receiptHash,summary:r.summary});}catch{quarantined.push(entry.name);}
    }
    return {reports,incomplete,crossChecks,quarantined};
  }
}
