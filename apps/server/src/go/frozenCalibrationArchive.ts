import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {goEvidenceHash} from '../../../../packages/core/dist/go/katagoProtocol.js';
const validId=(id:string)=>/^(repair-swift-fixed|sequence-swift-blind)-v[0-9]+$/.test(id);
const fail=()=>Object.assign(Error('GO_CALIBRATION_EVIDENCE_INVALID'),{code:'GO_CALIBRATION_EVIDENCE_INVALID'});
function noSecrets(value:unknown):void{if(!value||typeof value!=='object')return;for(const [key,item] of Object.entries(value)){
  if(/^(apiKey|api_key|authorization|password|access_token|secret|bearer)$/i.test(key))throw fail();noSecrets(item);
}}
export class GoFrozenCalibrationArchive {
  private validated=new Map<string,unknown>();
  constructor(private root:string){}
  private async directory(id:string){if(!validId(id))throw fail();const base=await fs.realpath(path.join(this.root,'work/go-phase8')),target=path.join(base,id);
    if((await fs.lstat(target)).isSymbolicLink())throw fail();const real=await fs.realpath(target);if(path.dirname(real).toLowerCase()!==base.toLowerCase())throw fail();return real;
  }
  async report(id:string){const directory=await this.directory(id),file=path.join(directory,'report.json'),stat=await fs.lstat(file);
    if(!stat.isFile()||stat.isSymbolicLink()||stat.size>100*1024*1024)throw fail();const report=JSON.parse(await fs.readFile(file,'utf8'));noSecrets(report);
    const {reportHash,...body}=report;if(goEvidenceHash(body)!==reportHash)throw fail();
    if(!this.validated.has(reportHash)){const {regradeFrozenCalibration}=await import(pathToFileURL(path.join(this.root,'scripts/go-frozen-calibration.mjs')).href);
      this.validated.set(reportHash,regradeFrozenCalibration(report));}
    return {id,...report};
  }
  async list(){const reports:any[]=[],incomplete:string[]=[],quarantined:string[]=[];let entries;
    try{entries=await fs.readdir(path.join(this.root,'work/go-phase8'),{withFileTypes:true});}
    catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return {reports,incomplete,quarantined};throw e;}
    for(const e of entries){if(!e.isDirectory()||!validId(e.name))continue;
      try{const r=await this.report(e.name);reports.push({id:r.id,mode:r.plan.mode,model:r.plan.model.name,createdAt:r.plan.createdAt,
        reportHash:r.reportHash,blindBeforeThisRun:r.plan.blindBeforeThisRun,independentNewMothers:r.plan.independentNewMothers,
        scores:r.results.map((v:any)=>({id:v.id,score:v.score,withinFrozenBudget:v.withinFrozenBudget,diagnostics:v.evidence.grade.diagnostics})),formalRankingReady:false});}
      catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')incomplete.push(e.name);else quarantined.push(e.name);}
    }return {reports,incomplete,quarantined};
  }
}
