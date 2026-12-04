import { RetailFlatNativeSession, retailProtocolCondition, sequentialRetailRequest } from './retailWorkflowFlatNative.js';

/** Single future worker entry for all providers. No credentials, network or host expected values. */
export function retailProviderRequest<T extends Record<string, any>>(profile: 'qwen' | 'deepseek' | 'qwen36_35b', wire: T, session: RetailFlatNativeSession) {
  if ((profile === 'qwen' && wire.model !== 'qwen3.8-flash') || (profile === 'deepseek' && wire.model !== 'deepseek-flash')
    || typeof wire.model !== 'string' || !wire.model || !Array.isArray(wire.messages)) throw Error('FROZEN_PROVIDER_FIELDS_REQUIRED');
  return sequentialRetailRequest({ ...structuredClone(wire), tools: session.definitions() });
}

export interface RetailBusinessObservation {
  // Each hash is independently frozen before generation. Missing binding never silently matches.
  bindings: { source: string; input: string; grader: string; protocol: string; budget: string };
  normal: { state: string; score: number | null; strictPass: boolean | null;
    rows?: { id: string; result: string }[] };
  session: { protocolErrors: unknown[]; history: { role: string; content?: string }[] };
}

/** A descriptive business pair is a prerequisite, never proof of an internal cognitive cause. */
export function compareRetailBusiness(a: RetailBusinessObservation, b: RetailBusinessObservation) {
  const reasons: string[] = [];
  for (const key of ['source', 'input', 'grader', 'protocol', 'budget'] as const) {
    if (!a.bindings[key] || !b.bindings[key] || a.bindings[key] !== b.bindings[key]) reasons.push('UNMATCHED_' + key.toUpperCase());
  }
  if (a.bindings.protocol !== retailProtocolCondition || b.bindings.protocol !== retailProtocolCondition) reasons.push('UNSUPPORTED_PROTOCOL_CONDITION');
  for (const [name, row] of [['A', a], ['B', b]] as const) {
    if (row.normal.state !== 'normal_scored' || !Number.isFinite(row.normal.score) || typeof row.normal.strictPass !== 'boolean') reasons.push(name + '_RESULT_UNKNOWN');
    if (row.session.protocolErrors.length) reasons.push(name + '_PROTOCOL_CONFOUNDED');
    for (const m of row.session.history) {
      if (m.role !== 'tool') continue;
      try {
        const result = JSON.parse(m.content ?? '');
        if (result?.failureLayer === 'environment' || result?.error === 'HOST_RUNTIME_ERROR') reasons.push(name + '_ENVIRONMENT_CONFOUNDED');
      } catch { reasons.push(name + '_TOOL_RECEIPT_UNKNOWN'); }
    }
    if (!row.normal.rows?.length || row.normal.rows.some(r => !['pass', 'fail'].includes(r.result))
      || new Set(row.normal.rows.map(r => r.id)).size !== row.normal.rows.length) reasons.push(name + '_REQUIREMENTS_UNKNOWN');
  }
  const ar = new Map(a.normal.rows?.map(r => [r.id, r.result]));
  const br = new Map(b.normal.rows?.map(r => [r.id, r.result]));
  if (ar.size !== br.size || [...ar.keys()].some(k => !br.has(k))) reasons.push('UNMATCHED_REQUIREMENTS');
  const eligible = reasons.length === 0;
  return { state: eligible ? 'descriptive_business_pair' : 'business_inference_withheld', reasons: [...new Set(reasons)],
    observedScores: [a.normal.score, b.normal.score],
    businessNetDifference: eligible ? a.normal.score! - b.normal.score! : null,
    requirementDifferences: eligible ? [...ar].filter(([id, result]) => br.get(id) !== result).map(([id, aResult]) => ({ id, aResult, bResult: br.get(id) })) : [],
    cognitiveCauseProven: false, formalDiscriminationPassed: false };
}
