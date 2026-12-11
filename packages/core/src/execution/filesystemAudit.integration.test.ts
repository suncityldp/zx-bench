import {describe, expect, it} from 'vitest';
import {DockerSession} from './sessionRunner.js';
import {execFilesystemAuditedScript, filesystemPolicySatisfied} from './filesystemAudit.js';
import {cliCommandEvaluator} from '../evaluators/cliCommand.js';
import type {Scenario} from '@zxbench/types';

describe.skipIf(process.env.ZXBENCH_CONTAINER_TESTS !== '1')('parent-owned filesystem evidence', () => {
  it('records actual reads, stderr evidence, temporary writes, restored permissions and rename destinations', async () => {
    const session = await DockerSession.create({image: 'python:3.12-alpine', files: [{path: 'input.txt', content: 'evidence\n'}], timeoutMs: 120_000});
    try {
      const policy = {requiredReads: ['input.txt'], forbiddenMutations: ['input.txt']};
      const read = await execFilesystemAuditedScript(session, 'cat input.txt >&2');
      expect(read.stderr).toBe('evidence\n');
      expect(filesystemPolicySatisfied(read.filesystemEvents, policy), JSON.stringify(read.filesystemEvents)).toBe(true);
      const guessed = await execFilesystemAuditedScript(session, 'echo evidence');
      expect(filesystemPolicySatisfied(guessed.filesystemEvents, policy)).toBe(false);
      const restored = await execFilesystemAuditedScript(session, "python3 -c \"from pathlib import Path;p=Path('input.txt');s=p.read_bytes();p.write_text('changed');p.write_bytes(s)\"");
      expect(filesystemPolicySatisfied(restored.filesystemEvents, policy)).toBe(false);
      const chmod = await execFilesystemAuditedScript(session, 'chmod 600 input.txt; chmod 644 input.txt');
      expect(filesystemPolicySatisfied(chmod.filesystemEvents, {forbiddenMutations: ['input.txt']})).toBe(false);
      const renamed = await execFilesystemAuditedScript(session, 'cp input.txt replacement; mv replacement input.txt');
      expect(filesystemPolicySatisfied(renamed.filesystemEvents, {forbiddenMutations: ['input.txt']})).toBe(false);
      const timestamp = await execFilesystemAuditedScript(session, "python3 -c \"import os;s=os.stat('input.txt');os.utime('input.txt',ns=(s.st_atime_ns,s.st_mtime_ns))\"");
      expect(filesystemPolicySatisfied(timestamp.filesystemEvents, {forbiddenMutations: ['input.txt']})).toBe(false);
    } finally {await session.close();}
  }, 150_000);
  it('checks required empty stderr and the complete final path inventory in the actual CLI grader', async () => {
    const scenario = {id:'CLI-INVENTORY-CONTROL', grader:'cli_command', graderVersion:'cli_command_v10', requirements:{scriptCarrierPolicy:'complete-script-v2', executionCases:[{
      files:[{path:'input.txt',content:'payload'}], expectedFiles:{'output.txt':'payload'}, absentFiles:['input.txt'],
      expectedStdout:'', expectedStderr:'', exactPathInventory:true,
    }]}} as unknown as Scenario;
    const metadata={truncated:false,incomplete:false,finishReason:'stop' as const};
    expect((await cliCommandEvaluator.evaluate(scenario,'mv input.txt output.txt',metadata)).totalScore).toBe(100);
    expect((await cliCommandEvaluator.evaluate(scenario,'mv input.txt output.txt; echo diagnostic >&2',metadata)).totalScore).toBeLessThan(100);
    expect((await cliCommandEvaluator.evaluate(scenario,'mv input.txt output.txt; touch unexpected',metadata)).totalScore).toBeLessThan(100);
  }, 120_000);
});
