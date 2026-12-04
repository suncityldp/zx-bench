import {readFileSync} from 'node:fs';
import type {FastifyInstance} from 'fastify';
import type {Scenario,DifficultyProfileCatalog} from '@zxbench/types';
import {validateDifficultyProfiles} from '@zxbench/core';
export function loadDifficultyProfiles(){
  const bytes=readFileSync(new URL('../../../data/scenarios/benchmark.json',import.meta.url),'utf8');
  const data=JSON.parse(readFileSync(new URL('../../../data/calibration/difficulty-profiles-v1-20261020.json',import.meta.url),'utf8')) as DifficultyProfileCatalog;
  return validateDifficultyProfiles(data,JSON.parse(bytes) as Scenario[],bytes);
}
export async function registerDifficultyRoutes(app:FastifyInstance){
  app.get('/api/difficulty-profiles',async(_request,reply)=>{
    try{return {success:true,data:loadDifficultyProfiles()};}
    catch{return reply.status(409).send({success:false,error:'难度档案与当前题包不一致，请重新构建并核验档案。'});}
  });
}
