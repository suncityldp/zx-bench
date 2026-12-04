// Browser-only projection: original answers/provenance are never rendered as HTML.
import { projectAuditRunConditions } from './familyAuditRunConditions';
export function parseFamilyAuditView(value: unknown) {
  const r = value as any;
  if (!r || !/^family-paired-discrimination-v1(?:\.1)?$/.test(r.version) || typeof r.plan?.left !== 'string' || typeof r.plan?.right !== 'string' || !Array.isArray(r.items) || r.items.length > 10000) throw Error('不支持的审计报告格式');
  const number = (v: unknown) => { if (v === null) return null; if (typeof v !== 'number' || !Number.isFinite(v)) throw Error('报告包含无效数值'); return v; };
  const summary = (s: any) => {
    if (!s || !Number.isInteger(s.plannedItems) || !Number.isInteger(s.pairedItems) || s.plannedItems < 0 || s.pairedItems < 0 || s.pairedItems > s.plannedItems || !Number.isInteger(s.familyCount) || s.familyCount < 0) throw Error('报告分母无效');
    return { plannedItems: s.plannedItems as number, pairedItems: s.pairedItems as number, familyCount: s.familyCount as number,
      itemMeanDelta: number(s.itemMeanDelta), discordanceRate: number(s.discordanceRate), netWinRate: number(s.netWinRate),
      leftOnlySuccess: number(s.leftOnlySuccess), rightOnlySuccess: number(s.rightOnlySuccess), bothSuccess: number(s.bothSuccess), bothFailure: number(s.bothFailure) };
  };
  const strings = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  const diagnosticRows: { key: string; question: string; model: string; runId: string; state: string; score: number | null; strictPass: boolean | null; categories: string[]; substantive: boolean | null; available: boolean; verdictKind: string; reasons: string[]; receipt: string; attributionLimit: { explanation: string; requirements: string[]; alternatives: string[]; receipt: string } | null }[] = [];
  const historyRows: { key: string; question: string; model: string; state: string; score: number | null; reason: string; evidence: string }[] = [];
  const recorded = r.recordedErrorSummary;
  const recordedErrorSummary = recorded ? {
    plannedItems: number(recorded.plannedItems), evidencePairedItems: number(recorded.evidencePairedItems),
    recordedErrorDifferenceItems: number(recorded.recordedErrorDifferenceItems), noRecordedErrorDifferenceItems: number(recorded.noRecordedErrorDifferenceItems),
    unmeasuredItems: number(recorded.unmeasuredItems), declaredRelatedGroups: number(recorded.declaredRelatedGroups),
  } : null;
  if (recordedErrorSummary) {
    const s = recordedErrorSummary;
    if (Object.values(s).some(v => v === null || !Number.isInteger(v) || v < 0)
      || s.plannedItems !== r.items.length || s.evidencePairedItems! + s.unmeasuredItems! !== s.plannedItems
      || s.recordedErrorDifferenceItems! + s.noRecordedErrorDifferenceItems! !== s.evidencePairedItems
      || s.declaredRelatedGroups! > s.evidencePairedItems!) throw Error('实质错误对照分母无效');
  }
  return { version: r.version as string, left: r.plan.left as string, right: r.plan.right as string, diagnosticRows, historyRows,
    runConditions: projectAuditRunConditions(r),
    recordedErrorSummary,
    strict: summary(r.summary), observed: r.observedSummary ? summary(r.observedSummary) : null, configured: r.configurationSummary ? summary(r.configurationSummary) : null,
    conclusion: typeof r.conclusion === 'string' ? r.conclusion : 'unknown',
    interval: r.bootstrap?.interval ? { low: number(r.bootstrap.interval.low), high: number(r.bootstrap.interval.high) } : null,
    reasons: strings(r.reasons), limitations: strings(r.limitations), failures: Object.entries(r.failures ?? {}).map(([reason, count]) => ({ reason, count: number(count) })),
    items: (r.items as unknown[]).map((value, index) => {
      const x = value as any;
      if (!x || typeof x.questionId !== 'string' || !x.left || !x.right) throw Error('报告题目记录无效');
      for (const side of ['left', 'right']) for (const d of Array.isArray(x.errorDiagnostics?.[side]) ? x.errorDiagnostics[side] : []) {
        if (typeof d?.runId !== 'string' || typeof d.modelId !== 'string') continue;
        const limit = d.attributionLimit;
        const boundLimit = d.attributionLimitState === 'bound_limit_recorded' && limit?.independentMeaningErrorEstablished === false
          && typeof limit.explanation === 'string' && limit.explanation.trim()
          && ['answerSha256','publicTaskSha256','publicEvaluationSha256','catalogSha256'].every(k => /^[a-f0-9]{64}$/i.test(limit.binding?.[k] ?? '') && limit.binding[k] === d.binding?.[k])
          && typeof limit.receipt?.path === 'string' && /^[a-f0-9]{64}$/i.test(limit.receipt?.sha256 ?? '')
          && Array.isArray(limit.affectedRequirementIds) && limit.affectedRequirementIds.length > 0
          && Array.isArray(d.requirements) && Array.isArray(limit.alternativeExplanations) && limit.alternativeExplanations.length > 0
          && limit.alternativeExplanations.every((a: unknown) => ['numeric_error_propagation','shared_error_propagation','group_weight_amplification','other_unresolved_cause'].includes(a as string))
          && limit.affectedRequirementIds.every((id: unknown) => typeof id === 'string' && d.requirements?.some((f: any) => f.id === id));
        diagnosticRows.push({ key: `${index}:${side}:${d.runId}`, question: x.questionId, model: d.modelId, runId: d.runId,
          state: typeof d.state === 'string' ? d.state : 'unknown', score: number(d.score), strictPass: typeof d.strictPass === 'boolean' ? d.strictPass : null,
          categories: strings(d.failureCategories), substantive: typeof d.recordedSubstantiveError === 'boolean' ? d.recordedSubstantiveError : typeof d.recordedRepresentationOrConditionError === 'boolean' ? d.recordedRepresentationOrConditionError : null,
          available: (d.requirementReviewAvailable ?? d.exactTextReviewAvailable) === true,
          verdictKind: d.verdictKind === 'objective_requirement_check' ? '客观要求检查' : d.exactTextReviewAvailable === true ? '确切文本评审' : '未提供',
          reasons: Array.isArray(d.requirements) ? d.requirements.filter((f: any) => f?.verdict === false && typeof f.reason === 'string').map((f: any) => `${f.id}: ${f.reason}`) : [],
          receipt: typeof d.receipt?.path === 'string' ? d.receipt.path : '',
          attributionLimit: boundLimit ? { explanation: limit.explanation, requirements: strings(limit.affectedRequirementIds), alternatives: strings(limit.alternativeExplanations), receipt: limit.receipt.path } : null });
      }
      for (const h of Array.isArray(x.linkedHistoricalOutcomes) ? x.linkedHistoricalOutcomes : []) {
        if (typeof h?.runId !== 'string' || typeof h.modelId !== 'string') continue;
        historyRows.push({ key: `${index}:${h.runId}`, question: x.questionId, model: h.modelId, state: typeof h.state === 'string' ? h.state : 'unknown', score: number(h.score), reason: typeof h.reason === 'string' ? h.reason : '', evidence: typeof h.evidence?.path === 'string' ? h.evidence.path : '' });
      }
      return { key: index, id: x.questionId as string, version: typeof x.questionVersion === 'string' ? x.questionVersion : '未知', family: typeof x.familyId === 'string' ? x.familyId : '未知',
        scorer: [x.scorer?.id, x.scorer?.version].filter((v: unknown) => typeof v === 'string').join('@'),
        left: number(x.left.meanScore), right: number(x.right.meanScore), observed: x.observedPair === true, configured: x.configurationPair === true, strict: x.paired === true,
        recordedErrorDifference: typeof x.recordedErrorComparison?.recordedErrorPatternDiffers === 'boolean' ? x.recordedErrorComparison.recordedErrorPatternDiffers as boolean : null,
        exclusions: strings(x.exclusions), configurationExclusions: strings(x.configurationExclusions) };
    }),
  };
}
