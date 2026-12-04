import React, {useEffect, useRef, useState} from 'react';
import {Alert, Button, Card, Modal, Select, Space, Typography} from 'antd';

interface ReferenceScenario {
  id: string;
  scenarioVersion: string;
  requirements: Record<string, any>;
}
interface Catalog {
  mode: string;
  revision: string;
  packHash: string;
  sources: {sourceId: string}[];
}
const LIMIT_FIELDS = ['officialEligible', 'generationAdmitted', 'semanticJudgingRuntimeQualified',
  'criteriaRevisionAdopted', 'graderRevisionAdopted', 'formalGoldGranted'] as const;

/** Fail closed if a preview response starts granting any other authority. */
export function assertReferencePreviewScope(value: Record<string, any>): void {
  if (!value || value.mode !== 'development-reference-preview' || LIMIT_FIELDS.some(k => value[k] !== false))
    throw Error('Reference preview scope changed');
}

export function ReferenceSuccessorDetails({scenarios}: {scenarios: ReferenceScenario[]}) {
  return <Space direction="vertical" style={{width: '100%'}}>
    <Alert type="info" showIcon message="参考修订草稿 · 待采用"
      description="参考答案允许等价表达；沿用的历史评分标准尚未因此获得新资格。本预览不会修改已发布题目，也不启动测评。" />
    {scenarios.map(s => {
      const req = s.requirements;
      const meta = req.factualReferenceRevision ?? req.remaining13ReferenceRevision ?? req.referenceCompletionRevision ?? {};
      const reference = req.reviewedRubric?.reference ?? req.referenceAnswer;
      return <Card size="small" key={s.id} title={s.id}>
        <Typography.Paragraph type="secondary" style={{overflowWrap: 'anywhere'}}>修订版本：{s.scenarioVersion}</Typography.Paragraph>
        <Typography.Paragraph style={{whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}}>
          {typeof reference === 'string' ? reference : '此修订未提供可展示的参考文本。'}
        </Typography.Paragraph>
        <Typography.Text strong>适用范围与限制</Typography.Text>
        {[meta.sourceScope, meta.reviewScope, meta.interpretation].filter(v => typeof v === 'string' && v).map((v, i) =>
          <Typography.Paragraph key={i} style={{overflowWrap: 'anywhere'}}>{v}</Typography.Paragraph>)}
        {Array.isArray(meta.publicRequirementNotes) && meta.publicRequirementNotes.map((v: any, i: number) =>
          typeof v.note === 'string' ? <Typography.Paragraph key={`note-${i}`}>{v.note}</Typography.Paragraph> : null)}
        {Array.isArray(meta.publicAmbiguities) && meta.publicAmbiguities.map((v: any, i: number) =>
          typeof v.note === 'string' ? <Typography.Paragraph key={`ambiguity-${i}`}>题面边界：{v.note}</Typography.Paragraph> : null)}
        {Array.isArray(meta.unresolvedControls) && meta.unresolvedControls.length > 0 &&
          <Typography.Paragraph>尚未解决的控制记录：{meta.unresolvedControls.filter((v: unknown) => typeof v === 'string').join('、')}</Typography.Paragraph>}
        {Array.isArray(meta.completionBoundaries) && meta.completionBoundaries.map((v: any, i: number) =>
          <Typography.Paragraph key={`boundary-${i}`} style={{overflowWrap: 'anywhere'}}>
            完成程度边界：{typeof v.reason === 'string' ? v.reason : ''}
            {Array.isArray(v.limits) && v.limits.filter((x: unknown) => typeof x === 'string').join('；')}
          </Typography.Paragraph>)}
        {Array.isArray(meta.evidence) && meta.evidence.map((v: any, i: number) =>
          <Typography.Paragraph key={`evidence-${i}`} style={{overflowWrap: 'anywhere'}}>
            {[v.title, v.claim, v.limits, v.evidenceScope, v.sourceScope].filter(x => typeof x === 'string' && x).join('；')}
          </Typography.Paragraph>)}
      </Card>;
    })}
  </Space>;
}

export default function ReferenceSuccessorPreview({onClose}: {onClose: () => void}) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [ids, setIds] = useState<string[]>([]);
  const [scenarios, setScenarios] = useState<ReferenceScenario[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const controller = useRef(new AbortController());
  useEffect(() => {
    // New controller per effect also supports React StrictMode's cleanup/remount.
    const abort = new AbortController();
    controller.current = abort;
    fetch('/api/development/reference-successors', {signal: abort.signal})
      .then(async response => {
        if (!response.ok) throw Error('Unavailable');
        const body = await response.json();
        assertReferencePreviewScope(body);
        if (!Array.isArray(body.sources) || body.sources.some((s: any) => typeof s.sourceId !== 'string')
          || typeof body.revision !== 'string' || typeof body.packHash !== 'string') throw Error('Invalid catalog');
        if (!abort.signal.aborted) setCatalog(body);
      }).catch(() => { if (!abort.signal.aborted) setError('参考修订暂不可用，请稍后重新打开。'); })
      .finally(() => { if (!abort.signal.aborted) setBusy(false); });
    return () => abort.abort();
  }, []);
  const preview = async () => {
    if (!catalog || !ids.length) return;
    setBusy(true); setError(''); setScenarios([]);
    const abort = controller.current;
    try {
      const response = await fetch('/api/development/reference-successors/select', {
        method: 'POST', headers: {'Content-Type': 'application/json'}, signal: abort.signal,
        body: JSON.stringify({mode: catalog.mode, revision: catalog.revision, packHash: catalog.packHash, sourceIds: ids}),
      });
      if (!response.ok) throw Error('Unavailable');
      const body = await response.json();
      assertReferencePreviewScope(body);
      const selected = body.benchmarkPack?.scenarios;
      if (body.sourcePackHash !== catalog.packHash || body.revision !== catalog.revision
        || !Array.isArray(selected) || selected.length !== ids.length || new Set(selected.map((s: any) => s.id)).size !== ids.length
        || selected.some((s: any) => !ids.includes(s.id) || s.status !== 'draft' || s.reviewStatus !== 'pending'
          || s.requirements?.developmentShadow !== true)) throw Error('Invalid selection');
      if (!abort.signal.aborted) setScenarios(selected);
    } catch {
      if (!abort.signal.aborted) setError('无法读取所选参考修订，请重新打开后再试。');
    } finally { if (!abort.signal.aborted) setBusy(false); }
  };
  return <Modal open title="参考修订预览" onCancel={onClose} footer={null} width={900}>
    <Space direction="vertical" style={{width: '100%'}}>
      <Typography.Paragraph>选择题目，查看待采用的参考答案及其适用范围。</Typography.Paragraph>
      {error && <Alert type="error" message={error} showIcon />}
      <Select mode="multiple" aria-label="选择参考修订题目" placeholder="选择题目" style={{width: '100%'}}
        loading={busy} disabled={busy || !catalog} value={ids}
        options={catalog?.sources.map(s => ({label: s.sourceId, value: s.sourceId}))}
        onChange={value => {setIds(value); setScenarios([]); setError('');}} />
      <Button onClick={preview} loading={busy} disabled={!catalog || !ids.length}>查看所选参考</Button>
      {scenarios.length > 0 && <ReferenceSuccessorDetails scenarios={scenarios} />}
    </Space>
  </Modal>;
}
