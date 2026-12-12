import { expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { Scenario } from '@zxbench/types';
import { currentDifficulty } from './difficultyProfiles.js';
import { isPairedCalibrationStore } from './calibration/store.js';

it('accepts only the existing calibration database paired with the configured external evaluation DB', () => {
  const dir = mkdtempSync(join(tmpdir(), 'zx-pair-'));
  try {
    const file = join(dir, 'calibration.db');
    const primary = join(dir, 'zxbench.db');
    writeFileSync(primary, '');
    expect(isPairedCalibrationStore(file, 'file:' + primary)).toBe(false);
    writeFileSync(file, '');
    expect(isPairedCalibrationStore(file, 'file:' + primary)).toBe(true);
    expect(isPairedCalibrationStore(primary, 'file:' + primary)).toBe(false);
    const other = join(mkdtempSync(join(dir, 'other-')), 'calibration.db');
    writeFileSync(other, '');
    expect(isPairedCalibrationStore(other, 'file:' + primary)).toBe(false);
  } finally {
    rmSync(dir, {recursive:true,force:true});
  }
});

it('observes the final same-hash answer including zero, without counting stale or environment-failed answers', async () => {
  const tasks = ['a','b','c'].map(id => ({ id, scenarioHash:'current' } as Scenario));
  const answer = { scenarioId:'a', finishedAt:'2026-01-01', totalScore:100 };
  const findMany = vi.fn().mockResolvedValueOnce([{id:'run'}]).mockResolvedValueOnce([{
    manifest:JSON.stringify({benchmarkPack:{scenarios:[tasks[0],{id:'b',scenarioHash:'old'},tasks[2]]}}),
    results:[answer,{...answer,finishedAt:'2026-01-02',totalScore:0},{...answer,scenarioId:'b'},
      {...answer,scenarioId:'c'},{...answer,scenarioId:'c',finishedAt:'2026-01-02',environmentError:true}],
  }]);
  const data = await currentDifficulty({evalRun:{findMany}} as unknown as Parameters<typeof currentDifficulty>[0],
    new Map(tasks.map(task => [task.id,task])));
  expect(data.items.map(row => [row.count,row.mean])).toEqual([[1,0],[0,null],[0,null]]);
});
