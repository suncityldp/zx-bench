import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DIMENSION_WEIGHTS } from '@zxbench/core';
import {
  OFFICE_COMPOSITE_RELEASE,
  OFFICE_COMPOSITE_RELEASES,
  OFFICE_COMPOSITE_SUITE,
  combineAgentExecution,
  isCompatibleOfficeReleaseHash,
  officeAnchorBatch,
  officeComposite,
  officeProfile,
} from './officeComposite.js';
import { officeFileResults } from './office/file-results.js';

const releasePath = fileURLToPath(new URL('../../../data/office/file-release-2.1.3.json', import.meta.url));
const sha256Hex = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

describe('officeComposite formal-2.1.3 adapter', () => {
  it('targets formal-2.1.3 and accepts release hashes while rejecting retired releases', () => {
    expect(OFFICE_COMPOSITE_SUITE).toBe('formal-2.1.3');
    expect(isCompatibleOfficeReleaseHash('1b8d0ae5f60997a6c823ac1b41670d7133a6fc832334bbe428bcedec24196b2f')).toBe(false);
    expect(isCompatibleOfficeReleaseHash('470f9bd40b7670b38535261e4df9746ec6ba7d1075d49754e2d878179ad9589f')).toBe(false);
    const rawBytes = readFileSync(releasePath);
    const rawHash = sha256Hex(rawBytes);
    const lfHash = sha256Hex(rawBytes.toString('utf8').replace(/\r\n/g, '\n'));

    expect(OFFICE_COMPOSITE_RELEASES.size).toBeGreaterThanOrEqual(1);
    expect(isCompatibleOfficeReleaseHash(OFFICE_COMPOSITE_RELEASE)).toBe(true);
    expect(isCompatibleOfficeReleaseHash(rawHash)).toBe(true);
    expect(isCompatibleOfficeReleaseHash(lfHash)).toBe(true);

    // Reject retired formal-1.2, formal-1.1.1 hashes and empty values.
    expect(isCompatibleOfficeReleaseHash('0c53db5c5ff931e6e50e4a02692b1b98cd3e59a140815c53d2ad8ba8cfe71f16')).toBe(false);
    expect(isCompatibleOfficeReleaseHash('1eccd103d532607697c5c13a257b07fbf2fe20cc2999e7a370e2ed447d159a94')).toBe(false);
    expect(isCompatibleOfficeReleaseHash(null)).toBe(false);
    expect(isCompatibleOfficeReleaseHash(undefined)).toBe(false);
    expect(isCompatibleOfficeReleaseHash('')).toBe(false);
  });

  it('normalizes trailing endpoint slashes in officeProfile', () => {
    expect(officeProfile('Model-A', 'http://127.0.0.1:8280/v1///')).toBe(
      officeProfile('Model-A', 'http://127.0.0.1:8280/v1'),
    );
  });

  it('computes agentExecution and 92/8 weighted composite scores and rejects invalid inputs', () => {
    const scores = Object.fromEntries(
      Object.keys(DIMENSION_WEIGHTS).map((key, idx) => [key, 60 + idx * 2]),
    );
    const wWorkflow = DIMENSION_WEIGHTS.agent_workflow;
    const wLoop = DIMENSION_WEIGHTS.agent_loop;
    const expectedAgentExecution = (wWorkflow * scores.agent_workflow + wLoop * scores.agent_loop) / (wWorkflow + wLoop);
    expect(combineAgentExecution(scores.agent_workflow, scores.agent_loop)).toBeCloseTo(expectedAgentExecution, 10);

    const legacy = Object.entries(DIMENSION_WEIGHTS).reduce((total, [key, weight]) => total + weight * scores[key], 0);
    const expectedAvg = Math.round((legacy * 0.92 + 75 * 0.08) * 100) / 100;
    const result = officeComposite(scores, 75);
    expect(result).toEqual({
      averageScore: expectedAvg,
      agentExecution: expectedAgentExecution,
    });

    const missing = { ...scores };
    delete missing[Object.keys(DIMENSION_WEIGHTS)[0]];
    expect(officeComposite(missing, 75)).toBeNull();
    expect(officeComposite(scores, -1)).toBeNull();
    expect(officeComposite(scores, 101)).toBeNull();
    expect(officeComposite(scores, Number.NaN)).toBeNull();
  });

  it('loads the installed 60-case formal-2.1.3 suite when OFFICE_STORAGE.json is present', async () => {
    if (!existsSync('OFFICE_STORAGE.json')) return;
    const res = await officeFileResults(async () => {
      throw new Error('Unexpected manual office review in formal file suite');
    }, OFFICE_COMPOSITE_SUITE, true);

    expect(res).not.toBeNull();
    expect(res!.suite).toBe('formal-2.1.3');
    expect(res!.cases).toHaveLength(60);
    expect(isCompatibleOfficeReleaseHash(res!.releaseHash)).toBe(true);
  });
});


describe('office anchor batches', () => {
  const ids = ['1','2','3','4','5','6'];
  const rows = (batchId:string) => ids.map(caseId=>({caseId,batchId,cohort:'formal',imageId:'v2',profile:'A',score:{totalScore:100}}));
  it('does not assemble six scores across two batches, images or profiles', () => {
    const a=rows('a'), b=rows('b');
    expect(officeAnchorBatch([...a.slice(0,3),...b.slice(3)],ids,'A')).toBeUndefined();
    expect(officeAnchorBatch([...a,...b],ids,'A')).toBeUndefined();
    a[2].imageId='old';
    expect(officeAnchorBatch(a,ids,'A')).toBeUndefined();
    expect(officeAnchorBatch(rows(''),ids,'A')).toBeUndefined();
    expect(officeAnchorBatch(b,ids,'B')).toBeUndefined();
  });
  it('uses the first valid attempt and only one complete batch', () => {
    const a=rows('a'), b=rows('b');
    const first={...a[0],score:{totalScore:0}};
    expect(officeAnchorBatch([first,...a,b[0]],ids,'A')?.scores.get('1')).toBe(0);
    expect(officeAnchorBatch([{...first,score:null},...a],ids,'A')?.scores.get('1')).toBeNull();
    expect(officeAnchorBatch([{...first,measurementIssue:'invalid'},...a],ids,'A')?.scores.get('1')).toBe(100);
  });
});
