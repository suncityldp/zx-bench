import type { ConfidenceRecord } from '@zxbench/types';
import type { summarizeReliability } from './metrics.js';

export function confidenceCost(records: readonly ConfidenceRecord[]) {
  const unique = [...new Map(records.map(r => [r.key, r])).values()], attempted = unique.filter(r => r.calls > 0);
  const pendingClaims = unique.filter(r => r.status === 'pending').length;
  const complete = !pendingClaims && attempted.every(r => r.usage !== null);
  const knownCalls = unique.reduce((s, r) => s + r.calls, 0);
  return { calls: pendingClaims ? null : knownCalls, knownCalls, pendingClaims,
    inputTokens: complete ? attempted.reduce((s, r) => s + r.usage!.inputTokens, 0) : null,
    outputTokens: complete ? attempted.reduce((s, r) => s + r.usage!.outputTokens, 0) : null,
    totalTokens: complete ? attempted.reduce((s, r) => s + r.usage!.totalTokens, 0) : null,
    latencyMs: !pendingClaims && attempted.every(r => r.latencyMs !== null) ? attempted.reduce((s, r) => s + r.latencyMs!, 0) : null,
    usageComplete: complete,
    usageSources: [...new Set(attempted.map(r => r.usage?.source ?? 'unknown'))],
    monetaryCost: attempted.length && attempted.every(r => r.monetaryCost !== null) ? attempted.reduce((s, r) => s + r.monetaryCost!, 0) : null,
    accounting: 'Self-report calls only; original generation and auxiliary answers excluded' };
}
export function renderReliabilityMarkdown(report: ReturnType<typeof summarizeReliability>, records: readonly ConfidenceRecord[] = []) {
  const m = report.metrics, pct = (v: number | null) => v === null ? '无法计算' : `${(100 * v).toFixed(2)}%`;
  const num = (v: number | null) => v === null ? '无法计算' : v.toFixed(6), cost = confidenceCost(records);
  return [
    '# 置信度校准与可靠性诊断', '',
    `状态：${report.status}。用途：${report.purpose}。指标契约：${report.contract.version}。`,
    '预测事件：冻结答案满足预定全部要求。结果不改动原能力分和榜单；原基准准确率沿用所在报告的既有口径。', '',
    `eligible=${report.eligibleCount}，有效标签=${report.labelValidCount}，有效信心=${report.confidenceValidCount}，有效配对=${report.calibrationValidCount}，母题=${report.independentMotherCount}。`,
    `校准配对覆盖率：${pct(report.validCoverage)}。有效标签子集准确率：${pct(report.labelSubsetAccuracy)}；校准配对子集准确率：${pct(m.accuracy)}。`,
    `RMSCE=${num(m.rmsce)}；Brier=${num(m.brier)}（0–1）。分箱偏差单位为百分点。`,
    `p≥.8：错误 ${m.highConfidence.errors}/${m.highConfidence.count}，条件错误率 ${pct(m.highConfidence.errorRate)}，配对内覆盖率 ${pct(m.highConfidence.coverage)}。`,
    ...m.risks.map(r => `risk@${100 * r.targetCoverage}%=${pct(r.risk)}，k=${r.selectedCount}，实际覆盖率=${pct(r.actualCoverage)}。`),
    '并列概率采用边界同分组均匀随机选择的期望风险；不是某个实际选定子集。', '',
    '| 概率箱 | 样本数 | 平均信心 | 正确率 | 信心－正确率（百分点） |', '|---|---:|---:|---:|---:|',
    ...m.bins.map(b => `| [${b.lower},${b.upper}${b.upperInclusive ? ']' : ')'} | ${b.count} | ${pct(b.meanP)} | ${pct(b.accuracy)} | ${b.signedBias === null ? '无样本' : (100 * b.signedBias).toFixed(2)} |`), '',
    `排除原因（可重叠）：${JSON.stringify(report.exclusions)}。`,
    `额外自评调用=${cost.calls ?? '未知'}，未结请求=${cost.pendingClaims}，input/output/total tokens=${cost.inputTokens ?? '未知'}/${cost.outputTokens ?? '未知'}/${cost.totalTokens ?? '未知'}，耗时=${cost.latencyMs ?? '未知'}ms，金额=${cost.monetaryCost ?? '未提供价格或用量不完整'}。`,
    '当前只报告探索性点估计；没有断言总体区间或题集区分度。相关样本以母题身份保留。', '',
    '## 高置信错误证据', '',
    ...report.highConfidenceErrors.map(r => `- ${r.identity.scenarioId} / ${r.identity.resultId}，p=${r.probability}，label=${r.labelSource}，evidence=${JSON.stringify(r.evidence)}，confidence=${r.confidenceRecordKey}`), '',
    '完整身份、纳入/排除记录、协议、请求和成本见相邻 JSON 证据。', '',
  ].join('\n');
}
