import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {goEvidenceHash as hash} from '../../../../packages/core/dist/go/katagoProtocol.js';
const fail=()=>Object.assign(Error('GO_STRENGTH_EVIDENCE_INVALID'),{code:'GO_STRENGTH_EVIDENCE_INVALID'});
function noSecrets(value:unknown):void{if(!value||typeof value!=='object')return;for(const [key,item] of Object.entries(value)){
  if(/^(apiKey|api_key|authorization|password|access_token|secret|bearer)$/i.test(key))throw fail();noSecrets(item);
}}
// TT v1's variation policy repeats every four indices. Different history IDs may be
// different length prefixes of the same deterministic trajectory, not new games.
export function strengthHistoryCoverage(c:any,ids:string[]){return new Set(ids.map(id=>c.version==='go-strength-corpus-v4'
  ?`tt-policy-${c.histories.find((h:any)=>h.id===id).index%4}`:['go-strength-corpus-v5','go-strength-corpus-v6'].includes(c.version)
  ?c.histories.find((h:any)=>h.id===id).trajectoryHash:id)).size;}
/** Separate source and result archive: legacy score policies are not changed. */
export class GoStrengthArchive {
  private verified=new Set<string>();
  constructor(private root:string){}
  private async read(id:string,name:string){
    if(!/^(strength-source-v[0-9]+|strength-[a-z0-9-]+-v[0-9]+)$/.test(id))throw fail();
    const base=await fs.realpath(path.join(this.root,'work/go-phase8')),target=path.join(base,id);
    if((await fs.lstat(target)).isSymbolicLink())throw fail();
    const real=await fs.realpath(target);if(path.dirname(real).toLowerCase()!==base.toLowerCase())throw fail();
    const file=path.join(real,name),stat=await fs.lstat(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>100*1024*1024)throw fail();
    const value=JSON.parse(await fs.readFile(file,'utf8'));noSecrets(value);return value;
  }
  private async module(version:string){const file=version==='go-strength-resource-probe-v1'?'go-strength-resource-probe.mjs':version==='go-strength-cross-calibration-v1'?'go-strength-cross.mjs':
    version==='go-strength-corpus-v6'||version==='go-strength-calibration-v6'?'go-gobench-strength-v3.mjs':
    version==='go-strength-corpus-v5'||version==='go-strength-calibration-v5'?'go-gobench-strength-v2.mjs':
    version==='go-strength-corpus-v4'||version==='go-strength-calibration-v4'?'go-gobench-strength.mjs':
    version==='go-strength-corpus-v3'?'go-strength-diverse.mjs':version==='go-strength-calibration-v3'?'go-strength-fixed-runner.mjs':
    version==='go-strength-corpus-v2'||version==='go-strength-calibration-v2'?'go-strength-expansion.mjs':'go-strength-challenge.mjs';
    return import(pathToFileURL(path.join(this.root,'scripts',file)).href);}
  async report(id:string){if(id.startsWith('strength-source-'))throw fail();const r=await this.read(id,'report.json'),{reportHash,...body}=r;
    if(hash(body)!==reportHash)throw fail();if(!this.verified.has(reportHash)){const m=await this.module(r.plan?.version);
      (r.plan?.version==='go-strength-resource-probe-v1'?m.replayResourceProbe:r.plan?.version==='go-strength-cross-calibration-v1'?m.replayStrengthCrossCalibration:['go-strength-calibration-v4','go-strength-calibration-v5','go-strength-calibration-v6'].includes(r.plan?.version)?m.replayTTCalibration:r.plan?.version==='go-strength-calibration-v3'?m.replayStratifiedCalibration:r.plan?.version==='go-strength-calibration-v2'?m.replayExpansionCalibration:m.replayStrengthCalibration)(r);this.verified.add(reportHash);}
    return {id,...r};
  }
  async list(){const sources:any[]=[],reports:any[]=[],incomplete:string[]=[],failed:any[]=[],quarantined:string[]=[];let entries;
    try{entries=await fs.readdir(path.join(this.root,'work/go-phase8'),{withFileTypes:true});}
    catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return {sources,reports,incomplete,failed,quarantined};throw e;}
    for(const e of entries){if(!e.isDirectory()||!/^(strength-source-v[0-9]+|strength-[a-z0-9-]+-v[0-9]+)$/.test(e.name))continue;
      try{if(e.name.startsWith('strength-source-')){const c=await this.read(e.name,'corpus.private.json'),{corpusHash,...body}=c;
          if(hash(body)!==corpusHash)throw fail();if(!this.verified.has(corpusHash)){const m=await this.module(c.version);
            (['go-strength-corpus-v4','go-strength-corpus-v5','go-strength-corpus-v6'].includes(c.version)?m.verifyTTCorpus:c.version==='go-strength-corpus-v3'?m.verifyDiverseCorpus:c.version==='go-strength-corpus-v2'?m.verifyExpansionCorpus:m.verifyStrengthCorpus)(c);this.verified.add(corpusHash);}
          // Gold moves and private engine responses are never projected by this source endpoint.
          sources.push({id:e.name,corpusHash,tasks:c.entries.length,gameHistories:strengthHistoryCoverage(c,c.entries.map((v:any)=>v.historyId)),
            recordedHistoryIds:new Set(c.entries.map((v:any)=>v.historyId)).size,
            generatedHistories:c.histories.length,colorCoverage:[...new Set(c.entries.map((v:any)=>v.search[0].root.response.rootInfo.currentPlayer))].sort(),
            sourceFamilies:1,searchVisits:[(c.policy.admission??c.policy).screeningVisits,(c.policy.admission??c.policy).confirmationVisits],baselineScoreCeiling:(c.policy.admission??c.policy).maxBaselineScore,
            constructionFamily:c.policy.family,cacheStats:c.cacheStats??null,rulesetId:c.entries[0].position.rulesetId,komi:c.entries[0].position.komi,
            openingEvaluationsReused:c.version==='go-strength-corpus-v2'?c.openingChoices.length*c.histories.length:0,
            candidateCallsAtFreeze:c.candidateCalls,formalRankingReady:false});
        }else{const r=await this.report(e.name);reports.push({id:e.name,model:r.plan.model.name,createdAt:r.plan.createdAt,score:r.score,
          scores:r.results.map((v:any)=>({id:v.id,...v.grade,outputTokens:v.output?.usage?.outputTokens??null,latencyMs:v.output?.latencyMs??null})),
          corpusHash:r.plan.corpusHash,blindBeforeThisRun:r.plan.blindBeforeThisRun??true,conditionsIdentical:r.plan.conditionsIdentical??null,
          maxOutputTokens:r.plan.resources?.maxOutputTokens??r.plan.maxOutputTokens,calls:r.calls,restarts:r.restarts??0,compactions:r.compactions??0,
          rulesetId:r.corpus.entries[0].position.rulesetId,komi:r.corpus.entries[0].position.komi,
          gameHistories:strengthHistoryCoverage(r.corpus,r.results.map((v:any)=>r.corpus.entries.find((x:any)=>x.id===v.id).historyId)),reportHash:r.reportHash,formalRankingReady:false});}
      }catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT'){
          try{const f=await this.read(e.name,'failure.json');failed.push({id:e.name,reason:f.reason??f.code??'FAILED',score:null});}
          catch(f){if((f as NodeJS.ErrnoException).code==='ENOENT')incomplete.push(e.name);else quarantined.push(e.name);}
        }else quarantined.push(e.name);}
    }return {sources,reports,incomplete,failed,quarantined};
  }
}
