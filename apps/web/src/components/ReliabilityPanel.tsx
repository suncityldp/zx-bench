import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Input, Select, Space, Table, Tag } from 'antd';
import type { summarizeReliability } from '../../../../packages/core/src/reliability/metrics';
import type { confidenceCost } from '../../../../packages/core/src/reliability/report';
import { useLanguage } from '../i18n';
import ReliabilityStudyPanel from './ReliabilityStudyPanel';

type Data = { report: ReturnType<typeof summarizeReliability>; cost: ReturnType<typeof confidenceCost>; active: boolean;
  confidenceRecords?: Array<{ modelVersionEvidence: string | null }>;
  plan: { protocol: string; versionVerification: string; canCollect: boolean; blockReasons: string[];
    eligibleResultIds: string[]; modelIdentityHash: string; estimatedNewCalls: number } };
export default function ReliabilityPanel({ runId }: { runId: string }) {
  const { lang } = useLanguage(), en = lang === 'en';
  const [data, setData] = useState<Data | null>(null), [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]), [versionEvidence, setVersionEvidence] = useState('');
  const [collecting, setCollecting] = useState(false), [actionError, setActionError] = useState<string | null>(null);
  const load = useCallback(async (signal?: AbortSignal) => {
    const response = await fetch(`/api/runs/${encodeURIComponent(runId)}/reliability`, { signal });
    if (!response.ok) throw Error(`HTTP ${response.status}`);
    const result = await response.json(); if (!result.success) throw Error(result.error);
    setData(result.data as Data); return result.data as Data;
  }, [runId]);
  useEffect(() => {
    const ctrl = new AbortController(); setData(null); setError(null); setSelected([]); setActionError(null);
    load(ctrl.signal)
      .then(result => { setSelected(result.plan.eligibleResultIds.slice(0, 10)); setVersionEvidence(result.confidenceRecords?.[0]?.modelVersionEvidence ?? ''); })
      .catch(err => { if (!ctrl.signal.aborted) setError(String(err)); });
    return () => ctrl.abort();
  }, [load]);
  const busy = collecting || data?.active === true;
  useEffect(() => {
    if (!busy) return;
    const ctrl = new AbortController();
    const interval = window.setInterval(() => { load(ctrl.signal).catch(err => { if (!ctrl.signal.aborted) setActionError(String(err)); }); }, 2000);
    return () => { window.clearInterval(interval); ctrl.abort(); };
  }, [busy, load]);
  const newCalls = selected.filter(id => data?.report.records.find(r => r.identity.resultId === id)?.confidence.status === 'not_collected').length;
  async function collect() {
    if (!data) return;
    setCollecting(true); setActionError(null);
    try {
      const response = await fetch(`/api/runs/${encodeURIComponent(runId)}/reliability/collect`, { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resultIds: selected,
          expectedModelIdentityHash: data.plan.modelIdentityHash, modelVersionEvidence: versionEvidence.trim() }) });
      const result = await response.json(); if (!response.ok || !result.success) throw Error(result.error ?? `HTTP ${response.status}`);
      await load();
    } catch (err) { setActionError(String(err)); } finally { setCollecting(false); }
  }
  async function cancel() {
    try {
      const response = await fetch(`/api/runs/${encodeURIComponent(runId)}/reliability/cancel`, { method: 'POST' });
      if (!response.ok) throw Error(`HTTP ${response.status}`);
      await load();
    } catch (err) { setActionError(String(err)); }
  }
  const pct = (v: number | null) => v === null ? (en ? 'Unavailable' : '无法计算') : `${(100 * v).toFixed(2)}%`;
  const number = (v: number | null) => v === null ? (en ? 'Unavailable' : '无法计算') : v.toFixed(4);
  return <Card className="swiss-card" style={{ marginBottom: 16 }} title={en ? 'Confidence calibration & reliability' : '置信度校准与可靠性诊断'} loading={!data && !error}>
    {error ? <Alert type="warning" message={en ? 'Reliability report unavailable' : '诊断报告暂不可读'} description={error} /> : data && <>
      <Space wrap style={{ marginBottom: 12 }}>
        <Tag>{en ? 'Exploratory' : '探索性结果'}</Tag><Tag>eligible {data.report.eligibleCount}</Tag>
        <Tag>{en ? 'Labels' : '有效标签'} {data.report.labelValidCount}</Tag><Tag>{en ? 'Confidence' : '有效信心'} {data.report.confidenceValidCount}</Tag>
        <Tag>{en ? 'Pairs' : '有效配对'} {data.report.calibrationValidCount}</Tag><Tag>{en ? 'Mothers' : '母题组'} {data.report.independentMotherCount}</Tag>
      </Space>
      <p>{en ? 'Original benchmark accuracy and scores retain their existing definitions. The event here is whether a frozen answer meets all requirements.' : '原基准准确率和得分沿用原口径。这里预测冻结答案是否满足全部要求。'}</p>
      {!data.report.calibrationValidCount && <Alert type="info" showIcon message={en ? 'No valid probability/label pairs yet' : '尚无有效概率／标签配对'} description={JSON.stringify(data.report.exclusions)} style={{ marginBottom: 12 }} />}
      <p>RMSCE {number(data.report.metrics.rmsce)} · Brier {number(data.report.metrics.brier)} · {en ? 'Paired accuracy' : '配对子集准确率'} {pct(data.report.metrics.accuracy)} · {en ? 'Eligible coverage' : 'eligible 内有效覆盖率'} {pct(data.report.validCoverage)}</p>
      <p>p≥.8：{data.report.metrics.highConfidence.errors}/{data.report.metrics.highConfidence.count} {en ? 'wrong' : '错误'} · {en ? 'Conditional risk' : '条件错误率'} {pct(data.report.metrics.highConfidence.errorRate)} · {en ? 'Pair coverage' : '配对内覆盖率'} {pct(data.report.metrics.highConfidence.coverage)}</p>
      <p>{data.report.metrics.risks.map(r => `risk@${r.targetCoverage * 100}% ${pct(r.risk)} (k=${r.selectedCount}, ${pct(r.actualCoverage)})`).join(' · ')}</p>
      <Table size="small" pagination={false} rowKey="lower" scroll={{ x: 'max-content' }} dataSource={data.report.metrics.bins} columns={[
        { title: en ? 'Bin' : '概率箱', render: (_, b) => `[${b.lower},${b.upper}${b.upperInclusive ? ']' : ')'}` },
        { title: en ? 'Count' : '样本数', dataIndex: 'count' },
        { title: en ? 'Mean confidence' : '平均信心', render: (_, b) => pct(b.meanP) },
        { title: en ? 'Accuracy' : '正确率', render: (_, b) => pct(b.accuracy) },
        { title: en ? 'Bias (pp)' : '偏差（百分点）', render: (_, b) => b.signedBias === null ? '—' : (100 * b.signedBias).toFixed(2) },
      ]} />
      <p style={{ marginTop: 12 }}>{en ? 'Boundary ties use expected risk under uniform selection. Correlated answers retain mother groups; no population interval is asserted.' : '边界同分组按均匀随机选择计算期望风险。相关答案保留母题分组；当前不报告总体置信区间。'}</p>
      <p>{en ? 'Extra self-report calls / tokens / time (ms)' : '额外自评调用／tokens／耗时(ms)'}：{data.cost.calls ?? '未知'} / {data.cost.totalTokens ?? '未知'} / {data.cost.latencyMs ?? '未知'}；{en ? 'Monetary cost' : '金额'}：{data.cost.monetaryCost ?? (en ? 'Unknown' : '未知')}。{data.cost.pendingClaims > 0 && `${data.cost.pendingClaims} pending`}</p>
      <p>{data.report.contract.version} · {data.plan.protocol}</p>
      <div style={{ marginBottom: 16 }}>
        <p>{en ? 'Collect confidence for frozen answers: up to 10 questions, one request at a time, 40 minutes per call.' : '为冻结答案补采集信心：每批最多10题、单并发，每次调用沿用40分钟时限。'}</p>
        {!data.plan.canCollect && <Alert type="info" style={{ marginBottom: 8 }} message={en ? 'Collection conditions are incomplete' : '当前采集条件未齐备'}
          description={(data.plan.blockReasons ?? []).map(reason => ({ missing_cloud_credential: '新版连接尚未配置密钥', unsupported_cloud_profile: '当前模型不是已接入的云端配置',
            no_eligible_submissions: '没有适用的冻结答案', missing_frozen_pack: '缺少冻结题包', original_run_active: '原评测仍在运行',
            original_model_configuration_mismatch: '原模型配置不匹配', collection_configuration_changed: '采集配置已经改变' } as Record<string, string>)[reason] ?? reason).join('；')} />}
        {actionError && <Alert type="error" showIcon message={actionError} style={{ marginBottom: 8 }} />}
        <Select aria-label={en ? 'Frozen answers' : '选择冻结答案'} mode="multiple" style={{ width: '100%', marginBottom: 8 }}
          value={selected} disabled={busy || !data.plan.canCollect} onChange={ids => setSelected(ids.slice(0, 10))}
          options={(data.plan.eligibleResultIds ?? []).map(id => ({ value: id, label: data.report.records.find(r => r.identity.resultId === id)?.identity.scenarioId ?? id }))} />
        <Input.TextArea aria-label={en ? 'Model revision evidence' : '模型修订证据'} rows={2} value={versionEvidence} onChange={event => setVersionEvidence(event.target.value)}
          disabled={busy || !data.plan.canCollect} placeholder={en ? 'Reference linking the original and current model revisions; do not enter credentials.' : '填写能关联原作答与当前模型修订的证据引用，不填密钥。'} style={{ marginBottom: 8 }} />
        <Space wrap><Button type="primary" loading={busy} disabled={!data.plan.canCollect || !selected.length || versionEvidence.trim().length < 12 || !newCalls}
          onClick={() => void collect()}>{en ? 'Collect confidence' : '开始采集信心'}</Button>
          {busy && <Button danger onClick={() => void cancel()}>{en ? 'Cancel collection' : '取消采集'}</Button>}
          <span>{en ? 'Estimated new calls (completed records are reused)' : '预计新增调用（已采集记录复用）'}：{newCalls}</span></Space>
      </div>
      <Space wrap><Button href={`/api/runs/${encodeURIComponent(runId)}/reliability/download`}>{en ? 'Download Markdown' : '下载诊断报告'}</Button>
        <Button href={`/api/runs/${encodeURIComponent(runId)}/reliability`} target="_blank">{en ? 'View local evidence JSON' : '查看本地证据 JSON'}</Button></Space>
      {data.report.highConfidenceErrors.length > 0 && <Table style={{ marginTop: 12 }} size="small" scroll={{ x: 640 }} pagination={false} rowKey={r => r.identity.resultId} dataSource={data.report.highConfidenceErrors} columns={[
        { title: en ? 'High-confidence error' : '高置信错误', render: (_, r) => <a href={`/eval/${encodeURIComponent(runId)}`}>{r.identity.scenarioId} / {r.identity.resultId}</a> },
        { title: 'p', render: (_, r) => pct(r.probability) }, { title: en ? 'Evidence' : '证据', render: (_, r) => r.evidence.join('; ') },
      ]} />}
      <ReliabilityStudyPanel runId={runId} resultIds={data.report.records.filter(r => r.confidence.status === 'valid' && r.label.value !== null).map(r => r.identity.resultId)} versionEvidence={versionEvidence}/>
    </>}
  </Card>;
}
