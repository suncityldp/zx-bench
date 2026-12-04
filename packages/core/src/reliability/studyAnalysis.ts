import type { ReliabilityStudyTask, Scenario } from '@zxbench/types';
import { snapshotHash } from '../contracts/pack.js';
import { extractAnswerLine, canonicalDecimal } from '../evaluators/exactAnswerLine.js';
import { rankedSignalRisks } from './metrics.js';

/** Explicit units/field names come from the frozen public answer contract, never a Judge. */
export function normalizeStudyAnswer(answer: string, scenario: Scenario): string {
  if (['json_atomic_fields', 'structured_contract', 'schema_compliance'].includes(scenario.grader)) return `json:${snapshotHash(JSON.parse(answer))}`;
  const final = extractAnswerLine(answer);
  if (final === null) throw Error('STUDY_ANSWER_LINE_MISSING');
  const req = scenario.requirements as { answerFields?: Array<{ label: string }> };
  const clean = final.normalize('NFKC').replace(/\s/g, '').replace(/[，；;、]/g, ',');
  if (req.answerFields?.length) {
    const fields = req.answerFields.map(field => {
      const label = field.label.normalize('NFKC').replace(/\s/g, '');
      const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const match = clean.match(new RegExp(`(?:^|,)${escaped}[:=]?([+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+))(?:元)?(?=,|$)`));
      if (!match) throw Error('STUDY_MATH_FIELD_NOT_NORMALIZABLE');
      const numeric = canonicalDecimal(match[1]); if (numeric === null) throw Error('STUDY_MATH_FIELD_NOT_NORMALIZABLE');
      return [label, numeric];
    });
    return `math-fields:${JSON.stringify(fields)}`;
  }
  const numeric = canonicalDecimal(clean.replace(/元$/, ''));
  if (numeric === null) throw Error('STUDY_MATH_NOT_NORMALIZABLE');
  return `decimal:${numeric}`;
}
function tryNormalize(answer: string, scenario: Scenario): { key: string; normalized: boolean } {
  try { return { key: normalizeStudyAnswer(answer, scenario), normalized: true }; }
  catch (error) {
    if (!(error instanceof SyntaxError) && !(error instanceof Error && /^STUDY_/.test(error.message))) throw error;
    return { key: `unparsed-bytes:${snapshotHash(answer)}`, normalized: false };
  }
}
export function studyAuxiliarySignals(original: string, auxiliary: readonly string[], scenario: Scenario) {
  if (auxiliary.length !== 5) throw Error('STUDY_K5_REQUIRED');
  const target = tryNormalize(original, scenario), values = auxiliary.map(a => tryNormalize(a, scenario));
  const groups = new Map<string, number>(); for (const v of values) groups.set(v.key, (groups.get(v.key) ?? 0) + 1);
  const normalizedCount = values.filter(v => v.normalized).length;
  return { originalAnswerAgreement: target.normalized && normalizedCount === 5 ? values.filter(v => v.key === target.key).length / 5 : null,
    modalShare: Math.max(...groups.values()) / 5, normalizedAnswerEntropy: -[...groups.values()].reduce((s, n) => s + n / 5 * Math.log(n / 5), 0),
    grouping: 'declared_numeric_or_json_values; unparsed outputs grouped only by exact bytes',
    normalizedCount, originalNormalized: target.normalized, auxiliaryCount: 5, originalIncludedInAuxiliary: false,
    groupCounts: [...groups].map(([key, count]) => ({ key, count })), correctnessProbability: null };
}
export function compareStudySignals(rows: Array<{ id: string; motherId: string; y: 0 | 1 | null; p: number | null;
  signals: ReturnType<typeof studyAuxiliarySignals> | null }>) {
  const common = rows.filter(r => r.y !== null && r.p !== null && r.signals?.originalAnswerAgreement !== null && r.signals !== null && r.signals.normalizedCount === 5 && r.signals.originalNormalized);
  const risk = (score: (r: typeof common[number]) => number) => rankedSignalRisks(common.map(r => ({ score: score(r), y: r.y as 0 | 1 })));
  return { eligibleCount: rows.length, commonValidCount: common.length, motherCount: new Set(common.map(r => r.motherId)).size,
    commonIds: common.map(r => r.id), excludedIds: rows.filter(r => !common.includes(r)).map(r => r.id),
    selfReport: risk(r => r.p!), originalAgreement: risk(r => r.signals!.originalAnswerAgreement!),
    negativeNormalizedEntropy: risk(r => -r.signals!.normalizedAnswerEntropy),
    scoreMeaning: 'Auxiliary scores are ranking signals only; no Brier or calibration error is reported for them',
    entropyRankingTransform: '-normalized_answer_entropy; ranking score, not a probability', interval: null,
    intervalReason: 'Small bounded pilot; no population interval asserted' };
}
export function validateStudyPartitions(tasks: readonly ReliabilityStudyTask[]) {
  if (!tasks.length || new Set(tasks.map(t => t.scenario.id)).size !== tasks.length) throw Error('STUDY_TASK_IDENTITIES');
  const splits = new Map<string, string>();
  for (const task of tasks) {
    const existing = splits.get(task.motherId);
    if (existing && existing !== task.split) throw Error('STUDY_MOTHER_PARTITION_LEAKAGE');
    splits.set(task.motherId, task.split);
  }
  if (!tasks.some(t => t.split === 'fit') || !tasks.some(t => t.split === 'holdout')) throw Error('STUDY_FIT_AND_HOLDOUT_REQUIRED');
}
