import { snapshotHash } from './contracts/pack.js';

export interface PanelModel {
  configId: string; baseFamilyId: string; split: 'development' | 'holdout';
}
export type ModelPanelPolicy = 'five_base_user_20261022' | 'legacy_six_base';
/** Structural declared-family checks only; not independent training/review qualification. */
export function validateModelPanel(models: PanelModel[], policyId: ModelPanelPolicy = 'five_base_user_20261022') {
  if (!['five_base_user_20261022', 'legacy_six_base'].includes(policyId)) throw Error('MODEL_PANEL_POLICY');
  const targets = { configurations: 12, baseFamiliesAtLeast: policyId === 'legacy_six_base' ? 6 : 5,
    development: 8, heldout: 4 };
  if (models.length !== 12 || new Set(models.map(m => m.configId)).size !== models.length
    || models.some(m => !m.configId.trim() || !m.baseFamilyId.trim() || !['development', 'holdout'].includes(m.split)))
    throw Error('MODEL_PANEL_IDENTITIES');
  const families = new Set(models.map(m => m.baseFamilyId));
  if (families.size < targets.baseFamiliesAtLeast || models.filter(m => m.split === 'development').length !== 8 || models.filter(m => m.split === 'holdout').length !== 4)
    throw Error('MODEL_PANEL_COVERAGE');
  if ([...families].some(f => new Set(models.filter(m => m.baseFamilyId === f).map(m => m.split)).size > 1))
    throw Error('MODEL_FAMILY_SPLIT_LEAK');
  return { version: 2 as const, policyId, targets, modelHash: snapshotHash(models),
    hash: snapshotHash({ version: 2, policyId, targets, models }),
    formalQualified: false as const, independenceVerified: false as const,
    weights: models.map(m => ({ configId: m.configId,
    weight: 1 / families.size / models.filter(o => o.baseFamilyId === m.baseFamilyId).length })) };
}
export interface PilotUnit {
  sourceId: string; familyId: string; configId: string; baseFamilyId: string; attempt: number;
  generationIds: string[];
  completeSuccess: boolean | null;
  measured: boolean;
  httpCallIds: string[];
  toolCalls: number | null;
  /** Stable physical invocation evidence identities, not tool names or row numbers. */
  toolCallIds?: string[];
}
function groupUnits(rows: PilotUnit[], field: 'baseFamilyId' | 'configId' | 'familyId') {
  const groups = new Map<string, PilotUnit[]>();
  for (const row of rows) {
    const group = groups.get(row[field]);
    if (group) group.push(row);
    else groups.set(row[field], [row]);
  }
  return groups;
}

function claimEvidence(owners: Map<string, number>, ids: string[], unit: number) {
  for (const identity of ids) {
    const owner = owners.get(identity);
    if (owner === undefined) owners.set(identity, unit);
    else if (owner !== unit) throw Error('PILOT_EVIDENCE_UNIT_CONFLICT');
  }
}

/** The frozen source/config denominator is independent of HTTP/tool fan-out and repeated trials. */
export function summarizeCalibrationPilot(expected: { sourceId: string; configId: string }[], observations: PilotUnit[]) {
  if (!expected.length) throw Error('PILOT_EXPECTED_IDENTITIES');
  const units = new Map<string, Map<string, number>>();
  for (const [index, { configId, sourceId }] of expected.entries()) {
    let sources = units.get(configId);
    if (!sources) {
      sources = new Map();
      units.set(configId, sources);
    }
    if (sources.has(sourceId)) throw Error('PILOT_EXPECTED_IDENTITIES');
    sources.set(sourceId, index);
  }
  const attempts = new Map<number, Set<number>>();
  const modelFamilies = new Map<string, string>(), sourceFamilies = new Map<string, string>();
  const generationOwners = new Map<string, number>(), httpOwners = new Map<string, number>(), toolOwners = new Map<string, number>();
  const hasLegacy = observations.some(o => o.toolCallIds === undefined && o.toolCalls !== null && o.toolCalls > 0);
  const toolGenerations = new Map<string, boolean>(), toolRequests = new Map<string, boolean>();
  let overlap = false;
  for (const o of observations) {
    const unit = units.get(o.configId)?.get(o.sourceId);
    const seen = attempts.get(o.attempt);
    if (unit === undefined || seen?.has(unit) || !Number.isInteger(o.attempt) || o.attempt < 1
      || o.measured && typeof o.completeSuccess !== 'boolean' || !o.measured && o.completeSuccess !== null
      || !o.baseFamilyId || !o.familyId || (o.generationIds.length > 1 && new Set(o.generationIds).size !== o.generationIds.length)
      || (o.httpCallIds.length > 1 && new Set(o.httpCallIds).size !== o.httpCallIds.length)
      || o.toolCalls !== null && (!Number.isInteger(o.toolCalls) || o.toolCalls < 0)
      || o.toolCallIds !== undefined && (!Array.isArray(o.toolCallIds)
        || o.toolCallIds.some(id => typeof id !== 'string' || !id.trim())
        || new Set(o.toolCallIds).size !== o.toolCallIds.length || o.toolCalls !== o.toolCallIds.length)) throw Error('PILOT_OBSERVATION_INVALID');
    if (seen) seen.add(unit);
    else attempts.set(o.attempt, new Set([unit]));
    if (modelFamilies.has(o.configId) && modelFamilies.get(o.configId) !== o.baseFamilyId) throw Error('PILOT_MODEL_FAMILY_CONFLICT');
    if (sourceFamilies.has(o.sourceId) && sourceFamilies.get(o.sourceId) !== o.familyId) throw Error('PILOT_SOURCE_FAMILY_CONFLICT');
    modelFamilies.set(o.configId, o.baseFamilyId); sourceFamilies.set(o.sourceId, o.familyId);
    // Same-unit regrading/repetition can retain evidence; another denominator
    // unit cannot count that generation or HTTP request as its own observation.
    claimEvidence(generationOwners, o.generationIds, unit);
    claimEvidence(httpOwners, o.httpCallIds, unit);
    if (o.toolCallIds) claimEvidence(toolOwners, o.toolCallIds, unit);
    // Only positive counts can overlap. A repeated trace is ambiguous if either
    // record lacks physical tool IDs. Keep request and generation namespaces separate.
    if (hasLegacy && !overlap && o.toolCalls !== null && o.toolCalls > 0) {
      const legacy = o.toolCallIds === undefined;
      for (const [ids, traces] of [[o.generationIds, toolGenerations], [o.httpCallIds, toolRequests]] as const) {
        for (const identity of ids) {
          const priorLegacy = traces.get(identity);
          if (priorLegacy !== undefined && (priorLegacy || legacy)) overlap = true;
          traces.set(identity, legacy);
        }
      }
    }
  }
  const unknownToolCount = observations.some(o => o.toolCalls === null);
  const recordedToolCallCountSum = unknownToolCount ? null : observations.reduce((n, o) => n + o.toolCalls!, 0);
  const toolCalls = unknownToolCount || overlap ? null : toolOwners.size
    + observations.filter(o => o.toolCallIds === undefined).reduce((n, o) => n + o.toolCalls!, 0);
  const first = observations.filter(o => o.attempt === 1);
  const rows = first.filter(o => o.measured);
  // Do not average incomplete families and present the result as a complete calibrated panel.
  const complete = first.length === expected.length && rows.length === expected.length;
  const mean = (values: number[]) => values.reduce((n, v) => n + v, 0) / values.length;
  const rates = [...groupUnits(rows, 'baseFamilyId')].map(([baseFamilyId, rs]) => {
    const configurations = [...groupUnits(rs, 'configId')].map(([configId, configRows]) => {
      const sourceFamilyRates = [...groupUnits(configRows, 'familyId')].map(([familyId, members]) => {
        return { familyId, sources: members.length, successRate: mean(members.map(r => Number(r.completeSuccess))) };
      });
      return { configId, sourceFamilyRates, successRate: mean(sourceFamilyRates.map(f => f.successRate)) };
    });
    return { baseFamilyId, measured: rs.length, configurations, successRate: mean(configurations.map(c => c.successRate)) };
  });
  return { version: 3 as const, expectedUnits: expected.length, receivedFirstAttempts: first.length, measuredFirstAttempts: rows.length,
    missingUnits: expected.length - first.length, unmeasuredUnits: first.length - rows.length,
    complete, familyBalancedSuccess: complete ? rates.reduce((n, r) => n + r.successRate, 0) / rates.length : null,
    familyRates: rates, repeatAttempts: observations.length - first.length,
    uniqueGenerations: generationOwners.size,
    actualHttpCalls: httpOwners.size,
    toolCalls, recordedToolCallCountSum,
    toolCallAccounting: unknownToolCount ? 'unknown_count' as const : overlap ? 'unknown_overlapping_legacy_evidence' as const
      : 'deduplicated_explicit_ids_plus_disjoint_declared_counts' as const,
    toolIdentityQualification: 'declared_evidence_consistency_not_execution_authentication' as const,
    repetitionsPolicy: 'all_attempts_retained_first_attempt_primary_never_best',
    weighting: 'equal_base_families_then_configurations_then_source_families_then_sources' as const,
    identityQualification: 'declared_mapping_consistency_only_not_independent_provenance' as const,
    formalQualified: false as const,
    empiricalDifficulty: complete ? 'eligible_for_review_not_automatic_release' : 'unmeasured',
  };
}
