import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { EvalRunConfig,Scenario } from '@zxbench/types';
import { snapshotHash,materialInput } from '@zxbench/core';
const {DatabaseSync}=createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
export class GenerationLedger {
  private db:InstanceType<typeof DatabaseSync>;
  constructor(filename:string){if(filename!==':memory:')mkdirSync(path.dirname(filename),{recursive:true});this.db=new DatabaseSync(filename);this.db.exec('PRAGMA busy_timeout=5000;CREATE TABLE IF NOT EXISTS generation_intents (intent TEXT PRIMARY KEY,generation_id TEXT NOT NULL,created_at TEXT NOT NULL)');}
  claim(intent:string):string{
    const id=randomUUID();
    const r=this.db.prepare('INSERT OR IGNORE INTO generation_intents VALUES(?,?,?)').run(intent,id,new Date().toISOString());
    if(!Number(r.changes))throw Error('GENERATION_ALREADY_RESERVED: recover the existing evidence; do not automatically dispatch again');
    return id;
  }
  close(){this.db.close();}
}
let shared:GenerationLedger|undefined;
export function claimPlannedGeneration(config:EvalRunConfig,runId:string,scenario:Scenario,modelId:string,attemptIndex:number,store?:GenerationLedger):string|undefined{
  const plan=config.candidatePlan;if(!plan)return undefined;
  if(snapshotHash(plan.entries)!==plan.hash||new Set(plan.entries.map(e=>e.scenarioId)).size!==plan.entries.length)throw Error('INVALID_CANDIDATE_PLAN');
  const row=plan.entries.find(e=>e.scenarioId===scenario.id),inputHash=snapshotHash(materialInput(scenario));
  if(!row||row.action!=='generate'||row.candidateCalls<=attemptIndex||row.inputHash!==inputHash||row.queueKey!==snapshotHash({modelId,scenarioId:scenario.id,inputHash}))throw Error('UNPLANNED_CANDIDATE_GENERATION');
  const ledger=store??(shared??=new GenerationLedger(fileURLToPath(new URL('../../../apps/data/generation-ledger-next.db',import.meta.url))));
  // A restarted worker or a second run using the same frozen migration plan cannot duplicate it.
  return ledger.claim(snapshotHash({planHash:plan.hash,queueKey:row.queueKey,attemptIndex}));
}
