import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {goEvidenceHash} from '../../../../packages/core/dist/go/katagoProtocol.js';
import {goDecisionValueDiagnostics} from '@zxbench/core';
const fail=()=>Object.assign(Error('GO_EPISODE_EVIDENCE_INVALID'),{code:'GO_EPISODE_EVIDENCE_INVALID'});
function noSecrets(value:unknown):void{if(!value||typeof value!=='object')return;for(const [key,item] of Object.entries(value)){
  if(/^(apiKey|api_key|authorization|password|access_token|secret|bearer)$/i.test(key))throw fail();noSecrets(item);
}}
/** New E archive is read-only, separate from legacy eight-turn and GTP scoring. */
export class GoInstrumentedArchive {
  constructor(private root:string){}
  private async directory(id:string){
    if(!/^instrumented-[a-z0-9-]{1,65}$/.test(id))throw fail();
    const base=await fs.realpath(path.join(this.root,'work/go-phase8')),target=path.join(base,id);
    if((await fs.lstat(target)).isSymbolicLink())throw fail();
    const real=await fs.realpath(target);if(path.dirname(real).toLowerCase()!==base.toLowerCase())throw fail();return real;
  }
  private async read(directory:string,name:string){const file=path.join(directory,name),stat=await fs.lstat(file);
    if(!stat.isFile()||stat.isSymbolicLink()||stat.size>100*1024*1024)throw fail();const value=JSON.parse(await fs.readFile(file,'utf8'));noSecrets(value);return value;
  }
  async report(id:string){
    const directory=await this.directory(id),names=(await fs.readdir(directory)).filter(n=>/^event-\d{6}\.json$/.test(n)).sort();
    if(!names.length||names.length>300||names.some((n,i)=>n!==`event-${String(i).padStart(6,'0')}.json`))throw fail();
    const events:any[]=[];for(const name of names)events.push(await this.read(directory,name));
    const {replayInstrumentedEpisode}=await import(pathToFileURL(path.join(this.root,'scripts/go-instrumented-episode.mjs')).href);
    const report=replayInstrumentedEpisode(events);
    try{const saved=await this.read(directory,'report.json');if(goEvidenceHash(saved)!==goEvidenceHash(report))throw fail();}
    catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;if(report.terminal)throw fail();}
    const values=report.rounds.filter((r:any)=>r.decision).map((r:any)=>({turn:r.turn,...goDecisionValueDiagnostics(r.decision)}));
    return {id,...report,valueDiagnostics:{rows:values,saturatedTurns:values.filter((v:any)=>v.flags.includes('SATURATED_REFERENCE_WINRATE')).length,
      pointDifferenceTurns:values.filter((v:any)=>v.flags.includes('FULL_WINRATE_SCORE_WITH_POINT_DIFFERENCE')).length,scoringPolicyChanged:false}};
  }
  async list(){const reports:any[]=[],quarantined:string[]=[];
    let entries;try{entries=await fs.readdir(path.join(this.root,'work/go-phase8'),{withFileTypes:true});}
    catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return {reports,quarantined};throw e;}
    for(const entry of entries){if(!entry.isDirectory()||!/^instrumented-[a-z0-9-]{1,65}$/.test(entry.name))continue;
      try{const r=await this.report(entry.name);reports.push({id:r.id,model:r.manifest.candidate.name,createdAt:r.manifest.createdAt,status:r.status,
        score:r.score,reason:r.terminal?.reason??'pending-or-interrupted',metrics:r.metrics,drift:r.drift,saturatedTurns:r.valueDiagnostics.saturatedTurns,reportHash:r.reportHash,formalRankingReady:false});}
      catch{quarantined.push(entry.name);}
    }return {reports,quarantined};
  }
}
