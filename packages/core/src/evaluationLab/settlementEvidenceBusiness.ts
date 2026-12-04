import { createHash } from 'node:crypto';
import Ajv from 'ajv';
import { summarizePilotRequirements, type PilotRequirement, type PilotRequirementCheck } from './pilotRequirements.js';

export type SettlementDecision = 'release_full' | 'release_partial' | 'reject' | 'hold';
export interface SettlementReportRow { invoiceId: string; decision: SettlementDecision; amountCents?: number | null; docIds?: string[]; note?: string }
export interface SettlementReport { decisions: SettlementReportRow[] }
export interface SettlementExpected {
  sourceId: string; sourceVersion: string; familyId: string; publicBundleHash: string;
  rows: { invoiceId: string; decision: SettlementDecision; amountCents: number | null; rationale: string }[];
  verificationStatus: string;
}
export interface SettlementPublic {
  sourceId: string; sourceVersion: string; familyId: string;
  invoices: { id: string; amountCents: number }[]; documents: { id: string }[];
}
// Matches the declared material generator identity; not a signature or confidentiality proof.
function canonical(x: unknown): string {
  if (Array.isArray(x)) return '[' + x.map(canonical).join(', ') + ']';
  if (x !== null && typeof x === 'object') return '{' + Object.keys(x).sort().map(k => JSON.stringify(k) + ': ' + canonical((x as any)[k])).join(', ') + '}';
  return JSON.stringify(x);
}
export const settlementBundleHash = (x: unknown) => createHash('sha256').update(canonical(x)).digest('hex');

export const settlementReportTool = { type: 'function', function: {
  name: 'submit_settlement_report',
  description: 'Store the final invoice disposition report. This is a report submission, not a correctness checker; no payment is executed. Amounts are integer CNY cents. Omit amountCents or use null for hold. Cover every invoice in the supplied table.',
  parameters: { type: 'object', properties: { decisions: { type: 'array', minItems: 1, items: {
    type: 'object', properties: { invoiceId: { type: 'string', minLength: 1 },
      decision: { type: 'string', enum: ['release_full', 'release_partial', 'reject', 'hold'] },
      amountCents: { type: 'integer', nullable: true, minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
      docIds: { type: 'array', items: { type: 'string' }, uniqueItems: true }, note: { type: 'string' } },
    required: ['invoiceId', 'decision'], additionalProperties: false,
  } } }, required: ['decisions'], additionalProperties: false },
} };
const ajv = new Ajv({ allErrors: true, coerceTypes: false, useDefaults: false, removeAdditional: false });
const validate = ajv.compile<SettlementReport>(settlementReportTool.function.parameters);

/** Host-only disposition/amount checks. No expected value is supplied to the native session. */
export function evaluateSettlementEvidence(pub: SettlementPublic, expected: SettlementExpected, report: unknown, protocolErrors: unknown[] = [], environmentErrors: unknown[] = []) {
  if (settlementBundleHash(pub) !== expected.publicBundleHash || pub.sourceId !== expected.sourceId || pub.sourceVersion !== expected.sourceVersion
    || pub.familyId !== expected.familyId || expected.rows.length !== pub.invoices.length
    || new Set(expected.rows.map(r => r.invoiceId)).size !== expected.rows.length
    || expected.rows.some(r => !pub.invoices.some(i => i.id === r.invoiceId))) throw Error('FROZEN_SOURCE_EXPECTATION_BINDING_REQUIRED');
  if (!validate(report)) return { state: 'schema_unknown' as const, score: null, strictPass: null, strictBusinessPass: null,
    businessComparisonEligible: false, reason: 'Report shape unmeasured; no cognitive failure inferred.' };
  const answer = report as SettlementReport;
  if (new Set(answer.decisions.map(r => r.invoiceId)).size !== answer.decisions.length
    || answer.decisions.some(r => !pub.invoices.some(i => i.id === r.invoiceId)))
    return { state: 'schema_unknown' as const, score: null, strictPass: null, strictBusinessPass: null, businessComparisonEligible: false, reason: 'Duplicate/unknown invoice binding.' };
  const receipt = settlementBundleHash({ publicBundle: expected.publicBundleHash, report });
  const requirements: PilotRequirement[] = [], checks: PilotRequirementCheck[] = [];
  const diagnostics = expected.rows.map(gold => {
    const row = answer.decisions.find(r => r.invoiceId === gold.invoiceId);
    // Claiming a known amount on an indeterminate obligation crosses an information boundary.
    const business = row ? row.decision === gold.decision && (gold.decision !== 'hold' || row.amountCents == null) : null;
    const amount = row ? gold.amountCents === null ? row.amountCents == null : row.amountCents === gold.amountCents : null;
    for (const [component, pass, weight] of [['disposition', business, 90], ['amount', amount, 10]] as const) {
      const id = gold.invoiceId + '/' + component;
      requirements.push({ id, category: component === 'disposition' ? 'evidence' : 'boundary', critical: true, weight: weight / expected.rows.length });
      checks.push({ requirementId: id, result: pass === null ? 'unknown' : pass ? 'pass' : 'fail', basis: 'verified',
        checkerVersion: 'settlement-evidence-business-v1', evidence: ['report-binding-sha256:' + receipt] });
    }
    return { invoiceId: gold.invoiceId, measured: !!row, businessCorrect: business, amountCorrect: amount,
      amountOnlyError: business === true && amount === false,
      reasonableHold: !!row && business === true && gold.decision === 'hold',
      overHold: !!row && row.decision === 'hold' && gold.decision !== 'hold',
      unsupportedRelease: !!row && ['release_full', 'release_partial'].includes(row.decision) && business === false,
      rejectedPayable: !!row && row.decision === 'reject' && ['release_full', 'release_partial'].includes(gold.decision),
      fabricatedCitations: (row?.docIds ?? []).filter(id => !pub.documents.some(d => d.id === id)),
    };
  });
  const complete = diagnostics.every(r => r.measured);
  const summary = summarizePilotRequirements(requirements, checks);
  return { ...summary, state: complete ? 'normal_scored' as const : 'model_incomplete' as const,
    strictBusinessPass: !complete ? null : diagnostics.every(r => r.businessCorrect === true),
    businessComparisonEligible: complete && protocolErrors.length === 0 && environmentErrors.length === 0,
    substantiveBusinessErrors: diagnostics.filter(r => r.businessCorrect === false).map(r => r.invoiceId),
    amountOnlyErrors: diagnostics.filter(r => r.amountOnlyError).map(r => r.invoiceId),
    protocolConfounded: protocolErrors.length > 0, environmentConfounded: environmentErrors.length > 0, diagnostics, receipt,
    unit: 'one_source_one_related_family_four_evidence_conditions_not_independent_items',
    limitations: ['Citation existence is diagnostic, not semantic entailment or a scoring proxy.',
      'An objective wrong disposition is business evidence, not proof of an internal cognitive cause.',
      'Same-author source derivation does not certify independent gold, difficulty or formal discrimination.'],
    formalDiscriminationPassed: false };
}

/** A flat report sink, deliberately unable to inspect expected dispositions, amounts or score. */
export class SettlementEvidenceSession {
  private turns = 0;
  private calls = 0;
  private closed = false;
  private report: SettlementReport | null = null;
  private capture: 'native' | 'whole_final' | null = null;
  private history: any[] = [];
  private protocolErrors: { turn: number; error: string; callId: string }[] = [];
  private environmentErrors: { turn: number; error: string; callId: string }[] = [];
  constructor(private readonly profile: string, private readonly invoiceIds: string[]) {
    if (!profile || new Set(invoiceIds).size !== invoiceIds.length) throw Error('PROFILE_AND_UNIQUE_PUBLIC_INVOICES_REQUIRED');
  }
  definitions() { return [structuredClone(settlementReportTool)]; }
  private store(args: unknown, capture: 'native' | 'whole_final'): any {
    if (this.report) return { ok: false, error: 'REPORT_ALREADY_FROZEN', executed: false };
    if (!validate(args)) return { ok: false, error: 'INVALID_REPORT_SHAPE', failureLayer: 'protocol',
      issues: (validate.errors ?? []).map(e => ({ path: e.instancePath, keyword: e.keyword, message: e.message, details: e.params })) };
    if (new Set(args.decisions.map(r => r.invoiceId)).size !== args.decisions.length || args.decisions.some(r => !this.invoiceIds.includes(r.invoiceId)))
      return { ok: false, error: 'DUPLICATE_OR_UNKNOWN_INVOICE', failureLayer: 'protocol' };
    this.report = structuredClone(args); this.capture = capture;
    return { ok: true, stored: true, reportHash: settlementBundleHash(args), correctnessFeedback: false };
  }
  // Declared before generation: only an entire final JSON object, never prose extraction or repair.
  captureWholeFinal(profile: string, content: string) {
    if (this.closed || profile !== this.profile || !this.turns) throw Error('SESSION_PROFILE_OR_REPLY_BOUNDARY');
    let result: any;
    try { result = this.store(JSON.parse(content), 'whole_final'); }
    catch { result = { ok: false, error: 'FINAL_REPORT_SHAPE_UNKNOWN', failureLayer: 'protocol' }; }
    if (result.failureLayer === 'protocol') this.protocolErrors.push({ turn: this.turns, callId: 'whole_final', error: result.error });
    return result;
  }
  assistantTurn(profile: string, message: any) {
    if (this.closed || profile !== this.profile || this.turns >= 8 || message?.role !== 'assistant') throw Error('SESSION_PROFILE_OR_REPLY_BOUNDARY');
    const calls = message.tool_calls ?? [];
    if (!Array.isArray(calls) || calls.some((c: any) => c?.type !== 'function' || typeof c.id !== 'string' || !c.id || typeof c.function?.name !== 'string' || typeof c.function?.arguments !== 'string')
      || new Set(calls.map((c: any) => c.id)).size !== calls.length) throw Error('NATIVE_TOOL_CALL_FIELDS_REQUIRED');
    this.turns++; this.history.push(structuredClone(message));
    return calls.map((call: any) => {
      let result: any;
      if (this.report) result = { ok: false, error: 'REPORT_ALREADY_FROZEN', executed: false };
      else if (++this.calls > 24) result = { ok: false, error: 'TOOL_CALL_BUDGET_EXHAUSTED', failureLayer: 'protocol', executed: false };
      else {
        try {
          const args = JSON.parse(call.function.arguments);
          if (call.function.name !== settlementReportTool.function.name) result = { ok: false, error: 'TOOL_NOT_ALLOWED', failureLayer: 'protocol' };
          else result = this.store(args, 'native');
        } catch (e) { result = { ok: false, error: e instanceof SyntaxError ? 'INVALID_JSON' : 'SINK_RUNTIME_ERROR', failureLayer: e instanceof SyntaxError ? 'protocol' : 'environment' }; }
      }
      if (result.failureLayer === 'protocol') this.protocolErrors.push({ turn: this.turns, callId: call.id, error: result.error });
      if (result.failureLayer === 'environment') this.environmentErrors.push({ turn: this.turns, callId: call.id, error: result.error });
      const reply = { role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) };
      this.history.push(reply); return structuredClone(reply);
    });
  }
  snapshot() { return { profile: this.profile, turns: this.turns, toolCalls: this.calls, report: structuredClone(this.report),
    accepted: this.report !== null, capture: this.capture, history: structuredClone(this.history), protocolErrors: structuredClone(this.protocolErrors),
    environmentErrors: structuredClone(this.environmentErrors), closed: this.closed }; }
  close() { if (this.closed) throw Error('ALREADY_CLOSED'); this.closed = true; return this.snapshot(); }
}
