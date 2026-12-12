import {existsSync,readFileSync} from 'node:fs';
import type { PrismaClient } from '@prisma/client';
import { releasedBenchmark } from './releasedBenchmark.js';
import { selectLatestScenarioResults } from './resultSelection.js';
import type {FastifyInstance} from 'fastify';
import type {Scenario,DifficultyProfileCatalog} from '@zxbench/types';
import {validateDifficultyProfiles} from '@zxbench/core';
export function loadDifficultyProfiles(){
  const bytes=readFileSync(new URL('../../../data/scenarios/benchmark.json',import.meta.url),'utf8');
  const data=JSON.parse(readFileSync(new URL('../../../data/calibration/difficulty-profiles-v1-20261020.json',import.meta.url),'utf8')) as DifficultyProfileCatalog;
  return validateDifficultyProfiles(data,JSON.parse(bytes) as Scenario[],bytes);
}
// The public distribution has no external review archive. Keep observed scores
// separate from qualified difficulty and never transfer a score across a changed task.
export async function currentDifficulty(prisma: PrismaClient, bank: Map<string, Scenario>) {
  const samples = new Map<string, { count: number; full: number; sum: number }>();
  const ids = await prisma.evalRun.findMany({
    where: { status: 'completed', manifest: { not: null } }, select: { id: true },
  });
  for (let i = 0; i < ids.length; i += 8) {
    const runs = await prisma.evalRun.findMany({
      where: { id: { in: ids.slice(i, i + 8).map(row => row.id) }, status: 'completed' },
      select: { manifest: true, results: { select: {
        id: true, scenarioId: true, startedAt: true, finishedAt: true, environmentError: true, totalScore: true,
      } } },
    });
    for (const run of runs) {
      if (!run.manifest) continue;
      const pack = JSON.parse(run.manifest)?.benchmarkPack;
      if (!pack) continue;
      const matching = new Set<string>();
      for (const row of pack.scenarios) {
        if (row.scenarioHash && bank.get(row.id)?.scenarioHash === row.scenarioHash) matching.add(row.id);
      }
      for (const row of selectLatestScenarioResults(run.results)) {
        if (!matching.has(row.scenarioId) || row.environmentError) continue;
        const score = row.totalScore;
        if (!Number.isFinite(score) || score < 0 || score > 100) continue;
        const stats = samples.get(row.scenarioId) ?? { count: 0, full: 0, sum: 0 };
        stats.count++;
        stats.sum += score;
        if (Math.abs(score - 100) < 1e-6) stats.full++;
        samples.set(row.scenarioId, stats);
      }
    }
  }
  const items = [...bank.values()].map(s => {
    const stats = samples.get(s.id);
    return { id: s.id, sourceId: s.benchmarkSource?.id ?? s.id, scenarioHash: s.scenarioHash,
      dimension: s.dimension, difficulty: s.difficulty, count: stats?.count ?? 0,
      full: stats?.full ?? 0, mean: stats ? stats.sum / stats.count : null };
  });
  return { kind: 'current-bank' as const, items, sourceCount: new Set(items.map(s => s.sourceId)).size };
}
export async function registerDifficultyRoutes(app:FastifyInstance, prisma: PrismaClient){
  app.get('/api/difficulty-profiles',async(_request,reply)=>{
    if (!existsSync(new URL('../../../data/calibration/difficulty-profiles-v1-20261020.json',import.meta.url))) {
      return { success: true, data: await currentDifficulty(prisma, releasedBenchmark().byId) };
    }
    try{return {success:true,data:loadDifficultyProfiles()};}
    catch{return reply.status(409).send({success:false,error:'难度档案与当前题包不一致，请重新构建并核验档案。'});}
  });
}
