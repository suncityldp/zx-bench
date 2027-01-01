import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { archiveToolResult, foldToolLog } from '../../../../data/execution/program-engineering/runtime-v4.mjs';
import { programLogRuntime, withProgramAgentDeadline } from './programAgentReplies.js';
import type { Scenario } from '@zxbench/types';

const root = fileURLToPath(new URL('../../../../', import.meta.url));

describe('engineering tool output', () => {
  it('retains stream boundaries, raw bytes of UTF-8 text, errors, counters and trailing fragments', () => {
    const base = join(root, 'logs', 'test-tool-log');
    mkdirSync(base, {recursive:true});
    const dir = mkdtempSync(join(base, 'case-'));
    try {
      const p = join(dir,'tool-1.result.json');
      const raw = Object.freeze({stdout:'警告 123456789\r\n'.repeat(6000)+'tail', stderr:'oops\n'.repeat(300)+'error!',
        exitCode:7, timedOut:false, outputLimitExceeded:false, durationMs:90});
      const view = archiveToolResult(p, raw);
      expect(JSON.parse(readFileSync(p, 'utf8'))).toEqual(raw);
      expect(view.stdout).toContain('[ZXBench:');
      expect(view.stdout).not.toContain('tail');
      expect(view.stderr).toContain('omitted 296 middle repeats');
      expect(view.stderr.endsWith('oops\noops\nerror!')).toBe(true);
      expect(view).toEqual({...raw, stdout:view.stdout, stderr:view.stderr});
      expect(() => archiveToolResult(p, {...raw, stdout:'changed'})).toThrow(/EEXIST/);
      expect(JSON.parse(readFileSync(p, 'utf8'))).toEqual(raw);
    } finally {
      rmSync(dir,{recursive:true});
    }
  });

  it('keeps both ends of a repeated block and every intervening different line', () => {
    const block = 'TRY x\r\nSKIP y\r\n';
    const s = foldToolLog(block.repeat(60)+'different\r\n'+block.repeat(60)+'part');
    expect(s).toEqual((block.repeat(2)+'[ZXBench: 2-line block x60, omitted 56 middle repeats]\r\n'
      +block.repeat(2)+'different\r\n') + block.repeat(2)
      +'[ZXBench: 2-line block x60, omitted 56 middle repeats]\r\n'+block.repeat(2)+'part');
  });

  it('only folds exact bodies with an explicit constant iteration stride', () => {
    const seq = Array.from({length:100},(_,i)=>'ITER '+(i+1)*100+' stable 5\n');
    seq[50]='ITER 5100 state changed!\n';
    const v = foldToolLog(seq.join(''));
    expect(v).toContain('counter +100');
    expect(v).toContain('ITER 5000 stable 5\nITER 5100 state changed!\nITER 5200 stable 5');
    expect(v.endsWith('ITER 10000 stable 5\n')).toBe(true);
    const varied = Array.from({length:100},(_,i)=>'ITER '+i+' result '+i+'\n').join('');
    const irregular = Array.from({length:100},(_,i)=>'ITER '+i*i+' ok\n').join('');
    for (const t of [varied, irregular,'x\n'.repeat(20),'abc'.repeat(500),'\n'.repeat(64000)]) {
      expect(foldToolLog(t)).toBe(t);
    }
  });

  it('pins the runtime only for newly selected engineering scenarios', () => {
    const id='NEXT-PR-AGENT-006';
    const fixture = {id, dimension:'program', grader:'qualified_native_artifact', scenarioVersion:'v',
      promptTemplate:JSON.stringify({task:{sourceId:id},delivery:{maximumRepliesPerProfile:28}})} as Scenario;
    const s = withProgramAgentDeadline(fixture);
    const runtime = programLogRuntime(s)!;
    expect(createHash('sha256').update(readFileSync(join(root,runtime.path))).digest('hex')).toBe(runtime.sha256);
    expect(programLogRuntime({...fixture,scenarioVersion:'v+program-deadline-only-v1'})).toBeUndefined();
    expect(() => programLogRuntime({...s,requirements:fixture.requirements})).toThrow('INVALID_PROGRAM_TOOL_LOG_POLICY');
    expect(() => programLogRuntime({...s,id:'NEXT-OTHER'})).toThrow('INVALID_PROGRAM_TOOL_LOG_POLICY');
  });
});
