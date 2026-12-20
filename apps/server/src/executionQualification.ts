import fs from 'node:fs';
import type {Scenario} from '@zxbench/types';
import {assertExecutionQualification,hashScenarioShort,snapshotHash} from '@zxbench/core';
/** Verify qualified CLI v7/v8/v10 execution receipts against the frozen qualified-release-cli runtime bundle when present. */
export function verifyReleasedExecutionQualifications(scenarios:Scenario[]) {
  const artifactHashes = new Map<string, string>();
  const frozenBase = new URL('../../../data/execution/qualified-release-cli/', import.meta.url);
  const distBase = new URL('../../../packages/core/dist/', import.meta.url);
  const files = ['evaluators/cliCommand.js','evaluators/fileComparison.js','evaluators/requiredExecution.js','execution/sessionRunner.js','execution/execTrace.py'];
  for(const s of scenarios){
    if(!['cli_command_v7','cli_command_v8','cli_command_v10'].includes(s.graderVersion)) continue;
    if(!/^[A-Za-z0-9_-]+$/.test(s.id))throw Error('EXECUTION_QUALIFICATION_ID');
    let artifactHash = artifactHashes.get(s.graderVersion);
    if(!artifactHash){
      const selected = s.graderVersion==='cli_command_v7' ? files.slice(0,2) : s.graderVersion==='cli_command_v10'
        ? [...files,'execution/execTraceFs.py','execution/filesystemAudit.js','execution/shellLoop.js'] : files;
      const base = s.graderVersion==='cli_command_v10' ? distBase : fs.existsSync(new URL(selected[0], frozenBase)) ? frozenBase : distBase;
      artifactHash = snapshotHash(selected.map(f=>fs.readFileSync(new URL(f, base),'utf8')));
      artifactHashes.set(s.graderVersion, artifactHash);
    }
    const current=new URL(`../../../data/release040/qualification/${s.id}.json`,import.meta.url);
    const folder=s.graderVersion==='cli_command_v10'?'qualification-v10':'qualification';
    if (process.env.ZXBENCH_EDITION==='040' && fs.existsSync(current)) {
      const updated=JSON.parse(fs.readFileSync(current,'utf8'));
      if(updated.scenarioHash===s.scenarioHash) {
        assertExecutionQualification(s,updated,artifactHash);
        continue;
      }
    }
    const receipt=JSON.parse(fs.readFileSync(new URL(`../../../data/execution/${folder}/${s.id}.json`,import.meta.url),'utf8'));
    let candidate = s;
    const origDifficulty = s.benchmarkSource?.difficulty;
    if (receipt.scenarioHash !== s.scenarioHash && origDifficulty && origDifficulty !== s.difficulty) {
      const restored = { ...s, difficulty: origDifficulty };
      const restoredHash = hashScenarioShort(restored);
      if (restoredHash === receipt.scenarioHash) {
        candidate = { ...restored, scenarioHash: restoredHash };
      }
    }
    assertExecutionQualification(candidate,receipt,artifactHash);
  }
}
