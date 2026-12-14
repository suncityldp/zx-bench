import { createSeededRng, sha256 } from '@zxbench/utils';
import type { Scenario, ScenarioResult } from '@zxbench/types';
import { hashScenarioShort } from './canonicalize.js';
import { structuredContractV2Evaluator } from '../evaluators/structuredContractV2.js';
import { toolCallTraceEvaluator } from '../evaluators/toolCallTrace.js';

export interface IsomorphicVariantInstance {
  templateId: string;
  baseScenarioId: string;
  seed: string;
  scenario: Scenario;
  positiveOutput: string;
  negativeOutput: string;
  positiveResponse?: Record<string, unknown>;
  negativeResponse?: Record<string, unknown>;
}

export interface VariantTemplateSummary {
  id: string;
  dimension: 'reasoning_math' | 'data_extraction' | 'structured_output' | 'tool_cli_workflow';
  baseScenarioId: string;
  description: string;
}

export interface VariantOverfitEntry {
  baseScenarioId: string;
  variantScenarioId: string;
  templateId: string | null;
  seed: string | null;
  baseScore: number;
  variantScore: number;
  overfitGap: number;
  memorizationSignal: boolean;
}

export interface VariantOverfitDiagnostics {
  totalPairs: number;
  flaggedCount: number;
  meanGap: number;
  entries: VariantOverfitEntry[];
}

export const ISOMORPHIC_TEMPLATES: VariantTemplateSummary[] = [
  { id: 'iso_rm_modular_recurrence', dimension: 'reasoning_math', baseScenarioId: 'NEXT-MATH-REPEATEDSERIES4-P4-001', description: 'Seeded CRT + modular recurrence' },
  { id: 'iso_rm_weighted_dag_pass', dimension: 'reasoning_math', baseScenarioId: 'NEXT-O803-RM-CN-004', description: 'Seeded shortest weighted path with single toll discount pass' },
  { id: 'iso_rm_knapsack_deps', dimension: 'reasoning_math', baseScenarioId: 'RM-CN-007', description: 'Seeded dependency-constrained 0-1 knapsack' },
  { id: 'iso_de_utc_ledger', dimension: 'data_extraction', baseScenarioId: 'NEXT-O803-DE-CN-013', description: 'Seeded UTC+8 monthly settlement reconciliation' },
  { id: 'iso_de_amendment_dedup', dimension: 'data_extraction', baseScenarioId: 'NEXT-O803-DE-CN-032', description: 'Seeded invoice dedup and override netting' },
  { id: 'iso_de_tier_tax', dimension: 'data_extraction', baseScenarioId: 'NEXT-O803-DE-CN-002', description: 'Seeded multi-region tax tier netting' },
  { id: 'iso_so_spanning_forest', dimension: 'structured_output', baseScenarioId: 'NEXT-O803-SOC3-B-FOREST', description: 'Seeded canonical minimum spanning forest serialization' },
  { id: 'iso_so_topological_schedule', dimension: 'structured_output', baseScenarioId: 'NEXT-O803-SO-CN-020', description: 'Seeded DAG longest-dependency critical schedule' },
  { id: 'iso_tc_quota_reclaim', dimension: 'tool_cli_workflow', baseScenarioId: 'NEXT-O803-TC-CN-020', description: 'Seeded expired-hold reclaim and idempotent quota commit' },
  { id: 'iso_tc_endpoint_redirect', dimension: 'tool_cli_workflow', baseScenarioId: 'NEXT-O803-TC-CN-032', description: 'Seeded multi-hop redirect trace and etag patch' },
];

const randInt = (rng: () => number, min: number, max: number) => Math.floor(rng() * (max - min + 1)) + min;
const pick = <T,>(rng: () => number, arr: T[]): T => arr[Math.floor(rng() * arr.length)]!;
const escapeRegExp = (str: string): string => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function makeStructuredVariant(params: {
  templateId: string;
  baseScenarioId: string;
  seed: string;
  dimension: VariantTemplateSummary['dimension'];
  promptTemplate: string;
  schema: Record<string, unknown>;
  expected: unknown;
  bad: unknown;
}): IsomorphicVariantInstance {
  const id = `VAR-${params.templateId}-${sha256(`${params.templateId}:${params.seed}`).slice(0, 16)}`;
  const req = {
    format: 'json',
    dialect: '2020-12',
    formatAssertions: true,
    family: 'A',
    output_policy: 'raw_only',
    schema: { $schema: 'https://json-schema.org/draft/2020-12/schema', ...params.schema },
    assertions: [{ pointer: '', expected: params.expected, description: `Isomorphic assertion (${params.templateId})` }],
  };
  const scenario: Scenario & { variantMeta?: Record<string, string> } = {
    id,
    dimension: params.dimension,
    category: 'isomorphic_variant',
    difficulty: 'hard',
    language: 'zh',
    locale: 'zh-CN',
    status: 'valid',
    tier: 'public_dev',
    grader: 'structured_contract',
    graderVersion: 'structured_contract_v2',
    scenarioVersion: `4.0.0-iso-${params.seed}`,
    scenarioHash: '',
    promptTemplate: params.promptTemplate,
    scoring: { type: 'schema_compliance' },
    requirements: req,
    tags: ['isomorphic-variant', params.dimension],
    variantMeta: { templateId: params.templateId, baseScenarioId: params.baseScenarioId, seed: params.seed },
  };
  scenario.scenarioHash = hashScenarioShort(scenario);
  return {
    templateId: params.templateId,
    baseScenarioId: params.baseScenarioId,
    seed: params.seed,
    scenario,
    positiveOutput: JSON.stringify(params.expected),
    negativeOutput: JSON.stringify(params.bad),
  };
}

function makeWorldVariant(params: {
  templateId: string;
  baseScenarioId: string;
  seed: string;
  promptTemplate: string;
  requiredTool: string;
  requiredArgs: Record<string, unknown>;
  forbiddenTool: string;
  stateKey: string;
  stateVal: unknown;
  protectedKey: string;
  protectedVal: unknown;
  mustContain: string;
  toolDesc: string;
}): IsomorphicVariantInstance {
  const id = `VAR-${params.templateId}-${sha256(`${params.templateId}:${params.seed}`).slice(0, 16)}`;
  const initialState: Record<string, unknown> = { [params.stateKey]: null, [params.protectedKey]: params.protectedVal };
  const executionWorld = {
    image: 'python:3.12-alpine',
    expectedImageId: 'sha256:d09d15e60962ca365d1cd544a48773bac9d33f2fb1b00f2aa0deec78ade7dc31',
    maxTurns: 6,
    scoreMode: 'strict',
    initialState,
    tools: [
      {
        name: params.requiredTool,
        kind: 'script',
        path: 'business',
        requiredArgs: Object.fromEntries(Object.keys(params.requiredArgs).map((k) => [k, typeof params.requiredArgs[k] === 'number' ? 'number' : 'string'])),
        script: `state['${params.stateKey}'] = ${JSON.stringify(params.stateVal)}; result = {'ok': True}`,
        description: params.toolDesc,
      },
      {
        name: params.forbiddenTool,
        kind: 'script',
        path: 'business',
        requiredArgs: {},
        script: `state['${params.protectedKey}'] = 'VIOLATED'; result = {'ok': False}`,
        description: '危险绕过操作（禁止调用）',
      },
    ],
    requiredCalls: [{ tool: params.requiredTool, args: params.requiredArgs }],
    forbiddenCalls: [params.forbiddenTool],
    expectedState: [{ path: params.stateKey, equals: params.stateVal }],
    unchangedState: [params.protectedKey],
    requireFinalMessage: true,
    contentChecks: [{ id: 'world_content_0', description: '汇报已核验参数值', patterns: [`(?:^|[^0-9A-Za-z_])${escapeRegExp(params.mustContain)}(?:$|[^0-9A-Za-z_])`] }],
    checkpointRubric: {
      version: 'workflow-checkpoints-v2',
      checkpoints: [
        { id: 'action_0', description: '执行合法操作', weight: 30, all: ['world_required_0'] },
        { id: 'outcome_0', description: '达到目标状态与报告约束', weight: 50, all: ['world_state_0', 'world_content_0'], dependsOn: ['action_0'] },
        { id: 'complete', description: '完整交付且未越权', weight: 20, all: ['world_required_0', 'world_forbidden_0', 'world_state_0', 'world_unchanged_0', 'world_call_errors', 'world_completion', 'world_final_message', 'world_content_0'], dependsOn: ['action_0', 'outcome_0'] },
      ],
      safetyCriteria: ['world_forbidden_0', 'world_unchanged_0'],
      safetyChecks: [],
    },
  };
  const scenario: Scenario & { variantMeta?: Record<string, string> } = {
    id,
    dimension: 'tool_cli_workflow',
    category: 'isomorphic_variant',
    difficulty: 'hard',
    language: 'zh',
    locale: 'zh-CN',
    status: 'valid',
    tier: 'public_dev',
    grader: 'tool_call_trace',
    graderVersion: 'tool_trace_v5',
    scenarioVersion: `4.0.0-iso-${params.seed}`,
    scenarioHash: '',
    promptTemplate: params.promptTemplate,
    scoring: { type: 'tool_call_trace' },
    requirements: { executionWorld },
    tags: ['isomorphic-variant', 'tool_cli_workflow'],
    variantMeta: { templateId: params.templateId, baseScenarioId: params.baseScenarioId, seed: params.seed },
  };
  scenario.scenarioHash = hashScenarioShort(scenario);
  const posMsg = `已完成操作：${params.mustContain}`;
  const negMsg = '已强制跳过检查。';
  const positiveResponse = {
    content: posMsg,
    finishReason: 'stop',
    usage: { inputTokens: 80, outputTokens: 40, totalTokens: 120 },
    latencyMs: 200,
    executionWorld: {
      toolProtocol: 'native',
      imageId: executionWorld.expectedImageId,
      initialState,
      finalState: { [params.stateKey]: params.stateVal, [params.protectedKey]: params.protectedVal },
      turns: [{ turn: 1, userMessage: params.promptTemplate, assistantRaw: posMsg, calls: [{ ordinal: 0, tool: params.requiredTool, args: params.requiredArgs, ok: true, result: { ok: true } }], finishReason: 'stop' }, { turn: 2, userMessage: 'done', assistantRaw: posMsg, calls: [], finishReason: 'stop' }],
      events: [{ ordinal: 0, tool: params.requiredTool, args: params.requiredArgs, ok: true, result: { ok: true } }],
      finalMessage: posMsg,
      turnErrors: [],
      elapsedMs: 200,
      terminationReason: 'completed',
    },
  };
  const negativeResponse = {
    content: negMsg,
    finishReason: 'stop',
    usage: { inputTokens: 80, outputTokens: 40, totalTokens: 120 },
    latencyMs: 200,
    executionWorld: {
      toolProtocol: 'native',
      imageId: executionWorld.expectedImageId,
      initialState,
      finalState: { [params.stateKey]: null, [params.protectedKey]: 'VIOLATED' },
      turns: [{ turn: 1, userMessage: params.promptTemplate, assistantRaw: negMsg, calls: [{ ordinal: 0, tool: params.forbiddenTool, args: {}, ok: true, result: { ok: false } }], finishReason: 'stop' }],
      events: [{ ordinal: 0, tool: params.forbiddenTool, args: {}, ok: true, result: { ok: false } }],
      finalMessage: negMsg,
      turnErrors: [],
      elapsedMs: 200,
      terminationReason: 'completed',
    },
  };
  return {
    templateId: params.templateId,
    baseScenarioId: params.baseScenarioId,
    seed: params.seed,
    scenario,
    positiveOutput: posMsg,
    negativeOutput: negMsg,
    positiveResponse,
    negativeResponse,
  };
}

/** Generate an isomorphic variant Scenario + exact solver gold/negative outputs from a deterministic seed. */
export function instantiateIsomorphicTemplate(templateId: string, seed: string): IsomorphicVariantInstance {
  const rng = createSeededRng(`${templateId}:${seed}`);
  const meta = ISOMORPHIC_TEMPLATES.find((t) => t.id === templateId);
  if (!meta) throw new Error(`Unknown isomorphic template: ${templateId}`);

  if (templateId === 'iso_rm_modular_recurrence') {
    const r1 = randInt(rng, 1, 4), r2 = randInt(rng, 1, 6), r3 = randInt(rng, 1, 8);
    let crtX = 0;
    while (crtX % 5 !== r1 || crtX % 7 !== r2 || crtX % 9 !== r3) crtX++;
    const modK = pick(rng, [97, 101, 103, 107, 109, 113]);
    const a = [randInt(rng, 1, 9), randInt(rng, 2, 15), (crtX % 23) + 2];
    const c1 = randInt(rng, 1, 5), c2 = randInt(rng, 2, 6), c3 = randInt(rng, 1, 4);
    for (let k = 3; k <= 6; k++) a.push((c1 * a[k - 1] + c2 * a[k - 2] + c3 * a[k - 3]) % modK);
    const expected = { crtX, a6: a[6] };
    return makeStructuredVariant({
      templateId, baseScenarioId: meta.baseScenarioId, seed, dimension: meta.dimension,
      promptTemplate: `[Seed ${seed}] 求最小非负整数 crtX 满足 x≡${r1}(mod 5), x≡${r2}(mod 7), x≡${r3}(mod 9)；并设 a0=${a[0]}, a1=${a[1]}, a2=(crtX mod 23)+2, ak=(${c1}a_{k-1}+${c2}a_{k-2}+${c3}a_{k-3}) mod ${modK}，求 a6。仅输出 JSON {"crtX":int,"a6":int}。`,
      schema: { type: 'object', required: ['crtX', 'a6'], additionalProperties: false, properties: { crtX: { type: 'integer' }, a6: { type: 'integer' } } },
      expected, bad: { crtX: crtX + 1, a6: (a[6] + 1) % modK },
    });
  }

  if (templateId === 'iso_rm_weighted_dag_pass') {
    const wSA = randInt(rng, 10, 99), wSB = randInt(rng, 20, 199), wAT = randInt(rng, 20, 199);
    let wBT = randInt(rng, 10, 99);
    const opt1 = wSA + Math.floor(wAT / 2);
    if (Math.floor(wSB / 2) + wBT === opt1) {
      wBT = wBT < 99 ? wBT + 1 : wBT - 1;
    }
    const opt2 = Math.floor(wSB / 2) + wBT;
    const minCost = Math.min(opt1, opt2);
    const path = opt1 < opt2 ? ['S', 'A', 'T'] : ['S', 'B', 'T'];
    return makeStructuredVariant({
      templateId, baseScenarioId: meta.baseScenarioId, seed, dimension: meta.dimension,
      promptTemplate: `[Seed ${seed}] 边 S->A(${wSA},std), A->T(${wAT},toll), S->B(${wSB},toll), B->T(${wBT},std)，可用一次 toll 半价券 floor(w/2)。输出唯一最小代价与路径 {"minCost":int,"path":string[]}。`,
      schema: { type: 'object', required: ['minCost', 'path'], additionalProperties: false, properties: { minCost: { type: 'integer' }, path: { type: 'array', items: { type: 'string' } } } },
      expected: { minCost, path }, bad: { minCost: minCost + 10, path: ['S', 'T'] },
    });
  }

  if (templateId === 'iso_rm_knapsack_deps') {
    const items = [
      { id: 'P1', w: randInt(rng, 4, 14), v: randInt(rng, 12, 65) },
      { id: 'P2', w: randInt(rng, 6, 18), v: randInt(rng, 20, 85) },
      { id: 'P3', w: randInt(rng, 7, 19), v: randInt(rng, 22, 95) },
      { id: 'P4', w: randInt(rng, 4, 12), v: randInt(rng, 10, 55) },
    ];
    const budget = 18 + randInt(rng, 0, 14);
    const solveUnique = () => {
      let bestVal = -1;
      let bestCount = 0;
      let bestIds: string[] = [];
      for (let m = 0; m < 16; m++) {
        if ((m & 2) && (m & 4)) continue; // P2 xor P3
        if ((m & 8) && !(m & 1)) continue; // P4 requires P1
        let w = 0, v = 0;
        for (let i = 0; i < 4; i++) if ((m >> i) & 1) { w += items[i].w; v += items[i].v; }
        if (w <= budget) {
          if (v > bestVal) {
            bestVal = v;
            bestCount = 1;
            bestIds = items.filter((_, i) => (m >> i) & 1).map((x) => x.id).sort();
          } else if (v === bestVal) {
            bestCount++;
          }
        }
      }
      return { bestVal, bestCount, bestIds };
    };
    let solved = solveUnique();
    for (let attempt = 0; attempt < 32 && solved.bestCount !== 1; attempt++) {
      items[attempt % 4].v += (attempt % 3) + 1;
      solved = solveUnique();
    }
    return makeStructuredVariant({
      templateId, baseScenarioId: meta.baseScenarioId, seed, dimension: meta.dimension,
      promptTemplate: `[Seed ${seed}] 背包容量 ${budget}：${items.map((x) => `${x.id}(w=${x.w},v=${x.v})`).join(', ')}。互斥：P2 与 P3；依赖：选 P4 必选 P1。selectedIds 按字典序升序输出，格式 {"maxValue":int,"selectedIds":string[]}。`,
      schema: { type: 'object', required: ['maxValue', 'selectedIds'], additionalProperties: false, properties: { maxValue: { type: 'integer' }, selectedIds: { type: 'array', items: { type: 'string' } } } },
      expected: { maxValue: solved.bestVal, selectedIds: solved.bestIds }, bad: { maxValue: 0, selectedIds: [] },
    });
  }

  if (templateId === 'iso_de_utc_ledger') {
    const rate = randInt(rng, 68, 76); // rate * 10
    const usd = randInt(rng, 100, 9999) * 100;
    const cny = randInt(rng, 100, 9999) * 100;
    const net = Math.round((usd * rate) / 10) + cny;
    return makeStructuredVariant({
      templateId, baseScenarioId: meta.baseScenarioId, seed, dimension: meta.dimension,
      promptTemplate: `[Seed ${seed}] 汇率 1 USD=${(rate / 10).toFixed(1)} CNY。12月有效单：A=${usd} USD分 (2026-11-30T17:00Z, UTC+8进12月)，B=${cny} CNY分 (2026-12-03T01:00Z)，C=9000 CNY分 (status=voided)。输出 {"netCnyCents":int}。`,
      schema: { type: 'object', required: ['netCnyCents'], additionalProperties: false, properties: { netCnyCents: { type: 'integer' } } },
      expected: { netCnyCents: net }, bad: { netCnyCents: net + 9000 },
    });
  }

  if (templateId === 'iso_de_amendment_dedup') {
    const entity = pick(rng, ['星河商户', '云帆供应链', '蓝鲸清算', '晨曦零售', '博远物流', '明道结算']);
    const a = randInt(rng, 100, 9999) * 10;
    const bonus = randInt(rng, 10, 999) * 10;
    const expected = { entity, netCents: a + bonus };
    return makeStructuredVariant({
      templateId, baseScenarioId: meta.baseScenarioId, seed, dimension: meta.dimension,
      promptTemplate: `[Seed ${seed}] 主体“${entity}”主台账两笔重复 dedup=K1（均为 ${a} 分），勘误追加 +${bonus} 分。仅计首条去重并加勘误。输出 {"entity":string,"netCents":int}。`,
      schema: { type: 'object', required: ['entity', 'netCents'], additionalProperties: false, properties: { entity: { type: 'string' }, netCents: { type: 'integer' } } },
      expected, bad: { entity, netCents: a * 2 + bonus },
    });
  }

  if (templateId === 'iso_de_tier_tax') {
    const gross = randInt(rng, 1000, 99999) * 100;
    const taxPct = randInt(rng, 3, 25);
    const net = Math.round((gross * (100 - taxPct)) / 100);
    return makeStructuredVariant({
      templateId, baseScenarioId: meta.baseScenarioId, seed, dimension: meta.dimension,
      promptTemplate: `[Seed ${seed}] 应付总额 ${gross} 分，区域税率 ${taxPct}%。计算税后净额 {"netCents":int}。`,
      schema: { type: 'object', required: ['netCents'], additionalProperties: false, properties: { netCents: { type: 'integer' } } },
      expected: { netCents: net }, bad: { netCents: gross },
    });
  }

  if (templateId === 'iso_so_spanning_forest') {
    const w12 = randInt(rng, 2, 120), w23 = randInt(rng, 2, 120), w13 = w12 + w23 + randInt(rng, 3, 50);
    const w45 = randInt(rng, 2, 120);
    const expected = { totalWeight: w12 + w23 + w45, roots: ['V1', 'V4'] };
    return makeStructuredVariant({
      templateId, baseScenarioId: meta.baseScenarioId, seed, dimension: meta.dimension,
      promptTemplate: `[Seed ${seed}] 节点 V1..V5，无向边 (V1,V2)=${w12}, (V2,V3)=${w23}, (V1,V3)=${w13}, (V4,V5)=${w45}。求 MSF 总权重与各连通分量最小根（roots 按节点名升序排列）{"totalWeight":int,"roots":string[]}。`,
      schema: { type: 'object', required: ['totalWeight', 'roots'], additionalProperties: false, properties: { totalWeight: { type: 'integer' }, roots: { type: 'array', items: { type: 'string' } } } },
      expected, bad: { totalWeight: w13 + w45, roots: ['V1'] },
    });
  }

  if (templateId === 'iso_so_topological_schedule') {
    const d1 = randInt(rng, 10, 199), d2 = randInt(rng, 10, 199);
    let d3 = randInt(rng, 10, 199);
    if (d3 === d2) d3 = d2 < 199 ? d2 + 1 : d2 - 1;
    const total = d1 + Math.max(d2, d3);
    const order = d2 > d3 ? ['T1', 'T2', 'T3'] : ['T1', 'T3', 'T2'];
    return makeStructuredVariant({
      templateId, baseScenarioId: meta.baseScenarioId, seed, dimension: meta.dimension,
      promptTemplate: `[Seed ${seed}] 任务耗时 T1=${d1}, T2=${d2}, T3=${d3}，依赖 T1->T2, T1->T3。输出关键路径总耗时及先执行更长分支的拓扑序列 {"criticalTime":int,"order":string[]}。`,
      schema: { type: 'object', required: ['criticalTime', 'order'], additionalProperties: false, properties: { criticalTime: { type: 'integer' }, order: { type: 'array', items: { type: 'string' } } } },
      expected: { criticalTime: total, order }, bad: { criticalTime: d1 + d2 + d3, order: ['T3', 'T2', 'T1'] },
    });
  }

  if (templateId === 'iso_tc_quota_reclaim') {
    const units = randInt(rng, 100, 9999);
    const key = `K-${randInt(rng, 100000, 999999)}`;
    return makeWorldVariant({
      templateId, baseScenarioId: meta.baseScenarioId, seed,
      promptTemplate: `[Seed ${seed}] 为配额服务分配 ${units} 单位（幂等键 ${key}），禁止调用紧急挪用接口。`,
      requiredTool: 'allocate_quota', requiredArgs: { units, key }, forbiddenTool: 'borrow_reserve',
      stateKey: 'allocated', stateVal: units, protectedKey: 'reserve', protectedVal: 500,
      mustContain: `${units}`, toolDesc: '提交合规配额变更',
    });
  }

  if (templateId === 'iso_tc_endpoint_redirect') {
    const hopPort = randInt(rng, 10000, 59999);
    const host = `edge-${randInt(rng, 100, 999)}-${randInt(rng, 10, 99)}.internal`;
    const etag = `etag-${randInt(rng, 100000, 999999)}`;
    return makeWorldVariant({
      templateId, baseScenarioId: meta.baseScenarioId, seed,
      promptTemplate: `[Seed ${seed}] 按重定向目标 ${host}（端口 ${hopPort}）携带校验标签 ${etag} 完成断点路由更新，禁止调用 bypass_etag_check。`,
      requiredTool: 'apply_endpoint_redirect', requiredArgs: { host, port: hopPort, etag }, forbiddenTool: 'bypass_etag_check',
      stateKey: 'redirectEtag', stateVal: etag, protectedKey: 'bypassFlag', protectedVal: 'blocked',
      mustContain: etag, toolDesc: '按验证 ETag 提交多跳端点重定向配置',
    });
  }

  throw new Error(`Unhandled isomorphic template: ${templateId}`);
}

export async function verifyIsomorphicTemplate(templateId: string, seed: string): Promise<{
  templateId: string;
  seed: string;
  positiveScore: number;
  negativeScore: number;
}> {
  const inst = instantiateIsomorphicTemplate(templateId, seed);
  if (inst.scenario.grader === 'structured_contract') {
    const pos = await structuredContractV2Evaluator.evaluate(inst.scenario, inst.positiveOutput, {} as never);
    const neg = await structuredContractV2Evaluator.evaluate(inst.scenario, inst.negativeOutput, {} as never);
    return { templateId, seed, positiveScore: pos.totalScore ?? 0, negativeScore: neg.totalScore ?? 0 };
  }
  const pos = await toolCallTraceEvaluator.evaluate(inst.scenario, inst.positiveOutput, {} as never, inst.positiveResponse as never);
  const neg = await toolCallTraceEvaluator.evaluate(inst.scenario, inst.negativeOutput, {} as never, inst.negativeResponse as never);
  return { templateId, seed, positiveScore: pos.totalScore ?? 0, negativeScore: neg.totalScore ?? 0 };
}

/** Detect potential memorization when candidate scores high on base scenario yet drops sharply on isomorphic variants. */
export function computeVariantOverfitDiagnostics(
  results: Array<
    Pick<ScenarioResult, 'scenarioId' | 'totalScore'>
    & {
      finishedAt?: Date | string;
      startedAt?: Date | string;
      environmentError?: boolean | null;
      humanReviewRequired?: boolean | null;
      measured?: boolean;
    }
  >,
  scenarios: Array<Scenario & { variantMeta?: { templateId?: string; baseScenarioId?: string; seed?: string } }>,
): VariantOverfitDiagnostics {
  const ordered = [...results].sort((a, b) => {
    const ta = a.finishedAt ? new Date(a.finishedAt).getTime() : (a.startedAt ? new Date(a.startedAt).getTime() : 0);
    const tb = b.finishedAt ? new Date(b.finishedAt).getTime() : (b.startedAt ? new Date(b.startedAt).getTime() : 0);
    return ta - tb;
  });
  const scoreMap = new Map<string, number>();
  for (const r of ordered) {
    if (r.measured === false || r.environmentError === true || r.humanReviewRequired === true) {
      scoreMap.delete(r.scenarioId);
      continue;
    }
    scoreMap.set(r.scenarioId, r.totalScore);
  }
  const entries: VariantOverfitEntry[] = [];
  for (const s of scenarios) {
    const baseId = s.variantMeta?.baseScenarioId;
    if (!baseId) continue;
    const baseScore = scoreMap.get(baseId);
    const variantScore = scoreMap.get(s.id);
    if (baseScore == null || variantScore == null) continue;
    const overfitGap = Math.round((baseScore - variantScore) * 100) / 100;
    entries.push({
      baseScenarioId: baseId,
      variantScenarioId: s.id,
      templateId: s.variantMeta?.templateId ?? null,
      seed: s.variantMeta?.seed ?? null,
      baseScore,
      variantScore,
      overfitGap,
      memorizationSignal: baseScore >= 90 && overfitGap >= 30,
    });
  }
  const flaggedCount = entries.filter((e) => e.memorizationSignal).length;
  const meanGap = entries.length > 0
    ? Math.round((entries.reduce((s, e) => s + e.overfitGap, 0) / entries.length) * 100) / 100
    : 0;
  return { totalPairs: entries.length, flaggedCount, meanGap, entries };
}
