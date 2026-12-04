import fs from 'node:fs';
import type {Scenario} from '@zxbench/types';
import {assertExecutionQualification,snapshotHash} from '@zxbench/core';
/** Verify qualified CLI v7/v8 execution receipts against the frozen qualified-release-cli runtime bundle when present. */
export function verifyReleasedExecutionQualifications(scenarios:Scenario[]) {
  const artifactHashes = new Map<string, string>();
  const frozenBase = new URL('../../../packages/core/dist/qualified-release-cli/', import.meta.url);
  const distBase = new URL('../../../packages/core/dist/', import.meta.url);
  const files = ['evaluators/cliCommand.js','evaluators/fileComparison.js','evaluators/requiredExecution.js','execution/sessionRunner.js','execution/execTrace.py'];
  for(const s of scenarios){
    if(!['cli_command_v7','cli_command_v8'].includes(s.graderVersion)) continue;
    if(!/^[A-Za-z0-9_-]+$/.test(s.id))throw Error('EXECUTION_QUALIFICATION_ID');
    let artifactHash = artifactHashes.get(s.graderVersion);
    if(!artifactHash){
      const selected = s.graderVersion==='cli_command_v7' ? files.slice(0,2) : files;
      const base = fs.existsSync(new URL(selected[0], frozenBase)) ? frozenBase : distBase;
      artifactHash = snapshotHash(selected.map(f=>fs.readFileSync(new URL(f, base),'utf8')));
      artifactHashes.set(s.graderVersion, artifactHash);
    }
    const receipt=JSON.parse(fs.readFileSync(new URL(`../../../data/execution/qualification/${s.id}.json`,import.meta.url),'utf8'));
    assertExecutionQualification(s,receipt,artifactHash);
  }
}
