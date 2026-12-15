import type { EvaluationAudit } from '@zxbench/types';
import { summarizeCriteria } from './audit.js';
import { worldCapabilityFailure } from './scoring.js';

import { referenceAnswerWarnings } from './referenceAnswerReview.js';
import { extractPrimaryCommand } from './evaluators/cliCommand.js';
import {inspectMeasurement} from './report/measurement.js';
/** Diagnose saved rows, not stale in-memory attempts or display metadata. */
export interface QualityRow {
  scenarioId?: string;
  scenarioVersion?: string;
  graderVersion?: string;
  totalScore: number;
  judgeScore: number | null;
  modelOutput: string | null;
  outputMetadata: string | null;
  deterministicScore: number | null;
  environmentError?: boolean | null;
  evidence?: string | null;
  scoreHistory?: string | null;
  runCount?: number | null;
  finalJudge?: string | null;
}

export function analyzeRunQuality(results: QualityRow[], totalScenarios: number) {
  const audits = results.map(r => {
    try { return JSON.parse(r.outputMetadata || '{}').evaluationAudit as EvaluationAudit | undefined; }
    catch { return undefined; }
  });
  const samples = results.flatMap((r, i) => {
    if (r.environmentError) return [];
    const audit = audits[i];
    return audit?.attempts ? audit.attempts.filter(a => !a.environmentError).map(a => summarizeCriteria(a.criterionResults))
      : [summarizeCriteria(audit?.criterionResults)];
  });
  const measuredSamples = samples.filter(s => s.total > 0);
  const criteriaMeasured = samples.reduce((n, s) => n + s.measured, 0);
  const criteriaPassed = samples.reduce((n, s) => n + s.passed, 0);
  const constraintMetrics = {
    samples: samples.length, scoredSamples: measuredSamples.length,
    strictPassRate: measuredSamples.length ? measuredSamples.filter(s => s.strictPass).length / measuredSamples.length : null,
    constraintAccuracy: criteriaMeasured ? criteriaPassed / criteriaMeasured : null,
    criticalFailures: samples.filter(s => s.criticalPass === false).length,
    unmeasuredCriteria: samples.reduce((n, s) => n + s.total - s.measured, 0),
    unscoredSamples: samples.length - measuredSamples.length,
  };
  const contracts = results.flatMap((r,i) => {
    const audit = audits[i];
    if (audit?.attempts) return audit.attempts.flatMap(a =>
      !a.environmentError && a.structuredContractMetrics ? [a.structuredContractMetrics] : []);
    const metrics = audit?.structuredContractMetrics;
    return !r.environmentError && metrics ? [metrics] : [];
  });
  const families = [...new Set(contracts.map(m=>m.family))];
  const rate = (key:'syntaxValid'|'schemaValid'|'contentValid'|'complete') => {
    const measured = contracts.filter(m=>m[key] !== null);
    return measured.length ? measured.filter(m=>m[key]).length / measured.length : null;
  };
  const structuredContracts = {
    scoredSamples:contracts.length,
    unavailableSamples:results.reduce((n,r,i)=>{
      if (!r.graderVersion?.startsWith('structured_contract@')) return n;
      const audit=audits[i];
      return n+(audit?.attempts ? audit.attempts.filter(a=>a.environmentError || !a.structuredContractMetrics).length
        : Number(r.environmentError || !audit?.structuredContractMetrics));
    },0),
    rawFormatRate:rate('syntaxValid'),
    rawJsonRate:(()=>{const json=contracts.filter(m=>!m.format||m.format==='json');return json.length?json.filter(m=>m.syntaxValid).length/json.length:null;})(),
    schemaRate:rate('schemaValid'), contentRate:rate('contentValid'),
    completeRate:rate('complete'),
    familyMacroRate:families.length ? families.reduce((sum,family)=>{
      const rows=contracts.filter(m=>m.family===family);
      return sum+rows.filter(m=>m.complete).length/rows.length;
    },0)/families.length : null,
  };
  const benchmarkDefects = results.filter(r => {
    try { const m=JSON.parse(r.outputMetadata || '{}');return [m.mathRevision,m.toolRevision,m.programRevision,m.safetyRevision].some(v=>v?.disposition === 'excluded_defective_question'); } catch { return false; }
  });
  const runtimeEnvironmentErrors = results.filter(r => r.environmentError && !benchmarkDefects.includes(r));
  const valid = results.filter(r => !r.environmentError);
  const issues: string[] = [];
  const referenceIssues = referenceAnswerWarnings(results);
  issues.push(...referenceIssues);
  const protocolFailures = valid.filter(r => ['protocol_error','no_action'].includes(worldCapabilityFailure(r)??''));
  const turnLimits = valid.filter(r => worldCapabilityFailure(r) === 'turn_limit');
  const empty = valid.filter(r => !r.modelOutput?.trim() && !worldCapabilityFailure(r));
  const judgeZero = valid.filter(r => r.judgeScore === 0);
  const failed = valid.filter(r => {
    try {
      const audit = JSON.parse(r.outputMetadata || '{}').evaluationAudit as EvaluationAudit | undefined;
      return (JSON.parse(r.evidence || '[]') as string[]).some(e => /^(JUDGE_FAILED|JUDGE_ENSEMBLE_PARTIAL):/.test(e)) ||
        !!audit?.attempts?.some(a => a.evidence.some(e => /^(JUDGE_FAILED|JUDGE_ENSEMBLE_PARTIAL):/.test(e)));
    }
    catch { return false; }
  });
  const length = valid.filter(r => {
    try { const m = JSON.parse(r.outputMetadata || '{}'); return m.finishReason === 'length' || m.truncated || (m.incomplete && !worldCapabilityFailure(r)); }
    catch { return false; }
  });
  // Progressive batch parts are intentionally deterministic-only; a zero is a
  // measured wrong answer, not evidence that grading failed to participate.
  const zeroDet = valid.filter(r => r.deterministicScore === 0 && r.judgeScore === null
    && inspectMeasurement({...r,scenarioId:r.scenarioId??'unknown'}).state!=='invalid_submission'
    && !r.graderVersion?.startsWith('ultra_batch_part@')
    && !r.graderVersion?.startsWith('go_iter17@') && !r.graderVersion?.startsWith('go_six@') && !r.graderVersion?.startsWith('go_freeboard@')
    && !r.graderVersion?.startsWith('structured_contract@'));
  const partialRepeats = valid.filter(r => {
    try { return (JSON.parse(r.evidence || '[]') as string[]).some(e => e.startsWith('CANDIDATE_REPEATS_PARTIAL:')); }
    catch { return false; }
  });
  const parserFalseNegatives = valid.filter(r => {
    if (!r.graderVersion?.startsWith('cli_command@')) return false;
    try {
      return (JSON.parse(r.evidence || '[]') as string[])
        .some(e => e.startsWith('No executable shell command found'))
        && !!extractPrimaryCommand(r.modelOutput || '', true);
    } catch { return false; }
  });
  const scoreIntegrityFailures = valid.filter(r => {
    if (!Number.isFinite(r.totalScore) || r.totalScore < 0 || r.totalScore > 100
      || r.judgeScore != null && !r.finalJudge) return true;
    if (r.runCount !== 1 || !r.scoreHistory) return false;
    try {
      const history = JSON.parse(r.scoreHistory);
      if (!Array.isArray(history)) return true;
      const measured = inspectMeasurement({ ...r, scenarioId: r.scenarioId ?? 'unknown' }).measured;
      if (!measured && history.length === 0) return false;
      return history.length !== 1 || typeof history[0] !== 'number'
        || !Number.isFinite(history[0]) || Math.abs(history[0] - r.totalScore) > 1e-6;
    } catch { return true; }
  });
  const executionJudgeConflicts = valid.filter(r => {
    try { return (JSON.parse(r.evidence || '[]') as string[]).some(e => e.startsWith('JUDGE_EXECUTION_CONFLICT:')); }
    catch { return false; }
  });
  const unresolvedCliDisagreements = valid.filter(r => {
    try {
      const evidence = JSON.parse(r.evidence || '[]') as string[];
      return evidence.some(e => e.startsWith('CLI_LEXICAL_JUDGE_CONFLICT:'))
        && !evidence.some(e => e.startsWith('CLI_SEMANTIC_REVIEW:'));
    } catch { return false; }
  });
  if (partialRepeats.length) issues.push(`候选重复作答未完成: ${partialRepeats.length} 题`);
  if (parserFalseNegatives.length) issues.push(`评分器解析漏判: ${parserFalseNegatives.length} 题 — ${parserFalseNegatives.map(r => r.scenarioId || 'unknown').slice(0, 10).join(', ')}`);
  if (scoreIntegrityFailures.length) issues.push(`分数/判分记录不一致: ${scoreIntegrityFailures.length} 题 — ${scoreIntegrityFailures.map(r => r.scenarioId || 'unknown').slice(0, 10).join(', ')}`);
  if (executionJudgeConflicts.length) issues.push(`Judge 与已验证执行结果冲突: ${executionJudgeConflicts.length} 题`);
  if (unresolvedCliDisagreements.length) issues.push(`CLI 规则与 Judge 分歧未复核: ${unresolvedCliDisagreements.length} 题`);
  if (results.length !== totalScenarios) issues.push(`结果覆盖: ${results.length}/${totalScenarios}`);
  if (runtimeEnvironmentErrors.length) issues.push(`环境故障隔离: ${runtimeEnvironmentErrors.length} 题`);
  if (benchmarkDefects.length) issues.push(`旧题设计缺陷: ${benchmarkDefects.length} 项，已统一排除综合分`);
  if (empty.length) issues.push(`空输出: ${empty.length}/${valid.length} 题`);
  if (protocolFailures.length) issues.push(`工具调用协议失败: ${protocolFailures.length} 题（按任务失败计分）`);
  if (turnLimits.length) issues.push(`工具交互轮数耗尽: ${turnLimits.length} 题（保留实际执行得分）`);
  if (judgeZero.length) issues.push(`Judge 0 分: ${judgeZero.length} 题`);
  if (failed.length) issues.push(`Judge 失败降级: ${failed.length}/${valid.length} 题，当前分数为临时确定性分，需仅 Judge 补评`);
  if (length.length) issues.push(`输出截断(finish_reason=length): ${length.length} 题 — ${length.map(r => r.scenarioId || 'unknown').slice(0, 10).join(', ')}`);
  if (zeroDet.length) issues.push(`确定性评分为 0(Judge 未参与): ${zeroDet.length} 题`);
  const partialEnvironmentErrors = audits.reduce((n, a) => n + (a?.attempts?.filter(r => r.environmentError).length ?? 0), 0);
  if (partialEnvironmentErrors) issues.push(`重复作答环境故障: ${partialEnvironmentErrors} 次（已隔离，完整尝试记录已保留）`);
  if (constraintMetrics.unmeasuredCriteria) issues.push(`未测量约束: ${constraintMetrics.unmeasuredCriteria} 条（严格通过不放行）`);
  const threshold = Math.max(5, Math.floor(valid.length * 0.05));
  const grade: 'good' | 'warning' | 'critical' = referenceIssues.length > 0 || benchmarkDefects.length > 0 || failed.length > 0
    || parserFalseNegatives.length > 0 || scoreIntegrityFailures.length > 0
    || executionJudgeConflicts.length > 0 || unresolvedCliDisagreements.length > 0
    || empty.length > threshold || length.length > threshold
    ? 'critical' : issues.length ? 'warning' : 'good';
  return { grade, issues, constraintMetrics, structuredContracts, partialEnvironmentErrors, emptyOutputCount: empty.length, protocolFailureCount: protocolFailures.length, worldTurnLimitCount: turnLimits.length, judgeZeroCount: judgeZero.length,
    lengthFinishCount: length.length, zeroDeterministCount: zeroDet.length,
    judgeFailedCount: failed.length, scoringComplete: failed.length === 0 && partialRepeats.length === 0
      && referenceIssues.length === 0 && parserFalseNegatives.length === 0 && scoreIntegrityFailures.length === 0
      && executionJudgeConflicts.length === 0 && unresolvedCliDisagreements.length === 0,
    parserFalseNegativeCount: parserFalseNegatives.length, scoreIntegrityFailureCount: scoreIntegrityFailures.length,
    executionJudgeConflictCount: executionJudgeConflicts.length, unresolvedCliDisagreementCount: unresolvedCliDisagreements.length,
    referenceAnswerIssueCount: referenceIssues.length + benchmarkDefects.length,
    benchmarkDefectCount: benchmarkDefects.length, runtimeEnvironmentErrorCount: runtimeEnvironmentErrors.length,
    environmentErrorCount: results.length - valid.length };
}
