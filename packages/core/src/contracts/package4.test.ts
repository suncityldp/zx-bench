import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, createHmac } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { generateParameterVariable, instantiateScenario } from '@zxbench/utils';
import {
  ISOMORPHIC_TEMPLATES,
  PRIVATE_HOLDOUT_POLICY_VERSION,
  checkScenarioEligibility,
  computeContaminationReport,
  computeVariantOverfitDiagnostics,
  instantiateIsomorphicTemplate,
  isPathInsideRepo,
  loadPrivateHoldoutCatalog,
  redactPrivateHoldoutPayload,
  resolvePrivateHoldoutRoot,
  verifyIsomorphicTemplate,
} from '../index.js';

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
const hmacSha256 = (key: string, text: string) => createHmac('sha256', key).update(text, 'utf8').digest('hex');
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Package 4: Private holdout isolation, seeded isomorphic variants, and anchor-pack-v2', () => {
  it('enforces physical out-of-repo holdout isolation and degrades gracefully when unset', () => {
    const missing = loadPrivateHoldoutCatalog({ envRoot: '', repoRoot });
    expect(missing.status.configured).toBe(false);
    expect(missing.status.available).toBe(false);
    expect(missing.scenarios).toEqual([]);

    const insidePath = path.join(repoRoot, 'private-holdout');
    expect(isPathInsideRepo(insidePath, repoRoot)).toBe(true);
    const rejected = loadPrivateHoldoutCatalog({ envRoot: insidePath, repoRoot });
    expect(rejected.status.available).toBe(false);
    expect(rejected.status.tampered).toBe(true);
    expect(rejected.status.reason).toContain('SECURITY_VIOLATION');

    const rootCheck = resolvePrivateHoldoutRoot({ envRoot: insidePath, repoRoot });
    expect(rootCheck.ok).toBe(false);
  });

  it('verifies SHA-256 + credential signature and rejects tampered holdout files while redacting exports', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zxb-holdout-test-'));
    tempDirs.push(tmpRoot);
    const canary = 'ZXB_CANARY_UNIT_TEST_SECRET_7741';
    const scenarios = [
      {
        id: 'PRIV-TEST-001',
        dimension: 'reasoning_math',
        category: 'private_crt',
        difficulty: 'hard',
        language: 'zh',
        status: 'valid',
        grader: 'structured_contract',
        graderVersion: 'structured_contract_v2',
        scenarioVersion: '4.0.0-priv',
        scenarioHash: 'abcd1234abcd1234',
        holdoutPartition: 'private',
        canary,
        promptTemplate: `Secret question ${canary}`,
        scoring: { type: 'schema_compliance' },
        requirements: {
          format: 'json', dialect: '2020-12', formatAssertions: true, family: 'A', output_policy: 'raw_only',
          schema: { type: 'object' }, assertions: [{ pointer: '/x', expected: 99, description: 'secret' }],
        },
        hiddenTests: [{ secret: canary }],
        referenceSolution: `solution-${canary}`,
      },
    ];
    const rawScenarios = JSON.stringify(scenarios, null, 2);
    fs.writeFileSync(path.join(tmpRoot, 'scenarios.json'), rawScenarios, 'utf8');
    const scenariosSha256 = sha256(rawScenarios);
    const credentialId = 'CRED-TEST-1';
    const manifest = {
      policyVersion: PRIVATE_HOLDOUT_POLICY_VERSION,
      packId: 'test-holdout-v1',
      scenariosFile: 'scenarios.json',
      scenariosSha256,
      credentialId,
      credentialSignatureSha256: sha256(`${credentialId}:${scenariosSha256}:${PRIVATE_HOLDOUT_POLICY_VERSION}`),
      canaryTokens: [canary],
      createdAt: new Date().toISOString(),
      count: 1,
    };
    fs.writeFileSync(path.join(tmpRoot, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

    const loaded = loadPrivateHoldoutCatalog({ envRoot: tmpRoot, repoRoot });
    expect(loaded.status.available).toBe(true);
    expect(loaded.status.tampered).toBe(false);
    expect(loaded.scenarios).toHaveLength(1);
    expect(loaded.canaryTokens).toEqual([canary]);

    const contamination = computeContaminationReport({
      results: [
        { scenarioId: 'PUB-1', totalScore: 95 },
        { scenarioId: 'PRIV-TEST-001', totalScore: 65 },
      ],
      privateScenarioIds: new Set(['PRIV-TEST-001']),
      privateAvailable: true,
    });
    expect(contamination.publicMean).toBe(95);
    expect(contamination.privateMean).toBe(65);
    expect(contamination.contaminationGap).toBe(30);
    expect(contamination.status).toBe('measured');

    // Redaction leaves aggregate score intact while zeroing secret prompts, hiddenTests, referenceSolution, and canary substrings
    const redacted = redactPrivateHoldoutPayload(
      {
        averageScore: 80,
        benchmarkPack: { scenarios },
        results: [{ scenarioId: 'PRIV-TEST-001', totalScore: 65, modelOutput: `echo ${canary}`, evidence: [canary] }],
      },
      new Set(['PRIV-TEST-001']),
      [canary],
    );
    const dumped = JSON.stringify(redacted);
    expect(dumped).not.toContain(canary);
    expect(dumped).not.toContain('Secret question');
    expect(redacted.results[0].totalScore).toBe(65);

    // Tamper scenarios.json -> immediately rejected
    fs.writeFileSync(path.join(tmpRoot, 'scenarios.json'), rawScenarios + '\n//tamper', 'utf8');
    const tampered = loadPrivateHoldoutCatalog({ envRoot: tmpRoot, repoRoot });
    expect(tampered.status.available).toBe(false);
    expect(tampered.status.tampered).toBe(true);
  });

  it('produces deterministic parameterize.ts outputs under string seeds without NaN', () => {
    const a1 = generateParameterVariable('number', 'count', '2026-Q4');
    const a2 = generateParameterVariable('number', 'count', '2026-Q4');
    expect(typeof a1.value).toBe('number');
    expect(Number.isNaN(a1.value)).toBe(false);
    expect(a1.value).toBe(a2.value);

    const id1 = generateParameterVariable('id', 'req', '2026-Q4');
    const id2 = generateParameterVariable('id', 'req', '2026-Q4');
    const id3 = generateParameterVariable('id', 'req', '2027-Q1');
    expect(id1.value).toBe(id2.value);
    expect(id1.value).not.toBe(id3.value);

    const inst1 = instantiateScenario({
      id: 'P1', dimension: 'data_extraction', category: 't', difficulty: 'easy', language: 'zh', locale: 'zh-CN',
      status: 'valid', tier: 'public_dev', grader: 'json_atomic_fields', graderVersion: 'json_atomic_v3',
      scenarioVersion: '1', scenarioHash: '0', scoring: { type: 'exact' }, requirements: {},
      promptTemplate: '用户 {{user:person_name}} 在 {{city:city_name}} 提交单号 {{ticket:id}} 数量 {{qty:number}} 日期 {{dt:date}}',
    }, '2026-Q4');
    const inst2 = instantiateScenario(inst1.template, '2026-Q4');
    expect(inst1.instantiatedPrompt).toBe(inst2.instantiatedPrompt);
    expect(inst1.instantiatedPrompt).not.toContain('NaN');
    expect(inst1.instantiatedPrompt).not.toContain('{{');
  });

  it('verifies all 10 isomorphic templates pass=100 / fail=0 across two quarterly seeds and flags memorization', async () => {
    expect(ISOMORPHIC_TEMPLATES).toHaveLength(10);
    for (const tpl of ISOMORPHIC_TEMPLATES) {
      const q4 = await verifyIsomorphicTemplate(tpl.id, '2026-Q4');
      expect(q4.positiveScore, `${tpl.id} 2026-Q4 positive`).toBe(100);
      expect(q4.negativeScore, `${tpl.id} 2026-Q4 negative`).toBe(0);

      const q1 = await verifyIsomorphicTemplate(tpl.id, '2027-Q1');
      expect(q1.positiveScore, `${tpl.id} 2027-Q1 positive`).toBe(100);
      expect(q1.negativeScore, `${tpl.id} 2027-Q1 negative`).toBe(0);

      const instQ4 = instantiateIsomorphicTemplate(tpl.id, '2026-Q4');
      const instQ1 = instantiateIsomorphicTemplate(tpl.id, '2027-Q1');
      expect(instQ4.scenario.id).not.toBe(instQ1.scenario.id);
    }

    const v1 = instantiateIsomorphicTemplate('iso_rm_modular_recurrence', '2026-Q4');
    const v2 = instantiateIsomorphicTemplate('iso_de_utc_ledger', '2026-Q4');
    const diag = computeVariantOverfitDiagnostics(
      [
        { scenarioId: v1.baseScenarioId, totalScore: 100 },
        { scenarioId: v1.scenario.id, totalScore: 30 }, // gap 70 => flagged
        { scenarioId: v2.baseScenarioId, totalScore: 95 },
        { scenarioId: v2.scenario.id, totalScore: 95 }, // gap 0 => not flagged
      ],
      [v1.scenario, v2.scenario],
    );
    expect(diag.totalPairs).toBe(2);
    expect(diag.flaggedCount).toBe(1);
    expect(diag.meanGap).toBe(35);
    expect(diag.entries[0].memorizationSignal).toBe(true);
    expect(diag.entries[1].memorizationSignal).toBe(false);
  });

  it('enforces immutable 66-item anchor-pack-v2 (11x6) hash, standalone runnability, and clean psychometrics', () => {
    const anchorV2 = JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'data/scenarios/anchor-pack-v2.json'), 'utf8'),
    ) as {
      schemaVersion: number;
      totalTasks: number;
      dimensionsCount: number;
      ids: string[];
      entries: Array<{
        id: string;
        dimension: string;
        deterministicFirst?: boolean;
        psychometrics: { stabilityFlags: string[]; renovationPriority?: string };
      }>;
      perDimension: Record<string, { total: number; deterministicFirstCount?: number }>;
      packSha256: string;
    };
    const { packSha256, ...core } = anchorV2;
    expect(sha256(JSON.stringify(core))).toBe(packSha256);
    expect(anchorV2.totalTasks).toBe(66);
    expect(anchorV2.dimensionsCount).toBe(11);
    expect(new Set(anchorV2.ids).size).toBe(66);
    for (const dimStats of Object.values(anchorV2.perDimension)) {
      expect(dimStats.total).toBe(6);
      expect(dimStats.deterministicFirstCount).toBe(6);
    }
    const benchmarkRows = JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'data/scenarios/benchmark.json'), 'utf8'),
    ) as Array<{ id: string; requirements?: { partNumber?: number; requiresLocalMaterial?: boolean } }>;
    const benchmarkMap = new Map(benchmarkRows.map((s) => [s.id, s]));
    for (const entry of anchorV2.entries) {
      const scenario = benchmarkMap.get(entry.id);
      expect(scenario).toBeDefined();
      expect(entry.deterministicFirst).toBe(true);
      expect(scenario?.requirements?.requiresLocalMaterial).not.toBe(true);
      expect(Number(scenario?.requirements?.partNumber ?? 1)).toBeLessThanOrEqual(1);
      expect(entry.psychometrics.renovationPriority).toBeUndefined();
      const flags = entry.psychometrics.stabilityFlags;
      expect(flags.some((f) => /旧答裁判分歧|题面修订待新答|低分核查/.test(f))).toBe(false);
    }
  });

  it('blocks sibling-prefix escape, symlink/junction repo bypass, enforces HMAC auth & strict allowlist redaction', () => {
    const tmpParent = fs.mkdtempSync(path.join(os.tmpdir(), 'zxb-sec-parent-'));
    tempDirs.push(tmpParent);
    const holdoutDir = path.join(tmpParent, 'holdout');
    const siblingDir = path.join(tmpParent, 'holdout-other');
    fs.mkdirSync(holdoutDir, { recursive: true });
    fs.mkdirSync(siblingDir, { recursive: true });

    const canary = 'ZXB_CANARY_STRICT_ALLOWLIST_9911';
    const rawScenarios = JSON.stringify([
      {
        id: 'PRIV-SEC-001',
        dimension: 'program',
        difficulty: 'hard',
        grader: 'project_repair',
        scenarioVersion: '4.0.0-priv',
        scenarioHash: 'sec12345sec12345',
        holdoutPartition: 'private',
        promptTemplate: `Secret prompt ${canary}`,
        sourceCode: 'const secretImpl = 42;',
        publicTests: ['expect(secretImpl).toBe(42)'],
        hiddenTests: ['hidden assertion'],
        referenceSolution: 'ref',
      },
    ]);
    fs.writeFileSync(path.join(siblingDir, 'scenarios.json'), rawScenarios, 'utf8');
    const scenariosSha = sha256(rawScenarios);
    const hmacKey = 'super-secret-holdout-hmac-key-2026';
    const credId = 'CRED-HMAC-1';
    const sigMsg = `${credId}:${scenariosSha}:${PRIVATE_HOLDOUT_POLICY_VERSION}`;

    // 1. Sibling prefix traversal bypass attempt: ../holdout-other/scenarios.json
    fs.writeFileSync(path.join(holdoutDir, 'manifest.json'), JSON.stringify({
      policyVersion: PRIVATE_HOLDOUT_POLICY_VERSION,
      packId: 'sec-test',
      scenariosFile: '../holdout-other/scenarios.json',
      scenariosSha256: scenariosSha,
      credentialId: credId,
      credentialSignatureSha256: hmacSha256(hmacKey, sigMsg),
      signatureAlgorithm: 'hmac-sha256',
      canaryTokens: [canary],
      createdAt: new Date().toISOString(),
      count: 1,
    }), 'utf8');
    const escaped = loadPrivateHoldoutCatalog({ envRoot: holdoutDir, repoRoot, hmacKey });
    expect(escaped.status.available).toBe(false);
    expect(escaped.status.tampered).toBe(true);
    expect(escaped.status.reason).toContain('SECURITY_VIOLATION');

    // 2. Valid local scenarios.json + HMAC authentication + wrong/forged key check
    fs.writeFileSync(path.join(holdoutDir, 'scenarios.json'), rawScenarios, 'utf8');
    fs.writeFileSync(path.join(holdoutDir, 'manifest.json'), JSON.stringify({
      policyVersion: PRIVATE_HOLDOUT_POLICY_VERSION,
      packId: 'sec-test',
      scenariosFile: 'scenarios.json',
      scenariosSha256: scenariosSha,
      credentialId: credId,
      credentialSignatureSha256: hmacSha256(hmacKey, sigMsg),
      signatureAlgorithm: 'hmac-sha256',
      canaryTokens: [canary],
      createdAt: new Date().toISOString(),
      count: 1,
    }), 'utf8');
    const okHmac = loadPrivateHoldoutCatalog({ envRoot: holdoutDir, repoRoot, hmacKey });
    expect(okHmac.status.available).toBe(true);
    expect(okHmac.status.authenticated).toBe(true);

    const badHmac = loadPrivateHoldoutCatalog({ envRoot: holdoutDir, repoRoot, hmacKey: 'wrong-key' });
    expect(badHmac.status.available).toBe(false);
    expect(badHmac.status.tampered).toBe(true);

    // Unkeyed manifest rejected when verifier enforces hmacKey
    fs.writeFileSync(path.join(holdoutDir, 'manifest.json'), JSON.stringify({
      policyVersion: PRIVATE_HOLDOUT_POLICY_VERSION,
      packId: 'sec-test',
      scenariosFile: 'scenarios.json',
      scenariosSha256: scenariosSha,
      credentialId: credId,
      credentialSignatureSha256: sha256(sigMsg),
      signatureAlgorithm: 'sha256-unkeyed',
      canaryTokens: [canary],
      createdAt: new Date().toISOString(),
      count: 1,
    }), 'utf8');
    const forgedUnkeyed = loadPrivateHoldoutCatalog({ envRoot: holdoutDir, repoRoot, hmacKey });
    expect(forgedUnkeyed.status.available).toBe(false);
    expect(forgedUnkeyed.status.tampered).toBe(true);

    // 3. Non-existent child under a junction pointing into repoRoot must still be rejected
    const fakeRepo = path.join(tmpParent, 'fake-repo');
    fs.mkdirSync(fakeRepo, { recursive: true });
    const junctionLink = path.join(tmpParent, 'link-to-repo');
    fs.symlinkSync(fakeRepo, junctionLink, process.platform === 'win32' ? 'junction' : 'dir');
    expect(isPathInsideRepo(path.join(junctionLink, 'non-existent-child'), fakeRepo)).toBe(true);
    expect(resolvePrivateHoldoutRoot({ envRoot: path.join(junctionLink, 'new-dir'), repoRoot: fakeRepo }).ok).toBe(false);
    expect(resolvePrivateHoldoutRoot({ envRoot: junctionLink, repoRoot: path.join(tmpParent, 'unrelated') }).ok).toBe(false);

    // 4. Strict allowlist redaction strips sourceCode, publicTests, executionWorldTrace, criterionResults, localJudge, evidence, requirements
    const payload = {
      benchmarkPack: {
        scenarios: JSON.parse(rawScenarios),
      },
      results: [{
        id: 'res-1',
        evalRunId: 'run-1',
        scenarioId: 'PRIV-SEC-001',
        dimension: 'program',
        totalScore: 72,
        safetyLevel: 'safe',
        modelOutput: `answer ${canary}`,
        evidence: [`leak ${canary}`],
        criterionResults: [{ id: 'c1', quote: 'secret' }],
        localJudge: { rawReason: 'secret judge note' },
        outputMetadata: {
          executionWorldTrace: { turns: [{ userMessage: `Secret prompt ${canary}` }] },
        },
      }],
    };
    const safe = redactPrivateHoldoutPayload(payload, new Set(['PRIV-SEC-001']), [canary]);
    const dumped = JSON.stringify(safe);
    expect(dumped).not.toContain('secretImpl');
    expect(dumped).not.toContain('publicTests');
    expect(dumped).not.toContain('executionWorldTrace');
    expect(dumped).not.toContain('criterionResults');
    expect(dumped).not.toContain('localJudge');
    expect(dumped).not.toContain('Secret prompt');
    expect(dumped).not.toContain(canary);
    expect(safe.results[0].totalScore).toBe(72);
    expect(safe.results[0].scenarioId).toBe('PRIV-SEC-001');
  });

  it('hardens parameterize.ts (empty seed, intra-prompt dedup, metacharacters) and guarantees unique isomorphic optima across 50 seeds', () => {
    const empty1 = instantiateScenario({
      id: 'P-EMPTY', dimension: 'data_extraction', category: 't', difficulty: 'easy', language: 'zh', locale: 'zh-CN',
      status: 'valid', tier: 'public_dev', grader: 'structured_contract', graderVersion: 'structured_contract_v2',
      scenarioVersion: '1', scenarioHash: '0', scoring: { type: 'exact' }, requirements: {},
      promptTemplate: '日期 {{d1:date}} 到 {{d2:date}}，人名 {{u1:person_name}} 与 {{u2:person_name}}，符号 {{dollar.var}}',
      promptVariables: { 'dollar.var': '$&$$literal' },
    }, '');
    const empty2 = instantiateScenario(empty1.template, '');
    expect(empty1.instantiatedPrompt).toBe(empty2.instantiatedPrompt);
    expect(empty1.variables.d1.value).not.toBe(empty1.variables.d2.value);
    expect(empty1.variables.u1.value).not.toBe(empty1.variables.u2.value);
    expect(empty1.instantiatedPrompt).toContain('$&$$literal');

    const ids = new Set<string>();
    for (let i = 1; i <= 50; i++) {
      const seed = `seed-${i}`;
      const dag = instantiateIsomorphicTemplate('iso_rm_weighted_dag_pass', seed);
      expect(dag.scenario.id).toMatch(/^VAR-iso_rm_weighted_dag_pass-[a-f0-9]{16}$/);
      const exp = (dag.scenario.requirements as { assertions: Array<{ expected: { minCost: number; path: string[] } }> }).assertions[0].expected;
      const wNums = [...dag.scenario.promptTemplate.matchAll(/S->A\((\d+),std\), A->T\((\d+),toll\), S->B\((\d+),toll\), B->T\((\d+),std\)/g)][0];
      const opt1 = Number(wNums[1]) + Math.floor(Number(wNums[2]) / 2);
      const opt2 = Math.floor(Number(wNums[3]) / 2) + Number(wNums[4]);
      expect(opt1).not.toBe(opt2);

      const knap = instantiateIsomorphicTemplate('iso_rm_knapsack_deps', seed);
      ids.add(knap.scenario.id);
      const topo = instantiateIsomorphicTemplate('iso_so_topological_schedule', seed);
      const tNums = [...topo.scenario.promptTemplate.matchAll(/T1=(\d+), T2=(\d+), T3=(\d+)/g)][0];
      expect(Number(tNums[2])).not.toBe(Number(tNums[3]));
      const redir = instantiateIsomorphicTemplate('iso_tc_endpoint_redirect', seed);
      expect(redir.positiveOutput).toContain('etag-');
    }
    expect(ids.size).toBe(50);

    // Out-of-order timestamps in computeVariantOverfitDiagnostics: newest result wins
    const base = instantiateIsomorphicTemplate('iso_de_utc_ledger', '2026-Q4');
    const diag = computeVariantOverfitDiagnostics(
      [
        { scenarioId: base.scenario.id, totalScore: 100, finishedAt: '2026-12-13T02:00:00Z' },
        { scenarioId: base.scenario.id, totalScore: 20, finishedAt: '2026-12-13T01:00:00Z' },
        { scenarioId: base.baseScenarioId, totalScore: 100, finishedAt: '2026-12-13T02:00:00Z' },
      ],
      [base.scenario],
    );
    expect(diag.entries[0].variantScore).toBe(100);
    expect(diag.flaggedCount).toBe(0);

    // Audit fixes: bare {{var}} second pass, canonical eligibility on all 10 templates,
    // environmentError exclusion, and private VariantOverfitEntry seed/templateId redaction
    const multiRef = instantiateScenario({
      id: 'P-MULTI', dimension: 'data_extraction', category: 't', difficulty: 'easy', language: 'zh', locale: 'zh-CN',
      status: 'valid', tier: 'public_dev', grader: 'json_atomic_fields', graderVersion: 'json_atomic_v3',
      scenarioVersion: '1', scenarioHash: '0', scoring: { type: 'exact' }, requirements: {},
      promptTemplate: '买方 {{buyer:person_name}} 签收后，请再次核对 {{buyer}} 的收据。',
    }, '2026-Q4');
    expect(multiRef.instantiatedPrompt).not.toContain('{{');

    for (const tpl of ISOMORPHIC_TEMPLATES) {
      const inst = instantiateIsomorphicTemplate(tpl.id, '2026-Q4');
      const elig = checkScenarioEligibility(inst.scenario);
      expect(elig.eligible, `${tpl.id} eligibility: ${elig.reasons.join('; ')}`).toBe(true);
    }

    const envDiag = computeVariantOverfitDiagnostics(
      [
        { scenarioId: base.baseScenarioId, totalScore: 100 },
        { scenarioId: base.scenario.id, totalScore: 0, environmentError: true },
      ],
      [base.scenario],
    );
    expect(envDiag.totalPairs).toBe(0);
    expect(envDiag.flaggedCount).toBe(0);

    const contam = computeContaminationReport({
      results: [
        { scenarioId: 'PUB-1', totalScore: 90 },
        { scenarioId: 'PRIV-1', totalScore: 80 },
        { scenarioId: 'PRIV-2', totalScore: 0, environmentError: true },
      ],
      privateScenarioIds: new Set(['PRIV-1', 'PRIV-2']),
      privateAvailable: true,
    });
    expect(contam.privateCount).toBe(1);
    expect(contam.privateMean).toBe(80);

    const redactedOverfit = redactPrivateHoldoutPayload(
      {
        variantOverfitDiagnostics: {
          totalPairs: 1,
          flaggedCount: 1,
          meanGap: 60,
          entries: [{
            baseScenarioId: base.baseScenarioId,
            variantScenarioId: base.scenario.id,
            templateId: base.templateId,
            seed: 'SECRET-PRIVATE-SEED-99',
            baseScore: 100,
            variantScore: 40,
            overfitGap: 60,
            memorizationSignal: true,
          }],
        },
      },
      new Set([base.scenario.id]),
      [],
    );
    expect(redactedOverfit.variantOverfitDiagnostics.entries[0].seed).toBeNull();
    expect(redactedOverfit.variantOverfitDiagnostics.entries[0].templateId).toBeNull();
    expect(redactedOverfit.variantOverfitDiagnostics.entries[0].overfitGap).toBe(60);
  });
});
