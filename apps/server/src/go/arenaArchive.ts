import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {GoState,GoBenchState,normalizeGoCandidateOutput} from '@zxbench/core';
import {GoArenaJobs} from './arenaJobs.js';
const fail=()=>Object.assign(Error('GO_ARENA_EVIDENCE_INVALID'),{code:'GO_ARENA_EVIDENCE_INVALID'});
function noSecrets(value:unknown):void{if(!value||typeof value!=='object')return;for(const [key,item] of Object.entries(value)){
 if(/^(apiKey|api_key|authorization|password|access_token|secret|bearer)$/i.test(key))throw fail();noSecrets(item);
}}
/** Read-only archive; the same portable verifier runs before any result is exposed. */
export class GoArenaArchive {
 private progress:GoArenaJobs;
 constructor(private root:string,private verifier?:(pair:any,games:any[])=>void,private gtpVerifier?:(receipt:any,pair:any,games:any[],ledgers:any[])=>void){this.progress=new GoArenaJobs(root);}
 jobs(){return this.progress.list();}
 private directory(id:string){if(!/^[a-z0-9][a-z0-9-]{0,79}$/.test(id))throw fail();return path.join(this.root,'work/go-phase8',id);}
 async pair(id:string){
  const directory=this.directory(id);
  const base=await fs.realpath(path.join(this.root,'work/go-phase8')),real=await fs.realpath(directory);
  if(path.dirname(real).toLowerCase()!==base.toLowerCase())throw fail();
  for(const name of ['pair.json','game-1.json','game-2.json'])if((await fs.lstat(path.join(directory,name))).isSymbolicLink())throw fail();
  const pair=JSON.parse(await fs.readFile(path.join(directory,'pair.json'),'utf8')),
   games=await Promise.all([1,2].map(async n=>JSON.parse(await fs.readFile(path.join(directory,`game-${n}.json`),'utf8'))));
  noSecrets({pair,games});const aligned=games[0].manifest.version==='zx-go-gobench-api-v1',verifierPath=pathToFileURL(path.join(this.root,aligned?'scripts/go-gobench.mjs':'scripts/go-arena.mjs')).href;
  const verify=this.verifier??(await import(verifierPath))[aligned?'verifyGoBenchPair':'verifyArenaPair'];verify(pair,games);
  let gtpEvidence:{receipt:any;ledgers:any[]}|undefined;
  if(games.some((g:any)=>Object.values(g.manifest.players).some((p:any)=>p.kind==='gtp_baseline'))){
   for(const name of ['pilot.json','game-1.gtp.jsonl','game-2.gtp.jsonl'])if((await fs.lstat(path.join(directory,name))).isSymbolicLink())throw fail();
   const receipt=JSON.parse(await fs.readFile(path.join(directory,'pilot.json'),'utf8')),
    ledgers=await Promise.all([1,2].map(async n=>{const raw=(await fs.readFile(path.join(directory,`game-${n}.gtp.jsonl`),'utf8')).trim();return raw?raw.split('\n').map(line=>JSON.parse(line)):[];}));
   noSecrets({receipt,ledgers});
   const gtpVerify=this.gtpVerifier??(await import(pathToFileURL(path.join(this.root,'scripts/go-gobench-gtp-pilot.mjs')).href)).verifyGtpPilot;
   gtpVerify(receipt,pair,games,ledgers);gtpEvidence={receipt,ledgers};
  }
  return {pair,games,gtpEvidence};
 }
 async list(){
  const base=path.join(this.root,'work/go-phase8'),pairs:any[]=[],quarantined:string[]=[];
  let entries;try{entries=await fs.readdir(base,{withFileTypes:true});}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return {pairs,quarantined,links:[]};throw e;}
  for(const entry of entries){if(!entry.isDirectory()||!/^[a-z0-9][a-z0-9-]{0,79}$/.test(entry.name))continue;
   try{await fs.access(path.join(base,entry.name,'pair.json'));}catch{continue;}
   try{const {pair,games}=await this.pair(entry.name);pairs.push({id:entry.name,reportHash:pair.reportHash,formalRankingReady:false,
    protocol:games[0].manifest.version==='zx-go-gobench-api-v1'?'gobench-aligned':'zx-original',mode:pair.mode,
    promptVersion:games[0].manifest.version==='zx-go-gobench-api-v1'?'gobench':games[0].manifest.promptVersion??'v1',games:games.map((r:any,i:number)=>({game:i+1,black:r.manifest.players.B.modelId,white:r.manifest.players.W.modelId,
     status:r.status,reason:r.reason,winner:r.winner,plies:r.finalState.position.moves.length,elapsedMs:r.elapsedMs,modelRequests:r.events.filter((e:any)=>r.manifest.players[e.color].kind==='model_adapter').length,
     modelResponses:r.events.filter((e:any)=>e.output&&r.manifest.players[e.color].kind==='model_adapter').length}))});
   }catch{quarantined.push(entry.name);}
  }
  const links:Record<string,unknown>[]=[];
  for(const entry of entries)if(entry.isFile()&&/^[a-z0-9-]+diagnostic-arena-link[a-z0-9-]*\.json$/.test(entry.name)){
   try{const bundle=JSON.parse(await fs.readFile(path.join(base,entry.name),'utf8'));noSecrets(bundle);
    const modulePath=pathToFileURL(path.join(this.root,'scripts/go-diagnostic-arena-link.mjs')).href,{verifyDiagnosticArenaLink}=await import(modulePath);
    const summary=verifyDiagnosticArenaLink(bundle);links.push({id:entry.name,linkHash:bundle.linkHash,modelId:summary.modelId,diagnostic:summary.diagnostic,measuredGames:summary.measuredGames,missingGames:summary.missingGames,
     wins:summary.wins,naturalAreaEnds:summary.naturalAreaEnds,candidateConditionsIdentical:summary.candidateConditionsIdentical,statisticalCorrelation:null,formalRankingReady:false,interpretation:summary.interpretation});
   }catch{quarantined.push(entry.name);}
  }
  return {pairs,quarantined,links};
 }
 async game(id:string,n:number){if(![1,2].includes(n))throw fail();const {pair,games}=await this.pair(id),r=games[n-1],aligned=r.manifest.version==='zx-go-gobench-api-v1',state=aligned?new GoBenchState(r.manifest.position):new GoState(r.manifest.position);
  const frames=[{ply:0,actor:'初始',move:null,board:state.snapshot().board,stateHash:state.hash()}];
  for(const e of r.events)if(e.afterHash){state.play(e.move);frames.push({ply:e.ply,actor:e.color==='B'?'黑':'白',move:e.move,board:state.snapshot().board,stateHash:state.hash()});}
  return {id,game:n,verified:true,pairHash:pair.reportHash,reportHash:r.reportHash,protocol:aligned?'gobench-aligned':'zx-original',promptVersion:aligned?'gobench':r.manifest.promptVersion??'v1',formalRankingReady:false,
   status:r.status,reason:r.reason,winner:r.winner,score:r.score,players:{B:r.manifest.players.B.modelId,W:r.manifest.players.W.modelId},frames,
   outputs:r.events.filter((e:any)=>e.output).map((e:any)=>({ply:e.ply,attempt:e.attempt??1,accepted:e.accepted??!!e.afterHash,color:e.color,move:e.move,output:normalizeGoCandidateOutput(e.output)})),
   terminalError:r.events.at(-1)?.errorCode??null,elapsedMs:r.elapsedMs};
 }
 async export(id:string){const {pair,games,gtpEvidence}=await this.pair(id);return {schemaVersion:1,track:'go_arena_experimental',formalRankingReady:false,modelCredentialsIncluded:false,pair,games,...(gtpEvidence?{gtpEvidence}:{})};}
}
