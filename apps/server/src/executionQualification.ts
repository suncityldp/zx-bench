import fs from 'node:fs';
import type {Scenario} from '@zxbench/types';
import {assertExecutionQualification,hashScenarioShort,snapshotHash} from '@zxbench/core';
// The same ID can name different images and fixtures in the two catalogues.
const quotaReceipts: Record<string,unknown> = JSON.parse(fs.readFileSync(
  new URL('../../../data/execution/qualified-quota-v10.json',import.meta.url),'utf8'));
// No new observations are claimed for these scenarios. Keep the released
// evidence bound to the original build until the Docker rerun passes.
const pendingNative=new Set([
  '5560f998149b076c', // CLI-CN-019-DOCKER
  '79486618f0c02b02', // CLI-CN-029-DOCKER
  '4e135251327868ec', // NEXT-O803-CLI-CN-007
  '5ab1206bd9e23bb6', // TC-CN-026-DOCKER
]);
/** Verify each receipt against the build used to produce its observations. */
export function verifyReleasedExecutionQualifications(scenarios:Scenario[]) {
  const artifactHashes = new Map<string, string>();
  const frozenBase = new URL('../../../data/execution/qualified-release-cli/', import.meta.url);
  const distBase = new URL('../../../packages/core/dist/', import.meta.url);
  const files = ['evaluators/cliCommand.js','evaluators/fileComparison.js','evaluators/requiredExecution.js','execution/sessionRunner.js','execution/execTrace.py'];
  for(const s of scenarios){
    if(!['cli_command_v7','cli_command_v8','cli_command_v10'].includes(s.graderVersion)) continue;
    if(!/^[A-Za-z0-9_-]+$/.test(s.id))throw Error('EXECUTION_QUALIFICATION_ID');
    const v10=s.graderVersion==='cli_command_v10';
    const liveReceipt=v10?quotaReceipts[s.scenarioHash]:undefined;
    const private040=process.env.ZXBENCH_EDITION==='040'
      && (s.requirements as {executionImageId?:string}).executionImageId ===
        'sha256:8eddba8eab4b4516bee3fbe6294aa2f7d5885bfcccf1570fd24a000803eb4239';
    const archived=v10&&!liveReceipt&&(private040||pendingNative.has(s.scenarioHash));
    const key=archived?'cli_command_v10:archive':s.graderVersion;
    let artifactHash = artifactHashes.get(key);
    if(!artifactHash){
      const selected = s.graderVersion==='cli_command_v7' ? files.slice(0,2) : s.graderVersion==='cli_command_v10'
        ? [...files,'execution/execTraceFs.py','execution/filesystemAudit.js','execution/shellLoop.js'] : files;
      const base = s.graderVersion==='cli_command_v10' ? distBase : fs.existsSync(new URL(selected[0], frozenBase)) ? frozenBase : distBase;
      const live = selected.map(f=>fs.readFileSync(new URL(f, base),'utf8'));
      if (archived) {
        // Check both builds without transferring an observation to a different build.
        const liveHash = snapshotHash(live);
        if (liveHash !== '1309f5e6a439461c8198e5a5fac368c1cab6ad6937988e72950a2725b05b11b1')
          throw Error('EXECUTION_QUALIFICATION_STALE: CLI v10 live runtime');
        const archive = new URL('../../../data/execution/', import.meta.url);
        const originals: Record<string,string> = {
          'execution/sessionRunner.js': 'offline-scoring/execution/sessionRunner.js',
          'execution/filesystemAudit.js': 'qualified-release-cli-v10/filesystemAudit.js',
          'execution/shellLoop.js': 'qualified-release-cli-v10/shellLoop.js',
        };
        artifactHash = snapshotHash(selected.map((f,i) => originals[f]
          ? fs.readFileSync(new URL(originals[f],archive),'utf8') : live[i]));
      } else artifactHash = snapshotHash(live);
      artifactHashes.set(key, artifactHash);
    }
    if(v10&&!archived){
      assertExecutionQualification(s,liveReceipt,artifactHash);
      continue;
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
