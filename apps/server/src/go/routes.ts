import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type { GoAppRunRequest,ModelConfig } from '@zxbench/types';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { GoAppStore,goLocalModelAvailable } from './store.js';
import { decryptApiKey } from '../modelSecrets.js';
import {GoArenaArchive} from './arenaArchive.js';
import {GoArchiveReader,type GoArchiveKind} from './archiveReader.js';
import {GoAcceptanceStatus} from './acceptanceStatus.js';
import {GoAcceptanceReports} from './acceptanceReports.js';
import {GoCapabilityProfile} from './capabilityProfile.js';
export async function resolveGoModel(prisma:PrismaClient,id:string):Promise<ModelConfig|null>{
  const row=await prisma.modelConfig.findUnique({where:{id}});
  return row?{...row,apiKey:row.apiKey?decryptApiKey(row.apiKey):undefined,defaultParams:JSON.parse(row.defaultParams)} as ModelConfig:null;
}
export async function registerGoRoutes(app:FastifyInstance,prisma:PrismaClient,options:{root?:string;store?:GoAppStore;arena?:GoArenaArchive}={}){
  const root=options.root??path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../../..'),
    resolveModel=async(id:string)=>resolveGoModel(prisma,id),
    store=options.store??new GoAppStore(root,resolveModel),arenaProgress=options.arena??new GoArenaArchive(root),archives=new GoArchiveReader(root),
    // Keep the active pilot's progress/export independent of large historical verification queues.
    improvementArchives=new GoArchiveReader(root),qwenArchives=new GoArchiveReader(root),mediumArchives=new GoArchiveReader(root),tacticalArchives=new GoArchiveReader(root);
  const reader=(kind:GoArchiveKind)=>({list:()=>archives.read(kind,'list'),report:(id:string)=>archives.read(kind,'report',id)}),
    challenges=reader('challenges'),episodes=reader('episodes'),calibrations=reader('calibrations'),strength=reader('strength'),renewal=reader('renewal'),
    arena=options.arena??{list:()=>archives.read('arena','list'),game:(id:string,game:number)=>archives.read('arena','game',id,game),export:(id:string)=>archives.read('arena','export',id)};
  app.addHook('onClose',async()=>{await Promise.all([archives.close(),improvementArchives.close(),qwenArchives.close(),mediumArchives.close(),tacticalArchives.close()]);});
  const handle=async(reply:any,work:()=>Promise<unknown>)=>{try{return {success:true,data:await work()};}catch(error){
    const code=(error as {code?:string}).code?.match(/^GO_[A-Z0-9_]+$/)?.[0]??'GO_REQUEST_FAILED';return reply.code(code==='GO_RUN_ALREADY_ACTIVE'?409:400).send({success:false,error:code});}};
  app.get('/api/go/catalog',async(_req,reply)=>handle(reply,async()=>{
    const data=await store.catalog(),rows=await prisma.modelConfig.findMany({select:{id:true,name:true,displayName:true,baseUrl:true,modelType:true}});
    return {...data.catalog,models:rows.map(row=>({id:row.id,name:row.name,displayName:row.displayName??row.name,modelType:row.modelType,automaticAvailable:goLocalModelAvailable(row),
      reason:goLocalModelAvailable(row)?null:'此实验入口只自动调用本地服务；云端答案可离线导入'}))};
  }));
  app.get('/api/go/iter17',async(_req,reply)=>{
    const file=path.join(root,'data/pilots/dsr-go-v1/iter17-v1/report.json');
    try{
      const data = JSON.parse(await readFile(file,'utf8'));
      const profiles = await readFile(path.join(path.dirname(file),'historical-profiles.json'),'utf8').then(JSON.parse).catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      const six = await readFile(path.join(path.dirname(file),'six-historical.json'),'utf8').then(JSON.parse).catch(error=>{
        if(error.code==='ENOENT')return [];
        throw error;
      });
      const freeboard=JSON.parse(await readFile(path.join(path.dirname(file),'freeboard-report.json'),'utf8').catch(error=>{
        if(error.code==='ENOENT')return '{"studies":[]}';
        throw error;
      })).studies;
      return {success:true,data,profiles,six,freeboard};
    }catch(error){
      if((error as NodeJS.ErrnoException).code==='ENOENT')return reply.code(404).send({success:false,error:'GO_ITER17_NOT_PUBLISHED'});
      throw error;
    }
  });
  app.get('/api/go/runs',async(_req,reply)=>handle(reply,()=>store.list()));
  app.get('/api/go/arena',async(_req,reply)=>handle(reply,()=>arena.list()));
  app.get('/api/go/arena/jobs',async(_req,reply)=>handle(reply,()=>arenaProgress.jobs()));
  app.get('/api/go/challenges',async(_req,reply)=>handle(reply,()=>challenges.list()));
  app.get('/api/go/episodes',async(_req,reply)=>handle(reply,()=>episodes.list()));
  app.get<{Params:{id:string}}>('/api/go/episodes/:id',async(req,reply)=>handle(reply,()=>episodes.report(req.params.id)));
  app.get('/api/go/calibrations',async(_req,reply)=>handle(reply,()=>calibrations.list()));
  app.get('/api/go/strength',async(_req,reply)=>handle(reply,()=>strength.list()));
  app.get('/api/go/renewal',async(_req,reply)=>handle(reply,()=>renewal.list()));
  app.get('/api/go/acceptance',async(_req,reply)=>handle(reply,()=>new GoAcceptanceStatus(root).snapshot()));
  app.get('/api/go/capabilities',async(_req,reply)=>handle(reply,()=>new GoCapabilityProfile(root).snapshot()));
  app.get('/api/go/improvements',async(_req,reply)=>handle(reply,()=>improvementArchives.read('improvements','list')));
  app.get('/api/go/qwen',async(_req,reply)=>handle(reply,()=>qwenArchives.read('qwen','list')));
  app.get('/api/go/qwen/export',async(_req,reply)=>handle(reply,async()=>{const report=await qwenArchives.read('qwen','list');reply.header('Content-Disposition','attachment; filename="go-qwen-comparison-summary.json"');return report;}));
  app.get('/api/go/medium',async(_req,reply)=>handle(reply,()=>mediumArchives.read('medium','list')));
  app.get('/api/go/tactical',async(_req,reply)=>handle(reply,()=>tacticalArchives.read('tactical','list')));
  app.get('/api/go/tactical/export',async(_req,reply)=>handle(reply,async()=>{const report=await tacticalArchives.read('tactical','list');reply.header('Content-Disposition','attachment; filename="go-tactical-calibration-v10.json"');return report;}));
  app.get('/api/go/medium/export',async(_req,reply)=>handle(reply,async()=>{const report=await mediumArchives.read('medium','list');reply.header('Content-Disposition','attachment; filename="go-medium-discrimination-summary.json"');return report;}));
  app.get('/api/go/improvements/export',async(_req,reply)=>handle(reply,async()=>{const report=await improvementArchives.read('improvements','list');reply.header('Content-Disposition','attachment; filename="go-improvement-progress-v1.json"');return report;}));
  app.get('/api/go/capabilities/export',async(_req,reply)=>handle(reply,async()=>{const report=await new GoCapabilityProfile(root).snapshot();reply.header('Content-Disposition','attachment; filename="go-model-capabilities-v1.json"');return report;}));
  app.get('/api/go/acceptance/reports',async(_req,reply)=>handle(reply,()=>new GoAcceptanceReports(root).list()));
  app.get('/api/go/acceptance/diagnostics/cloud-answer-recovery-v1/export',async(_req,reply)=>handle(reply,async()=>{const report=await new GoAcceptanceReports(root).recovery();reply.header('Content-Disposition','attachment; filename="cloud-answer-recovery-v1-summary.json"');return report;}));
  app.get<{Params:{id:string}}>('/api/go/acceptance/reports/:id/export',async(req,reply)=>handle(reply,async()=>{const report=await new GoAcceptanceReports(root).report(req.params.id);reply.header('Content-Disposition',`attachment; filename="${report.id}-summary.json"`);return report;}));
  app.get<{Params:{id:string}}>('/api/go/renewal/:id',async(req,reply)=>handle(reply,()=>renewal.report(req.params.id)));
  app.get<{Params:{id:string}}>('/api/go/strength/:id',async(req,reply)=>handle(reply,()=>strength.report(req.params.id)));
  app.get<{Params:{id:string}}>('/api/go/calibrations/:id',async(req,reply)=>handle(reply,()=>calibrations.report(req.params.id)));
  app.get<{Params:{id:string}}>('/api/go/challenges/:id',async(req,reply)=>handle(reply,()=>challenges.report(req.params.id)));
  app.get<{Params:{id:string;game:string}}>('/api/go/arena/:id/games/:game',async(req,reply)=>handle(reply,()=>arena.game(req.params.id,Number(req.params.game))));
  app.get<{Params:{id:string}}>('/api/go/arena/:id/export',async(req,reply)=>handle(reply,async()=>{const value=await arena.export(req.params.id);reply.header('Content-Disposition',`attachment; filename="arena-${req.params.id}.json"`);return value;}));
  app.post<{Body:{ids:string[]}}>('/api/go/compare',async(req,reply)=>handle(reply,async()=>{
    const ids=req.body?.ids;if(!Array.isArray(ids)||ids.length<2||ids.length>4||new Set(ids).size!==ids.length)throw Object.assign(Error('GO_COMPARE_SELECTION'),{code:'GO_COMPARE_SELECTION'});
    const runs=await Promise.all(ids.map(id=>store.get(id)));if(new Set(runs.map(r=>r.catalogHash)).size!==1)throw Object.assign(Error('GO_CATALOG_CHANGED'),{code:'GO_CATALOG_CHANGED'});
    const common=runs[0].taskIds.filter(id=>runs.every(r=>r.results.some(v=>v.id===id&&v.status==='measured'))),
      rows=common.map(id=>({id,scores:runs.map(r=>r.results.find(v=>v.id===id)!.score)})),fullPackComparable=runs.every(r=>r.taskIds.length===runs[0].taskIds.length&&r.taskIds.every(id=>runs[0].taskIds.includes(id)))&&common.length===runs[0].taskIds.length;
    // Validate original reports before exposing a comparison; never compare edited run summaries.
    for(const r of runs)for(const id of common)await store.evidence(r.id,id);
    return {commonMeasured:common.length,fullPackComparable,formalRankingReady:false,rows,runs:runs.map(r=>({id:r.id,name:r.modelName??r.mode,planned:r.taskIds.length,measured:r.summary.measured}))};
  }));
  app.get<{Params:{taskId:string}}>('/api/go/tasks/:taskId/prompt',async(req,reply)=>handle(reply,()=>store.prompt(req.params.taskId)));
  app.post<{Body:GoAppRunRequest}>('/api/go/runs',async(req,reply)=>handle(reply,()=>store.create(req.body)));
  app.get<{Params:{id:string}}>('/api/go/runs/:id',async(req,reply)=>handle(reply,()=>store.get(req.params.id)));
  app.post<{Params:{id:string}}>('/api/go/runs/:id/cancel',async(req,reply)=>handle(reply,()=>store.cancel(req.params.id)));
  app.post<{Params:{id:string}}>('/api/go/runs/:id/resume',async(req,reply)=>handle(reply,()=>store.resume(req.params.id)));
  app.get<{Params:{id:string;taskId:string}}>('/api/go/runs/:id/tasks/:taskId',async(req,reply)=>handle(reply,()=>store.evidence(req.params.id,req.params.taskId)));
  app.get<{Params:{id:string;taskId:string}}>('/api/go/runs/:id/tasks/:taskId/replay',async(req,reply)=>handle(reply,()=>store.replay(req.params.id,req.params.taskId)));
  app.get<{Params:{id:string;taskId:string}}>('/api/go/runs/:id/tasks/:taskId/diagnostics',async(req,reply)=>handle(reply,()=>store.valueDiagnostics(req.params.id,req.params.taskId)));
  app.get<{Params:{id:string}}>('/api/go/runs/:id/export',async(req,reply)=>handle(reply,async()=>{reply.header('Content-Disposition',`attachment; filename="go-${req.params.id}.json"`);return store.export(req.params.id);}));
  app.addHook('onClose',()=>store.close());return store;
}
