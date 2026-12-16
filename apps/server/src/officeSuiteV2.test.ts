import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyzeDifficultyDistribution } from '@zxbench/core';
import { officeFileResults } from './office/file-results.js';
import { officeFileProgram, parsesAsPython } from '../../../scripts/office-file-program.mjs';

const python = process.env.ZXBENCH_OFFICE_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3');
const shaHex = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

describe('officeFileProgram extraction (P0.1)', () => {
  it('supports python3 fence tags and nested triple backticks inside Python string literals', () => {
    const answer = [
      '说明如下：',
      '```python3',
      'from pathlib import Path',
      'doc = """',
      '# Report',
      '```json',
      '{"ok": true}',
      '```',
      '"""',
      'Path("/output/report.md").write_text(doc, encoding="utf-8")',
      '```',
    ].join('\n');

    const extracted = officeFileProgram(answer, python);
    expect(parsesAsPython(extracted, python)).toBe(true);
    expect(extracted).toContain('```json');
    expect(extracted).toContain('Path("/output/report.md")');
    expect(extracted).not.toContain('说明如下');
  });

  it('selects the /output deliverable block when an explanation includes an illustrative snippet', () => {
    const answer = [
      '先展示数据片段格式：',
      '```py',
      'sample = {"a": 1}',
      '```',
      '正式写入脚本如下：',
      '```python',
      'import json',
      'from pathlib import Path',
      'Path("/output/result.json").write_text(json.dumps({"a": 1}), encoding="utf-8")',
      '```',
    ].join('\n');

    const extracted = officeFileProgram(answer, python);
    expect(parsesAsPython(extracted, python)).toBe(true);
    expect(extracted).toContain('/output/result.json');
    expect(extracted).not.toContain('sample = {"a": 1}');
  });
});

describe('officeFileResults batch isolation and LF/CRLF double hash (P0.2)', () => {
  it('isolates batchIds, rejects post-hoc re-run cherry-picking on formal batches, and matches LF/CRLF hashes', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'zx-office-p0-'));
    try {
      const dataDir = path.join(tmp, 'data-office');
      const storeDir = path.join(tmp, 'store');
      const runsDir = path.join(storeDir, 'runs');
      const relSubdir = path.join(storeDir, 'releases', 'office-files-1.2');
      await fs.mkdir(dataDir, { recursive: true });
      await fs.mkdir(runsDir, { recursive: true });
      await fs.mkdir(relSubdir, { recursive: true });

      const occupationsText = JSON.stringify({
        bindings: { 'OFF-TEST-001': '1001' },
        tasks: {
          '1001': {
            occupation: 'Accountants and Auditors',
            soc: '13-2011',
            task: 'Test accounting reconciliation',
            date: '2026-01',
            categories: { '5': { N: 100 } },
            moreThanWeeklyOrHigherPct: 50,
          },
        },
      });
      await fs.writeFile(path.join(relSubdir, 'occupations.json'), occupationsText, 'utf8');
      const freqSha = shaHex(occupationsText);

      const caseManifestSha = shaHex('case-manifest');
      const rubricJson = JSON.stringify({
        caseId: 'OFF-TEST-001',
        manifestSha256: caseManifestSha,
        checks: { check_a: 1 },
        blankPasses: 0,
      });
      await fs.writeFile(path.join(relSubdir, 'rubric.json'), rubricJson, 'utf8');
      const rubricSha = shaHex(rubricJson);

      const verifierImage = 'sha256:' + 'b'.repeat(64);
      const candidateImage = 'sha256:' + 'a'.repeat(64);
      const releaseCrlf = JSON.stringify({
        version: 'Synthetic 2.1',
        candidateImageId: candidateImage,
        frequencyFile: 'releases/office-files-1.2/occupations.json',
        frequencySha256: freqSha,
        calibrationSummary: { paired: 0, anchors: 0, challenge: 0 },
        calibrationRuns: {},
        separateCases: [],
        cases: [{
          id: 'OFF-TEST-001',
          title: ' synthetic test case ',
          directory: 'releases/office-files-1.2',
          manifestSha256: caseManifestSha,
          difficulty: 'medium',
          verifierImageId: verifierImage,
          split: 'development',
          rubric: { file: 'releases/office-files-1.2/rubric.json', sha256: rubricSha, possible: 1 },
        }],
      }, null, 2).replaceAll('\n', '\r\n');
      await fs.writeFile(path.join(dataDir, 'file-release-2.1.2.json'), releaseCrlf, 'utf8');
      const lfHash = shaHex(releaseCrlf.replaceAll('\r\n', '\n'));

      const makeReq = async (reqId: string, batchId: string) => {
        const reqDir = path.join(storeDir, reqId);
        await fs.mkdir(reqDir, { recursive: true });
        await fs.writeFile(path.join(reqDir, 'request.json'), JSON.stringify({
          caseId: 'OFF-TEST-001',
          name: 'Candidate.X',
          product: 'Candidate_X',
          baseUrl: 'http://127.0.0.1:8280/v1',
          imageId: candidateImage,
          manifestSha256: caseManifestSha,
          fileReleaseSha256: lfHash,
          batchId,
        }));
        await fs.writeFile(path.join(reqDir, 'execution-link.json'), JSON.stringify({ status: 0, stdout: '' }));
      };

      const makePassRun = async (runName: string, reqId: string, batchId: string) => {
        const runDir = path.join(runsDir, runName);
        const receiptDir = path.join(runDir, 'receipt');
        await fs.mkdir(receiptDir, { recursive: true });
        const reqDir = path.join(storeDir, reqId);
        await fs.writeFile(path.join(reqDir, 'execution-link.json'), JSON.stringify({ status: 0, stdout: runDir }));

        const receiptObj = {
          runIdentity: { batchId, attempt: runName, caseId: 'OFF-TEST-001', product: 'Candidate_X', mode: 'file-benchmark' },
        };
        const receiptBytes = JSON.stringify(receiptObj);
        const receiptSha = shaHex(receiptBytes);
        await fs.writeFile(path.join(receiptDir, 'office-receipt.json'), receiptBytes, 'utf8');

        const sourceEval = JSON.stringify({ checks: [{ name: 'check_a', passed: true }], scoring: {} });
        const sourceSha = shaHex(sourceEval);
        await fs.writeFile(path.join(runDir, 'source-evaluation.json'), sourceEval, 'utf8');

        const firstEval = JSON.stringify({
          trustedReceiptSha256: receiptSha,
          verifierImageId: verifierImage,
          sourceResultSha256: sourceSha,
          requirements: [{ id: 'public-inputs', decision: 'pass' }],
        });
        const firstEvalSha = shaHex(firstEval);
        await fs.writeFile(path.join(runDir, 'first-evaluation.json'), firstEval, 'utf8');

        await fs.writeFile(path.join(runDir, 'execution.json'), JSON.stringify({
          caseId: 'OFF-TEST-001',
          product: 'Candidate_X',
          imageId: candidateImage,
          manifestSha256: caseManifestSha,
          verifierImageId: verifierImage,
          fileReleaseSha256: lfHash,
          modelRequestId: reqId,
          batchId,
          provenance: 'candidate',
          decision: 'pass',
          receiptSha256: receiptSha,
          evaluationSha256: firstEvalSha,
        }));
      };

      const makeFailRun = async (runName: string, reqId: string, batchId: string) => {
        const runDir = path.join(runsDir, runName);
        await fs.mkdir(runDir, { recursive: true });
        await fs.writeFile(path.join(runDir, 'execution.json'), JSON.stringify({
          caseId: 'OFF-TEST-001',
          product: 'Candidate_X',
          imageId: candidateImage,
          manifestSha256: caseManifestSha,
          verifierImageId: verifierImage,
          fileReleaseSha256: lfHash,
          modelRequestId: reqId,
          batchId,
          provenance: 'candidate',
          decision: 'fail',
          reason: 'no deliverable produced',
        }));
      };

      // Batch A: attempt 1 failed (0 pts); attempt 2 scored 100 pts without an amendment -> batch score stays 0!
      await makeReq('agentx-file-reqA1', 'batch-A');
      await makeReq('agentx-file-reqA2', 'batch-A');
      await makeFailRun('file-20261215T010000-aaaaaaaa', 'agentx-file-reqA1', 'batch-A');
      await makePassRun('file-20261215T020000-bbbbbbbb', 'agentx-file-reqA2', 'batch-A');

      // Batch B: separate batchId scores 100 pts independently.
      await makeReq('agentx-file-reqB1', 'batch-B');
      await makePassRun('file-20261215T030000-cccccccc', 'agentx-file-reqB1', 'batch-B');

      const res = await officeFileResults(
        async () => { throw new Error('unexpected'); },
        'formal-2.1.2',
        true,
        { officeDataRoot: storeDir, dataDir },
      );
      expect(res).not.toBeNull();
      expect(res!.runs).toHaveLength(3);
      expect(res!.modelScores).toHaveLength(2);
      const batchA = res!.modelScores.find(m => m.batchId === 'batch-A')!;
      const batchB = res!.modelScores.find(m => m.batchId === 'batch-B')!;
      expect(batchA.attempts).toBe(2);
      expect(batchA.repeatedCases).toBe(1);
      expect(batchA.deliveredCases).toBe(0);
      expect(batchA.measuredSubsetScore).toBe(0);
      expect(batchB.attempts).toBe(1);
      expect(batchB.deliveredCases).toBe(1);
      expect(batchB.measuredSubsetScore).toBe(100);
      expect(batchB.officeScore).toBe(100);
      expect(batchB.verifiedProfile).toBeDefined();
      const requestPath=path.join(storeDir,'agentx-file-reqB1','request.json');
      const originalRequest=JSON.parse(await fs.readFile(requestPath,'utf8'));
      // A reused batch label on another endpoint must not turn two measurements into a retry.
      await makeReq('agentx-file-reqB2', 'batch-B');
      const otherRequest=path.join(storeDir,'agentx-file-reqB2','request.json');
      await fs.writeFile(otherRequest,JSON.stringify({...originalRequest,baseUrl:'http://127.0.0.1:8281/v1'}));
      await makeFailRun('file-20261215T040000-dddddddd', 'agentx-file-reqB2', 'batch-B');
      for (const composite of [false,true]) {
        const result=await officeFileResults(async()=>{throw Error('manual review');},'formal-2.1.2',composite,
          {officeDataRoot:storeDir,dataDir});
        const split=result!.modelScores.filter(m=>m.batchId==='batch-B');
        expect(split.map(m=>m.officeScore)).toEqual([100,0]);
        expect(split.every(m=>m.repeatedCases===0)).toBe(true);
      }
      await fs.writeFile(requestPath,JSON.stringify({...originalRequest,batchId:'batch-A'}));
      await expect(officeFileResults(async()=>{throw Error('manual review');},'formal-2.1.2',true,
        {officeDataRoot:storeDir,dataDir})).rejects.toThrow('Office request and execution identities differ');
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });
});

describe('formal-2.1.3 suite & historical formal-1.2 regression (P2)', () => {
  it('loads 60-case formal-2.1.3 with exact 12/24/18/6 difficulty stratification and valid 6-case anchor pack', async () => {
    const releaseBytes = readFileSync('data/office/file-release-2.1.3.json');
    const releaseSha = shaHex(releaseBytes);
    const releaseJson = JSON.parse(releaseBytes.toString('utf8')) as {
      cases: Array<{ id: string; difficulty: string; manifestSha256: string; rubric: { sha256: string } }>;
    };
    expect(releaseJson.cases).toHaveLength(60);
    const prior = readFileSync('data/office/file-release-2.1.2.json');
    expect(shaHex(prior)).toBe('15d3f7b6905efdac08a70aef8d6cb7aac80fc4fe856d829d62be6f1a049030e8');
    const release212 = JSON.parse(prior.toString()) as typeof releaseJson;
    expect(releaseJson.cases.map(c => c.id)).toEqual(release212.cases.map(c => c.id));
    expect(releaseJson.cases.filter((c, i) => c.manifestSha256 !== release212.cases[i].manifestSha256)
      .map(c => c.id).sort()).toEqual(['OFF-E-004', 'OFF-E-005', 'OFF-E-006']);
    const release211 = JSON.parse(readFileSync('data/office/file-release-2.1.1.json', 'utf8')) as typeof releaseJson;
    expect(releaseJson.cases.map(c => c.id)).toEqual(release211.cases.map(c => c.id));
    expect(release212.cases.filter((c, i) => c.manifestSha256 !== release211.cases[i].manifestSha256)
      .map(c => c.id).sort()).toEqual(['OFF-E-007', 'OFF-R-001']);
    expect(shaHex(readFileSync('data/office/file-release-2.1.1.json'))).toBe('470f9bd40b7670b38535261e4df9746ec6ba7d1075d49754e2d878179ad9589f');
    expect(release211.cases).toHaveLength(60);

    const counts: Record<string, number> = { easy: 0, medium: 0, hard: 0, adversarial: 0 };
    for (const c of releaseJson.cases) counts[c.difficulty] = (counts[c.difficulty] ?? 0) + 1;
    expect(counts).toEqual({ easy: 12, medium: 24, hard: 18, adversarial: 6 });

    const dist = analyzeDifficultyDistribution(counts, 0.001);
    expect(dist.offTarget).toBe(false);
    expect(Math.max(...Object.values(dist.deviation).map(Math.abs))).toBeCloseTo(0, 10);

    const anchorPack = JSON.parse(readFileSync('data/scenarios/anchor-pack-66-office.json', 'utf8')) as {
      officeSuite: string;
      officeReleaseSha256: string;
      officeIds: string[];
      entries: Array<{ id: string; dimension: string; difficulty: string; packetSha256?: string; rubricSha256?: string }>;
    };
    expect(anchorPack.officeSuite).toBe('formal-2.1.3');
    expect(anchorPack.officeReleaseSha256).toBe(releaseSha);
    expect(anchorPack.officeIds).toHaveLength(6);

    const releaseById = new Map(releaseJson.cases.map(c => [c.id, c]));
    const anchorOfficeEntries = anchorPack.entries.filter(e => e.dimension === 'office');
    expect(anchorOfficeEntries.map(e => e.id)).toEqual(anchorPack.officeIds);
    const anchorDiffs = { easy: 0, medium: 0, hard: 0, adversarial: 0 };
    for (const entry of anchorOfficeEntries) {
      const target = releaseById.get(entry.id)!;
      expect(target).toBeDefined();
      expect(entry.difficulty).toBe(target.difficulty);
      expect(entry.packetSha256).toBe(target.manifestSha256);
      expect(entry.rubricSha256).toBe(target.rubric.sha256);
      anchorDiffs[entry.difficulty as keyof typeof anchorDiffs] += 1;
    }
    expect(anchorDiffs).toEqual({ easy: 1, medium: 2, hard: 2, adversarial: 1 });

    if (!existsSync('OFFICE_STORAGE.json')) return;
    const results211 = await officeFileResults(async () => { throw Error('manual review'); }, 'formal-2.1.1');
    expect(results211!.releaseHash).toBe(shaHex(readFileSync('data/office/file-release-2.1.1.json')));
    expect(results211!.cases).toHaveLength(60);
    const loaded21 = await officeFileResults(
      async () => { throw new Error('unexpected manual review'); },
      undefined,
      true,
    );
    expect(loaded21).not.toBeNull();
    expect(loaded21!.suite).toBe('formal-2.1.3');
    expect(loaded21!.cases).toHaveLength(60);
    expect(loaded21!.releaseHash).toBe(releaseSha);
    const parent=await officeFileResults(async()=>{throw Error('manual review');},'formal-2.1');
    expect(parent!.releaseHash).toBe('1b8d0ae5f60997a6c823ac1b41670d7133a6fc832334bbe428bcedec24196b2f');
    expect(parent!.cases).toHaveLength(60);
    const previous=await officeFileResults(async()=>{throw Error('manual review');},'formal-2.0');
    expect(previous!.cases).toHaveLength(60);
    expect(previous!.releaseHash).toBe('5cec7426093a83620359e36a2b4425fa549d200af047b9ff3cebcb0a23ae9d51');
  });

  it('preserves exact historical formal-1.2 60 cases, 62 runs, and 4 model scores', async () => {
    if (!existsSync('OFFICE_STORAGE.json')) return;
    const legacy = await officeFileResults(
      async () => { throw new Error('unexpected manual review'); },
      'formal-1.2',
      true,
    );
    expect(legacy).not.toBeNull();
    expect(legacy!.cases).toHaveLength(60);
    expect(legacy!.runs).toHaveLength(62);
    expect(legacy!.modelScores).toHaveLength(4);
    const byProduct = new Map(legacy!.modelScores.map(m => [m.product, m]));
    for (const row of legacy!.modelScores) {
      if (row.measuredCases < 60) expect(row.officeScore).toBeNull();
    }
    expect(byProduct.get('Qwen4-35B-A3B')?.measuredSubsetScore).toBeCloseTo(65.64604398928356, 9);
    expect(byProduct.get('qwen3_8-flash')?.measuredSubsetScore).toBeCloseTo(74.28151196957911, 9);
    expect(byProduct.get('Qwen3_8-27B QUASAR NVFP4')?.measuredSubsetScore).toBeCloseTo(49.29793233082707, 9);
    expect(byProduct.get('office-model-71ebaeebad134719')?.measuredSubsetScore).toBeCloseTo(63.190789473684205, 9);
  });
});
