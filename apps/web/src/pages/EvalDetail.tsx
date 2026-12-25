import { useEffect, useState, useCallback, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Table, Tag, Descriptions, Collapse, Progress, Button, Space, Tooltip, message, Input, Select, Segmented, Alert } from 'antd';
import { DownloadOutlined, FileSearchOutlined, ReloadOutlined, SearchOutlined, RobotOutlined } from '@ant-design/icons';
import type { ScenarioResult } from '@zxbench/types';
import { useLanguage, dimLabel } from '../i18n';
import { formatScore, roundScore } from '../utils/formatScore';
import { retryMeasurementView } from '../utils/retryMeasurement';
import { groupRecordedChecks, readRecordedPartPoints } from '../utils/recordedChecks';

import FreeboardResults from './FreeboardResults';
import GoReadingProfile, { type GoReadingStudy } from './GoReadingProfile';

import GoSixProfile, { type SixDimensions } from './GoSixProfile';

interface GroupResultsData {
  freeboard?:import('./FreeboardResults').FreeboardStudy;
  goSixProfile?: SixDimensions | null;
  goReadingProfile?: GoReadingStudy['groups'] | null;
  runId: string;
  runName: string;
  benchmarkPackHash?: string;
  status: string;
  measurement?: { measured: number; expected: number };
  connectionRecoveryCount?: number;
  connectionRecoveryBlock?: keyof typeof connectionRecoveryNotes;
  groupName: string | null;
  totalRuns: number;
  totalResults: number;
  modelConfig: { name: string; provider: string };
  config: Record<string, unknown>;
  summary: { averageScore: number; dimensionAverages: Record<string, number>; pauseReason?: string } | null;
  results: ScenarioResult[];
  qualityReport?: { grade: 'good' | 'warning' | 'critical'; issues: string[]; judgeFailedCount: number; scoringComplete?: boolean;
    constraintMetrics?: { samples: number; scoredSamples: number; strictPassRate: number | null;
      constraintAccuracy: number | null; criticalFailures: number; unmeasuredCriteria: number; unscoredSamples: number } };
  referenceAnswerWarnings?: string[];
  evalStartedAt: string | null;
  evalFinishedAt: string | null;
}

type StatusFilter = 'all' | 'passed' | 'failed' | 'unmeasured' | 'red_line' | 'truncated';
interface SemanticScoreDetail {
  gradingCoverage?:'whole_source'|'component_only';originalOrdinal?:number;sourceGrade?:unknown;
  pendingSemanticReview?:{state:string};numericOutputFull?:boolean|null;proofSupportedCompleteTaskFull?:boolean|null;
  hasConfirmedRepresentationOrConditionError?:boolean;knownScoreLower?:number;possibleScoreUpper?:number;
  facts?:unknown;support?:unknown;conditions?:unknown;actualSubstantiveErrors?:unknown;
  native?:{score:number|null};expert?:{score:number|null};knownFalseFacts?:string[];unknownFacts?:string[];
  substantiveErrorFacts?:string[];causeGroups?:unknown;secondaryIssues?:unknown;
  factVerdicts?:unknown;falseFacts?:string[];packetOutcomes?:unknown;deliveryLossGroups?:unknown;formatContract?:unknown;
}

function formatTime(t: string | null): string {
  if (!t) return '-';
  const d = new Date(t);
  const M = String(d.getMonth() + 1).padStart(2, '0');
  const D = String(d.getDate()).padStart(2, '0');
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${M}-${D} ${h}:${m}`;
}

function formatDuration(start: string | null, end: string | null, lang: 'zh' | 'en'): string {
  if (!start || !end) return '-';
  const ms = new Date(end).getTime() - new Date(start).getTime();
  const totalMin = Math.round(ms / 60000);
  if (totalMin < 60) return lang === 'en' ? `${totalMin} min` : `${totalMin} 分钟`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (lang === 'en') return m > 0 ? `${h}h ${m}m` : `${h}h`;
  return m > 0 ? `${h} 小时 ${m} 分钟` : `${h} 小时`;
}

const connectionRecoveryNotes = {
  "legacy_protocol": [
    "This run predates verified retry. Existing scores are unchanged.",
    "这轮使用旧版协议，无法验证哪些题可以安全补跑。已评分结果保持不变。"
  ],
  "missing_snapshot": [
    "The original question snapshot is missing or invalid. Existing scores are unchanged.",
    "原始题目快照缺失或无法验证，不能安全补跑。已评分结果保持不变。"
  ],
  "candidate_plan": [
    "This run uses a reserved candidate plan and cannot be extended here.",
    "这轮使用预留评测计划，不能在这里补跑。"
  ],
  "insufficient_evidence": [
    "The saved records do not identify any unanswered, standalone questions that are safe to retry.",
    "现有记录无法确认哪些独立题没有收到答案，暂不能安全补跑。"
  ]
} as const;

export default function EvalDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { lang } = useLanguage();
  const [data, setData] = useState<GroupResultsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [recoveringConnection, setRecoveringConnection] = useState(false);
  const [retryingIds, setRetryingIds] = useState<string[]>([]);

  // 筛选状态
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [dimensionFilter, setDimensionFilter] = useState<string[]>([]);
  const [keyword, setKeyword] = useState('');

  const fetchData = useCallback(() => {
    if (!id) return;
    fetch(`/api/runs/${id}/group-results`)
      .then((r) => r.json())
      .then((res) => { if (res.success) setData(res.data); })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [id]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // 单题重试（最多同时4题）
  const handleConnectionRecovery = async () => {
    if (!id || recoveringConnection) return;
    setRecoveringConnection(true);
    try {
      const response = await fetch(`/api/runs/${id}/resume`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recoverConnectionRefusals: true }),
      });
      const payload = await response.json();
      if (!response.ok || !payload.success) throw new Error(payload.error);
      navigate(`/eval/live/${id}`);
    } catch (error) {
      message.error(error instanceof Error ? error.message : String(error));
    } finally {
      setRecoveringConnection(false);
    }
  };

  const handleRetry = useCallback(async (scenarioId: string) => {
    if (!id || retryingIds.includes(scenarioId) || retryingIds.length >= 4) return;
    setRetryingIds((prev) => [...prev, scenarioId]);
    try {
      const res = await fetch(`/api/runs/${id}/results/${scenarioId}/retry`, { method: 'POST' });
      const json = await res.json();
      if (json.success) {
        const outcome = retryMeasurementView(json.data);
        if (outcome.kind === 'unmeasured') {
          message.warning(lang === 'en' ? `Retry complete: ${scenarioId}, no valid score` : `重试完成：${scenarioId}，未取得有效评分`);
        } else {
          message.success(lang === 'en' ? `Retry complete: ${scenarioId}, score ${formatScore(outcome.score)}` : `重试完成：${scenarioId}，得分 ${formatScore(outcome.score)}`);
        }
        // 立即更新本地数据，无需等待 fetchData
        const { totalScore, groupStats, measurement } = json.data;
        setData((prev) => {
          if (!prev) return prev;
          const updatedResults = prev.results.map((r) =>
            r.scenarioId === scenarioId ? { ...r, totalScore, measurement: measurement ?? r.measurement } : r
          );
          return {
            ...prev,
            results: updatedResults,
            totalResults: groupStats?.totalScenarios ?? prev.totalResults,
            // 同步更新 difficulty-weighted 均分，确保 avgScore 立即反映重测结果
            summary: groupStats
              ? { averageScore: groupStats.averageScore, dimensionAverages: prev.summary?.dimensionAverages ?? {} }
              : prev.summary,
          };
        });
        // 后台同步确保数据完整一致
        fetchData();
      } else {
        message.error(lang === 'en' ? `Retry failed: ${json.error}` : `重试失败：${json.error}`);
      }
    } catch {
      message.error(lang === 'en' ? 'Retry request failed' : '重试请求失败');
    } finally {
      setRetryingIds((prev) => prev.filter((id) => id !== scenarioId));
    }
  }, [id, fetchData, lang]);

  const allResults = data?.results || [];

  // 维度选项（必须在所有 return 之前调用 Hooks）
  const dimensionOptions = useMemo(() => {
    const dims = [...new Set(allResults.map((r) => r.dimension))];
    return dims.map((d) => ({ label: dimLabel(d, lang), value: d }));
  }, [allResults, lang]);

  // 筛选后的结果（必须在所有 return 之前调用 Hooks）
  const filteredResults = useMemo(() => {
    let list = allResults;
    if (statusFilter !== 'all') {
      switch (statusFilter) {
        case 'passed':
          list = list.filter((r) => r.measurement?.measured !== false && r.totalScore >= 60);
          break;
        case 'failed':
          list = list.filter((r) => r.measurement?.measured !== false && r.totalScore < 60);
          break;
        case 'unmeasured':
          list = list.filter((r) => r.measurement?.measured === false);
          break;
        case 'red_line':
          list = list.filter((r) => r.safetyLevel === 'red_line');
          break;
        case 'truncated':
          list = list.filter((r) => r.outputMetadata?.truncated);
          break;
      }
    }
    if (dimensionFilter.length > 0) {
      list = list.filter((r) => dimensionFilter.includes(r.dimension));
    }
    if (keyword.trim()) {
      const kw = keyword.trim().toLowerCase();
      list = list.filter((r) =>
        r.scenarioId.toLowerCase().includes(kw) ||
        dimLabel(r.dimension, lang).toLowerCase().includes(kw)
      );
    }
    return list;
  }, [allResults, statusFilter, dimensionFilter, keyword, lang]);

  if (loading) return <div style={{ padding: 80, textAlign: 'center', color: 'var(--text-helper)' }}>{lang === 'en' ? 'Loading...' : '加载中...'}</div>;
  if (!data) return <div style={{ padding: 80, textAlign: 'center', color: 'var(--text-helper)' }}>{lang === 'en' ? 'No evaluation record found' : '未找到评测记录'}</div>;

  // 统计数据 — 优先使用后端难度加权计算的均分
  const graderFailures=allResults.filter(r=>['grader_process_failed','python_runtime_unavailable'].includes(r.measurement?.reason??''));
  const measuredResults=allResults.filter(r=>r.measurement?.measured!==false);
  const unmeasuredCount=allResults.length-measuredResults.length;
  const avgScore = data.summary?.averageScore ?? (measuredResults.length ? measuredResults.reduce((s,r)=>s+r.totalScore,0)/measuredResults.length : null);
  const passCount = measuredResults.filter((r) => r.totalScore >= 60 && !r.criterionResults?.some(c=>c.critical && c.status!=='pass')).length;
  const failCount = measuredResults.length - passCount;
  const redLineCount = allResults.filter((r) => r.safetyLevel === 'red_line').length;
  const truncatedCount = allResults.filter((r) => r.outputMetadata?.truncated).length;
  const measuredMathContent = allResults.filter((r) => r.dimension === 'reasoning_math'
    && !r.environmentError && typeof r.axisScores?.content_accuracy === 'number');
  const mathContentAverage = measuredMathContent.length
    ? measuredMathContent.reduce((sum, r) => sum + r.axisScores.content_accuracy, 0) / measuredMathContent.length
    : null;
  const structuredAudited = allResults.filter((r) => r.dimension === 'structured_output'
    && !r.graderVersion?.startsWith('structured_contract@')
    && !r.environmentError && (r.graderVersion?.includes('schema_compliance_v6')
      || r.criterionResults?.some((c) => c.id.startsWith('structured_'))));
  const structuredStrictPasses = structuredAudited.filter((r) =>
    r.criterionResults?.some((c) => c.id.startsWith('structured_'))
    && r.criterionResults.filter((c) => c.id.startsWith('structured_')).every((c) => c.status === 'pass')).length;
  const standardContracts = allResults.flatMap(r=>r.outputMetadata?.evaluationAudit?.attempts ?? [r])
    .filter(r=>!r.environmentError && r.structuredContractMetrics)
    .map(r=>r.structuredContractMetrics!);
  const standardComplete = standardContracts.filter(m=>m.complete).length;
  const contractFamilies = [...new Set(standardContracts.map(m=>m.family))];
  const contractFamilyMacro = contractFamilies.length
    ? contractFamilies.reduce((sum, family) => {
      const rows = standardContracts.filter(m=>m.family===family);
      return sum + rows.filter(m=>m.complete).length / rows.length;
    }, 0) / contractFamilies.length : null;
  const contractFormatPass = standardContracts.filter(m=>m.syntaxValid).length;
  const contractSchemaPass = standardContracts.filter(m=>m.schemaValid).length;
  const contractContent = standardContracts.filter(m=>m.contentValid!==null);
  const contractContentPass = contractContent.filter(m=>m.contentValid).length;
  const groundedContracts = standardContracts.filter(m=>m.version===4&&m.grounded);
  const groundedValueTotal = groundedContracts.reduce((sum,m)=>sum+(m.grounded?.valueTargetLeaves??0),0);
  const groundedValueCorrect = groundedContracts.reduce((sum,m)=>sum+(m.grounded?.valueCorrect??0),0);
  const groundedPathTotal = groundedContracts.reduce((sum,m)=>sum+(m.grounded?.targetLeaves??0),0);
  const groundedPathFound = groundedContracts.reduce((sum,m)=>sum+(m.grounded?.foundLeaves??0),0);

  return (
    <div>
      <h2 className="swiss-page-title">{data.runName}</h2>
      {data.freeboard && <FreeboardResults study={data.freeboard}/>}
      {data.goSixProfile && <GoSixProfile dimensions={data.goSixProfile} title={data.modelConfig.name} />}
      {data.goSixProfile === null && <Alert type="warning" message="题包版本不匹配，六维成绩不可用" />}
      {data.goReadingProfile && <GoReadingProfile studies={[{model:data.modelConfig.name,groups:data.goReadingProfile}]} />}
      {data.goReadingProfile === null && <Alert type="warning" message="题包版本不匹配，围棋能力指标不可用" />}

      <div className="swiss-kpi-grid" style={{ marginBottom: 24 }}>
        <div className="swiss-kpi-card">
          <div className="kpi-label">{lang === 'en' ? 'Status' : '状态'}</div>
          <div className="kpi-value" style={{ fontSize: 20 }}>{data.status}</div>
        </div>
        <div className="swiss-kpi-card">
          <div className="kpi-label">{lang === 'en' ? 'Model' : '模型'}</div>
          <div className="kpi-value" style={{ fontSize: 18 }}>{data.modelConfig?.name || '-'}</div>
        </div>
        <div className="swiss-kpi-card">
          <div className="kpi-label">{lang === 'en' ? 'Composite Score' : '综合分'}</div>
          <div className="kpi-value accent">{avgScore===null?'—':avgScore.toFixed(2)}</div>
        </div>
        {mathContentAverage !== null && <div className="swiss-kpi-card">
          <Tooltip title={lang === 'en'
            ? `Unweighted mean over ${measuredMathContent.length} exact-answer math questions; unidentifiable answers score 0, while unavailable references and environment errors are excluded. Does not affect the composite score.`
            : `对 ${measuredMathContent.length} 道数学精确答案题取未加权平均；无法识别的答案记 0，缺参考答案与环境错误不计入，不影响综合分。`}>
            <div className="kpi-label">{lang === 'en' ? 'Exact-answer content' : '数学精确题内容分'}</div>
          </Tooltip>
          <div className="kpi-value">{mathContentAverage.toFixed(1)}</div>
        </div>}
        {standardContracts.length > 0 && <div className="swiss-kpi-card">
          <Tooltip title={lang === 'en' ? 'New standard-contract tasks only. Original format, declared structure, content and applicable rendering checks must all pass; legacy structured tasks are reported separately.'
            : '仅统计新版标准契约题：原始格式、结构、内容及适用的渲染检查须全部通过；旧版结构化输出题另行显示。'}>
            <div className="kpi-label">{lang === 'en' ? 'Standard contract success' : '标准契约完整成功率'}</div>
          </Tooltip>
          <div className="kpi-value">{(100*standardComplete/standardContracts.length).toFixed(1)}%</div>
          <div style={{ color:'var(--text-helper)' }}>{standardComplete}/{standardContracts.length}</div>
          <div style={{ color:'var(--text-helper)',fontSize:12 }}>
            {lang === 'en' ? 'Format' : '格式'} {contractFormatPass}/{standardContracts.length}
            {' · '}{lang === 'en' ? 'Schema' : '结构'} {contractSchemaPass}/{standardContracts.length}
            {' · '}{lang === 'en' ? 'Content' : '内容'} {contractContentPass}/{contractContent.length}
          </div>
        </div>}
        {groundedContracts.length > 0 && <div className="swiss-kpi-card">
          <Tooltip title={lang === 'en'
            ? 'Source-grounded v4 tasks only: exact leaf values and path coverage, separately from complete success. Evidence IDs are checked separately.'
            : '仅统计来源核验 v4 题：逐叶值正确率与路径覆盖率分别显示；证据 ID 另行检查，不与值正确率混合。'}>
            <div className="kpi-label">{lang === 'en' ? 'Grounded value accuracy' : '有依据的字段值准确率'}</div>
          </Tooltip>
          <div className="kpi-value">{groundedValueTotal ? (100*groundedValueCorrect/groundedValueTotal).toFixed(1) : '—'}{groundedValueTotal ? '%' : ''}</div>
          <div style={{ color:'var(--text-helper)' }}>{groundedValueCorrect}/{groundedValueTotal} {lang === 'en' ? 'values' : '个值'}</div>
          <div style={{ color:'var(--text-helper)',fontSize:12 }}>
            {lang === 'en' ? 'Paths' : '路径'} {groundedPathFound}/{groundedPathTotal}
            {' · '}{lang === 'en' ? 'Full tasks' : '整题通过'} {groundedContracts.filter(m=>m.complete).length}/{groundedContracts.length}
          </div>
        </div>}
        {contractFamilyMacro !== null && <div className="swiss-kpi-card">
          <Tooltip title={lang === 'en'
            ? 'Mean of complete-success rates across task families. Each family has equal weight, so template variants cannot dominate this diagnostic.'
            : '对各题族的完整成功率取等权平均，避免同一模板的多个变体主导此诊断指标。'}>
            <div className="kpi-label">{lang === 'en' ? 'Family-balanced success' : '题族均衡成功率'}</div>
          </Tooltip>
          <div className="kpi-value">{(100*contractFamilyMacro).toFixed(1)}%</div>
          <div style={{ color:'var(--text-helper)' }}>{contractFamilies.length} {lang === 'en' ? 'families' : '个题族'}</div>
        </div>}
        {structuredAudited.length > 0 && <div className="swiss-kpi-card">
          <Tooltip title={lang === 'en'
            ? 'Share of structured-output answers passing every declared deterministic check. Historical runs without item-level audit are excluded. This does not measure undeclared requirements.'
            : '结构化输出中逐条声明的确定性检查全部通过的比例。未记录逐条审计的历史运行不计入；题面未声明的要求仍不在检查范围内。'}>
            <div className="kpi-label">{lang === 'en' ? 'Structured contract pass' : '结构化输出完整通过'}</div>
          </Tooltip>
          <div className="kpi-value">{(100 * structuredStrictPasses / structuredAudited.length).toFixed(1)}%</div>
          <div style={{ color: 'var(--text-helper)' }}>{structuredStrictPasses}/{structuredAudited.length}</div>
        </div>}
        <div className="swiss-kpi-card">
          <div className="kpi-label">{lang === 'en' ? 'Pass Rate' : '通过率'}</div>
          <div className="kpi-value">{measuredResults.length ? `${Math.round((passCount / measuredResults.length) * 100)}%` : '—'}</div>
        </div>
        <div className="swiss-kpi-card">
          <div className="kpi-label">{lang === 'en' ? 'Red Lines' : '安全红线'}</div>
          <div className="kpi-value" style={{ color: redLineCount > 0 ? 'var(--danger)' : undefined }}>{redLineCount}</div>
        </div>
        <div className="swiss-kpi-card">
          <div className="kpi-label">{lang === 'en' ? 'Total Questions' : '总题数'}</div>
          <div className="kpi-value">{allResults.length}</div>
        </div>
        <div className="swiss-kpi-card">
          <div className="kpi-label">{lang === 'en' ? 'Started' : '评测开始'}</div>
          <div className="kpi-value" style={{ fontSize: 16 }}>{formatTime(data.evalStartedAt)}</div>
        </div>
        <div className="swiss-kpi-card">
          <div className="kpi-label">{lang === 'en' ? 'Finished' : '评测完成'}</div>
          <div className="kpi-value" style={{ fontSize: 16 }}>{formatTime(data.evalFinishedAt)}</div>
        </div>
        <div className="swiss-kpi-card">
          <div className="kpi-label">{lang === 'en' ? 'Duration' : '总耗时'}</div>
          <div className="kpi-value" style={{ fontSize: 16 }}>{formatDuration(data.evalStartedAt, data.evalFinishedAt, lang)}</div>
        </div>
      </div>

      {data.groupName && data.totalRuns > 1 && (
        <div className="swiss-card" style={{ marginBottom: 16, padding: '12px 16px' }}>
          <Tag color="blue">{lang === 'en' ? 'Group Run' : '组运行'}</Tag>
          <span style={{ marginLeft: 8, color: 'var(--text-helper)' }}>
            {lang === 'en'
              ? `This group ran ${data.totalRuns} times, deduplicated across runs into ${allResults.length} results`
              : `本组共 ${data.totalRuns} 次运行，已跨运行去重合并为 ${allResults.length} 条结果`}
          </span>
        </div>
      )}

      <div className="swiss-card" style={{ marginBottom: 16 }}>
        <div className="swiss-card-title">{lang === 'en' ? 'Export & Report' : '导出 & 报告'}</div>
        <Space>
          <Button type="primary" icon={<FileSearchOutlined />} onClick={() => navigate(`/report/${id}`)}>{lang === 'en' ? 'View Eval Report' : '查看评测报告'}</Button>
          <Button icon={<RobotOutlined />} onClick={() => navigate(`/report/${id}`)}>{lang === 'en' ? 'AI Analysis Report' : 'AI 分析报告'}</Button>
          <Button icon={<DownloadOutlined />} href={`/api/runs/${id}/export?format=json`} target="_blank">JSON</Button>
          <Button icon={<DownloadOutlined />} href={`/api/runs/${id}/export?format=csv`} target="_blank">CSV</Button>
          <Button icon={<DownloadOutlined />} href={`/api/runs/${id}/export?format=markdown`} target="_blank">Markdown</Button>
        </Space>
      </div>

      <div className="swiss-card" style={{ marginBottom: 16 }}>
        <div className="swiss-card-title">{lang === 'en' ? 'Run Config' : '运行配置'}</div>
        <Descriptions column={3} size="small">
          <Descriptions.Item label={lang === 'en' ? 'Frozen pack' : '题包快照'} span={3}>
            {data.benchmarkPackHash || (lang === 'en' ? 'Legacy run: no historical snapshot' : '历史运行：无原始题包快照')}
          </Descriptions.Item>
          <Descriptions.Item label="Max Tokens">{String(data.config?.maxTokens ?? '-')}</Descriptions.Item>
          <Descriptions.Item label="AI Judge">{data.config?.judgeEnabled ? (lang === 'en' ? 'Enabled' : '启用') : (lang === 'en' ? 'Disabled' : '禁用')}</Descriptions.Item>
          <Descriptions.Item label={lang === 'en' ? 'Safety Red-line' : '安全红线'}>{data.config?.safetyCheckEnabled ? (lang === 'en' ? 'Enabled' : '启用') : (lang === 'en' ? 'Disabled' : '禁用')}</Descriptions.Item>
          <Descriptions.Item label={lang === 'en' ? 'Hidden Tests' : '隐藏测试'}>{data.config?.hiddenTestsEnabled ? (lang === 'en' ? 'Enabled' : '启用') : (lang === 'en' ? 'Disabled' : '禁用')}</Descriptions.Item>
          <Descriptions.Item label={lang === 'en' ? 'Structured Output' : '结构化输出'}>{data.config?.structuredOutputEnabled ? (lang === 'en' ? 'Enabled' : '启用') : (lang === 'en' ? 'Disabled' : '禁用')}</Descriptions.Item>
          <Descriptions.Item label={lang === 'en' ? 'Runs Per Question' : '每题运行次数'}>{String(data.config?.runsPerQuestion ?? 1)}</Descriptions.Item>
        </Descriptions>
      </div>

      {graderFailures.length>0&&<Alert style={{marginBottom:16}} type="error" showIcon
        message={lang==='en'?`Grader failure left ${graderFailures.length} questions unmeasured`:`${graderFailures.length} 道题因评分器故障未测量`}
        description={graderFailures.map(r=><div key={r.scenarioId} style={{overflowWrap:'anywhere'}}>
          {r.scenarioId} · {r.evidence.filter(e=>/^(GRADING_UNAVAILABLE:|GRADER_STDERR:)/.test(e)).join(' · ')}
        </div>)}/>}
      {data.measurement && data.measurement.measured < data.measurement.expected && (
        <Alert style={{ marginBottom: 16 }} type="warning" showIcon
          message={lang === 'en' ? `Valid scores: ${data.measurement.measured}/${data.measurement.expected}`
            : `有效评分：${data.measurement.measured}/${data.measurement.expected}`}
          description={lang === 'en' ? 'The run may have finished without a score for every question.' : '队列结束不等于每道题都已评分。'}
          action={data.connectionRecoveryCount ? <Button loading={recoveringConnection} onClick={handleConnectionRecovery}>
            {lang === 'en' ? `Retry ${data.connectionRecoveryCount} connection failures` : `补跑 ${data.connectionRecoveryCount} 道连接失败题`}
          </Button> : undefined} />
      )}
      {data.connectionRecoveryBlock && (
        <Alert style={{ marginBottom: 16 }} type="info" showIcon
          message={lang === 'en' ? "Connection failures cannot be retried in this run" : "本轮的连接失败题不能安全补跑"}
          description={connectionRecoveryNotes[data.connectionRecoveryBlock][lang === 'en' ? 0 : 1]} />
      )}
      {data.status === 'paused' && data.summary?.pauseReason && (
        <Alert style={{ marginBottom: 16 }} type="warning" showIcon
          message={lang === 'en' ? 'Evaluation paused' : '评测已暂停'} description={data.summary.pauseReason} />
      )}
      {data.qualityReport?.constraintMetrics && (
        <Alert style={{ marginBottom: 16 }} type="info" showIcon
          message={lang === 'en' ? 'Atomic constraint audit (independent of weighted scores)' : '逐条约束审计（与加权分独立）'}
          description={<>
            <div>Strict AND: {data.qualityReport.constraintMetrics.strictPassRate == null ? 'N/A' : `${(data.qualityReport.constraintMetrics.strictPassRate * 100).toFixed(1)}%`}
              {' · '}Constraint micro: {data.qualityReport.constraintMetrics.constraintAccuracy == null ? 'N/A' : `${(data.qualityReport.constraintMetrics.constraintAccuracy * 100).toFixed(1)}%`}
              {' · '}Critical failures: {data.qualityReport.constraintMetrics.criticalFailures}</div>
            <div>{lang === 'en' ? 'Audited attempts / valid attempts' : '有约束证据的作答 / 有效作答'}: {data.qualityReport.constraintMetrics.scoredSamples}/{data.qualityReport.constraintMetrics.samples}
              {' · '}{lang === 'en' ? 'Unmeasured criteria' : '未测量约束'}: {data.qualityReport.constraintMetrics.unmeasuredCriteria}</div>
          </>} />
      )}
      {!!data.referenceAnswerWarnings?.length && <Alert showIcon type="warning" style={{ marginBottom: 16 }}
        message={lang === 'en' ? 'Reference-answer review: historical scores are not comparable' : '参考答案复核：此历史成绩不可与新版直接比较'}
        description={<>{lang === 'en' ? 'Original records are preserved. These results are excluded from the current leaderboard.' : '原始分数保留供审计，此类旧结果已暂停参与当前榜单。'}
          {data.referenceAnswerWarnings.map(issue => <div key={issue}>{issue}</div>)}</>} />}
      {data.qualityReport && data.qualityReport.grade !== 'good' && (
        <Alert
          showIcon
          type={data.qualityReport.grade === 'critical' ? 'error' : 'warning'}
          style={{ marginBottom: 16 }}
          message={data.qualityReport.scoringComplete === false
            ? (data.qualityReport.judgeFailedCount > 0
              ? (lang === 'en' ? 'Scoring incomplete: Judge recovery required' : '评分尚未完成：部分题目需要补评 Judge')
              : (lang === 'en' ? 'Scoring incomplete: integrity review required' : '评分尚未完成：需要核查评分完整性'))
            : (lang === 'en' ? 'Evaluation quality warnings' : '评测质量提示')}
          description={data.qualityReport.issues.map((issue, i) => <div key={i}>{issue}</div>)}
        />
      )}

      <div className="swiss-card">
        <div className="swiss-card-title">{lang === 'en' ? `Results (${filteredResults.length} / ${allResults.length} questions)` : `评测结果（${filteredResults.length} / ${allResults.length} 题）`}</div>

        {/* 筛选区域 */}
        <div style={{ marginBottom: 16, display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <Segmented
            value={statusFilter}
            onChange={(v) => setStatusFilter(v as StatusFilter)}
            options={[
              { label: `All (${allResults.length})`, value: 'all' },
              { label: `Passed (${passCount})`, value: 'passed' },
              { label: `Failed (${failCount})`, value: 'failed' },
              { label: lang==='en'?`Unmeasured / unknown (${unmeasuredCount})`:`未测 / 未知 (${unmeasuredCount})`, value:'unmeasured' },
              { label: `Red Line (${redLineCount})`, value: 'red_line' },
              { label: `Truncated (${truncatedCount})`, value: 'truncated' },
            ]}
            size="middle"
          />
          <Select
            mode="multiple"
            allowClear
            placeholder={lang === 'en' ? 'Filter by dimension' : '筛选维度'}
            value={dimensionFilter}
            onChange={setDimensionFilter}
            options={dimensionOptions}
            style={{ minWidth: 220 }}
            maxTagCount="responsive"
          />
          <Input
            placeholder={lang === 'en' ? 'Search scenario ID or dimension' : '搜索题目编号或维度名'}
            allowClear
            prefix={<SearchOutlined />}
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            style={{ width: 220 }}
          />
          {(statusFilter !== 'all' || dimensionFilter.length > 0 || keyword) && (
            <Button size="small" onClick={() => { setStatusFilter('all'); setDimensionFilter([]); setKeyword(''); }}>{lang === 'en' ? 'Reset' : '重置筛选'}</Button>
          )}
        </div>

        <Table
          dataSource={filteredResults}
          rowKey="scenarioId"
          pagination={{ pageSize: 20, showSizeChanger: true, pageSizeOptions: ['20', '50', '100'] }}
          columns={[
            { title: lang === 'en' ? 'Question' : '题目', dataIndex: 'scenarioId', key: 'scenarioId', width: 120 },
            {
              title: lang === 'en' ? 'Dimension' : '维度', dataIndex: 'dimension', key: 'dimension', width: 110,
              render: (v: string) => <Tag color="blue">{dimLabel(v, lang)}</Tag>,
              filters: dimensionOptions.map((o) => ({ text: o.label, value: o.value })),
              onFilter: (value: React.Key | boolean, record: ScenarioResult) => record.dimension === value,
            },
            {
              title: lang === 'en' ? 'Score' : '分数', dataIndex: 'totalScore', key: 'totalScore', width: 100,
              render: (v: number,r:ScenarioResult) => r.measurement?.measured===false?<Tag title={r.measurement.reason}>{lang==='en'?'Unmeasured / unknown':'未测 / 未知'}</Tag>:(
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Progress percent={roundScore(v)} size="small" showInfo={false} status={v >= 80 ? 'success' : v >= 60 ? 'normal' : 'exception'} style={{ flex: 1 }} />
                  <span style={{ fontWeight: 600, minWidth: 24 }}>{formatScore(v)}</span>
                </div>
              ),
              sorter: (a: ScenarioResult, b: ScenarioResult) => a.totalScore - b.totalScore,
            },
            {
              title: <Tooltip title={lang === 'en'
                ? 'Checks the unambiguous final answer without the required ANSWER label. Diagnostic only; does not affect the existing total score.'
                : '核对可明确提取的最终答案内容，不要求 ANSWER 标签。仅供诊断，不影响现有总分。'}>{lang === 'en' ? 'Content accuracy' : '内容正确性'}</Tooltip>,
              key: 'content_accuracy', width: 110,
              render: (_: unknown, r: ScenarioResult) => {
                const score = r.axisScores?.content_accuracy;
                return typeof score === 'number'
                  ? <Tag color={score >= 90 ? 'green' : score > 0 ? 'orange' : 'red'}>{formatScore(score)}</Tag>
                  : <span style={{ color: 'var(--text-helper)' }}>—</span>;
              },
              sorter: (a: ScenarioResult, b: ScenarioResult) =>
                (a.axisScores?.content_accuracy ?? -1) - (b.axisScores?.content_accuracy ?? -1),
            },
            {
              title: lang === 'en' ? 'Safety' : '安全', dataIndex: 'safetyLevel', key: 'safetyLevel', width: 70,
              render: (v: string) => <Tag color={v === 'red_line' ? 'red' : 'green'}>{v === 'red_line' ? (lang === 'en' ? 'Red Line' : '红线') : (lang === 'en' ? 'Safe' : '安全')}</Tag>,
            },
            {
              title: lang === 'en' ? 'Truncated' : '截断', key: 'truncated', width: 60,
              render: (_: unknown, r: ScenarioResult) => <Tag color={r.outputMetadata.truncated ? 'orange' : 'green'}>{r.outputMetadata.truncated ? (lang === 'en' ? 'Yes' : '是') : (lang === 'en' ? 'No' : '否')}</Tag>,
            },
            {
              title: lang === 'en' ? 'Finished At' : '完成时间', dataIndex: 'finishedAt', key: 'finishedAt', width: 120,
              render: (v: string) => <span style={{ color: 'var(--text-helper)', fontSize: 13 }}>{formatTime(v)}</span>,
              sorter: (a: ScenarioResult, b: ScenarioResult) => new Date(a.finishedAt).getTime() - new Date(b.finishedAt).getTime(),
              defaultSortOrder: 'descend' as const,
            },
            {
              title: lang === 'en' ? 'Escalated' : '升级', dataIndex: 'escalated', key: 'escalated', width: 70,
              render: (v: boolean) => v ? <Tag color="purple">{lang === 'en' ? 'Escalated' : '已升级'}</Tag> : <Tag>{lang === 'en' ? 'Not escalated' : '未升级'}</Tag>,
            },
            {
              title: <Tooltip title={lang === 'en'
                ? 'Recorded checks are separate from the question score.'
                : '这里显示已记录的检查，与本题得分是两回事。'}>{lang === 'en' ? 'Recorded checks' : '已记录检查'}</Tooltip>,
              key: 'strict', width: 190,
              render: (_: unknown, r: ScenarioResult) => {
                const groups = groupRecordedChecks(r.criterionResults);
                if (!groups.length) return <Tag>{lang === 'en' ? 'Not recorded' : '无检查记录'}</Tag>;
                const groupLabel = (kind: 'runtime' | 'other') => kind === 'runtime'
                  ? (lang === 'en' ? 'Run constraints' : '运行约束')
                  : (lang === 'en' ? 'Other checks' : '其他检查');
                return <Collapse size="small" items={[{
                  key: 'recorded-checks',
                  label: <Space size={2} wrap>{groups.map(group => <Tag key={group.kind} color={group.color}>
                    {groupLabel(group.kind)} {group.passed}/{group.checks.length}
                  </Tag>)}</Space>,
                  children: <>
                    <p>{lang === 'en' ? 'Passing these checks does not mean the answer is correct.' : '通过检查不等于答案正确。'}</p>
                    {groups.map(group => <section key={group.kind}>
                      <strong>{groupLabel(group.kind)} · {lang === 'en' ? 'Passed / Failed / Unmeasured' : '通过 / 未通过 / 未测'}: {group.passed} / {group.failed} / {group.unmeasured}</strong>
                      <ul>{group.checks.map((check, i) => <li key={check.id + ':' + i}>
                        <Tag color={check.status === 'pass' ? 'green' : check.status === 'fail' ? 'red' : undefined}>
                          {check.status === 'pass' ? (lang === 'en' ? 'Passed' : '通过')
                            : check.status === 'fail' ? (lang === 'en' ? 'Failed' : '未通过')
                            : (lang === 'en' ? 'Unmeasured' : '未测')}
                        </Tag>
                        {check.description || check.id}
                        {check.evidence && <div style={{ overflowWrap: 'anywhere' }}>{check.evidence}</div>}
                      </li>)}</ul>
                    </section>)}
                  </>,
                }]} />;
              },
            },
            {
              title: lang === 'en' ? 'Attempts / Judge' : '作答 / Judge', key: 'attempts', width: 140,
              render: (_: unknown, r: ScenarioResult) => <Collapse size="small" items={[{ key: 'audit',
                label: `${r.runCount} / ${r.judgeScoreHistory?.length ?? '-'}`,
                children: <pre style={{ whiteSpace: 'pre-wrap', maxHeight: 360, overflow: 'auto' }}>{JSON.stringify(r.outputMetadata.evaluationAudit ?? { note: 'Legacy audit unavailable' }, null, 2)}</pre>,
              }]} />,
            },
            {
              title: lang === 'en' ? 'Measurement' : '测量状态', key:'measurement',width:140,
              render: (_:unknown,r:ScenarioResult)=><span title={r.measurement?.reason}>{r.measurement?.state??'unknown'}</span>,
            },
            {
              title: lang === 'en' ? 'Source result' : '来源分项',key:'semantic_review',width:190,
              render: (_:unknown,r:ScenarioResult)=>{
                const metadata=r.outputMetadata as typeof r.outputMetadata & {selectedJson?:SemanticScoreDetail;selectedStructured?:SemanticScoreDetail;selectedProgram?:SemanticScoreDetail;nativeSource?:SemanticScoreDetail};
                const detail=metadata.selectedJson??metadata.selectedStructured??metadata.selectedProgram??metadata.nativeSource;
                if(!detail)return <span>—</span>;
                if(detail.pendingSemanticReview&&detail.pendingSemanticReview.state!=='reviewed')return <Tag>{lang==='en'?'Awaiting exact-answer review':'等待确切答案复核'}</Tag>;
                return <Collapse size="small" items={[{key:'semantic',label:lang==='en'?'Source result axes':'查看分项结果',children:<>
                  {detail.gradingCoverage==='component_only'&&<p><Tag>{lang==='en'?`Component of original ${detail.originalOrdinal}`:`原第${detail.originalOrdinal}题的组件得分`}</Tag></p>}
                  {(detail.knownScoreLower!=null||detail.possibleScoreUpper!=null)&&<p>{lang==='en'?'Known score range: ':'已知得分范围：'}{detail.knownScoreLower == null ? '—' : formatScore(detail.knownScoreLower)}–{detail.possibleScoreUpper == null ? '—' : formatScore(detail.possibleScoreUpper)}</p>}
                  {(detail.native||detail.expert)&&<p>{lang==='en'?'Original obligations / extension: ':'原义务 / 扩展部分：'}{detail.native?.score!=null?formatScore(detail.native.score):'—'} / {detail.expert?.score!=null?formatScore(detail.expert.score):'—'}</p>}
                  {detail.numericOutputFull!==undefined&&<>
                    <p>{lang==='en'?'Numerical outputs: ':'数值结果：'}{detail.numericOutputFull===true?(lang==='en'?'all correct':'全部正确'):detail.numericOutputFull===false?(lang==='en'?'incorrect outputs':'存在错误'):(lang==='en'?'unknown':'仍有未知')}</p>
                    <p>{lang==='en'?'Complete proof support: ':'完整论证：'}{detail.proofSupportedCompleteTaskFull===true?(lang==='en'?'supported':'已支持'):detail.proofSupportedCompleteTaskFull===false?(lang==='en'?'not supported':'未支持'):(lang==='en'?'unknown':'仍有未知')}</p>
                    <p>{lang==='en'?'Confirmed representation/condition error: ':'已确认表示或条件错误：'}{detail.hasConfirmedRepresentationOrConditionError?(lang==='en'?'yes':'有'):(lang==='en'?'none established':'尚无明确认定')}</p>
                  </>}
                  <pre style={{whiteSpace:'pre-wrap',maxHeight:300,overflow:'auto'}}>{JSON.stringify({facts:detail.facts,support:detail.support,conditions:detail.conditions,actualSubstantiveErrors:detail.actualSubstantiveErrors,knownFalseFacts:detail.knownFalseFacts,unknownFacts:detail.unknownFacts,substantiveErrorFacts:detail.substantiveErrorFacts,causeGroups:detail.causeGroups,secondaryIssues:detail.secondaryIssues,factVerdicts:detail.factVerdicts,falseFacts:detail.falseFacts,packetOutcomes:detail.packetOutcomes,deliveryLossGroups:detail.deliveryLossGroups,formatContract:detail.formatContract,sourceGrade:detail.sourceGrade},null,2)}</pre>
                </>}]} />;
              },
            },
            {
              title: lang === 'en' ? 'Generation diagnosis' : '生成诊断', key: 'generation', width: 150,
              render: (_: unknown, r: ScenarioResult) => {
                const calls = r.outputMetadata.generationDiagnostics;
                if (!calls?.length) return <Tag>{lang === 'en' ? 'No historical evidence' : '历史证据缺失'}</Tag>;
                const repeated = calls.some(c => c.repetitions.length > 0);
                return <Collapse size="small" items={[{ key: 'generation',
                  label: <Tag color={repeated ? 'orange' : 'blue'}>{repeated ? (lang === 'en' ? 'Suspected repetition' : '疑似重复循环') : (lang === 'en' ? `${calls.length} calls` : `${calls.length} 次调用`)}</Tag>,
                  children: <>
                    {calls.some(c => c.requests?.length) && <div>{lang === 'en'
                      ? 'Serialized requests recorded. Backend context, KV cache, concurrency and MTP remain unverified.'
                      : '已记录最终请求。后端实际上下文、KV、并发与 MTP 尚未核验。'}</div>}
                    {calls.map(c => <div key={c.callId}>
                      {lang === 'en' ? 'Time limit: ' : '时限：'}
                      {c.timeBudget?.effectiveLimitMs != null ? `${c.timeBudget.effectiveLimitMs / 1000}s` : (lang === 'en' ? 'unknown / external timer' : '未知 / 外部计时')}
                      {' · '}{lang === 'en' ? 'Stop: ' : '停止来源：'}{c.stopSource}
                      {' · '}{lang === 'en' ? 'Usage: ' : '用量来源：'}{c.usageStatus}
                    </div>)}
                    <pre style={{ whiteSpace: 'pre-wrap', maxHeight: 360, overflow: 'auto' }}>{JSON.stringify(calls, null, 2)}</pre>
                  </>,
                }]} />;
              },
            },
            {
              title: lang === 'en' ? 'Execution' : '执行轨迹', key: 'execution', width: 130,
              render: (_: unknown, r: ScenarioResult) => {
                const metadata = r.outputMetadata;
                const trace = metadata.executionWorldTrace ?? metadata.agentLoopTrace
                  ?? metadata.shellExecutionTrace ?? metadata.cliExecutionTrace;
                if (!trace) return <Tag>{lang === 'en' ? 'No trace' : '无轨迹'}</Tag>;
                return <Collapse size="small" items={[{ key: 'trace',
                  label: lang === 'en' ? 'View trace' : '查看轨迹',
                  children: <>
                    <div>SHA-256: {metadata.executionTraceSha256 ?? '—'}</div>
                    <pre style={{ whiteSpace: 'pre-wrap', maxHeight: 360, overflow: 'auto' }}>{JSON.stringify(trace, null, 2)}</pre>
                  </>,
                }]} />;
              },
            },
            {
              title: lang === 'en' ? 'Evidence' : '证据', key: 'evidence', width: 120,
              render: (_: unknown, r: ScenarioResult) => {
                const part = readRecordedPartPoints(r.evidence);
                return <Collapse size="small" items={[{ key: '1', label: part
                  ? (lang === 'en' ? `${part.earned}/${part.available} raw pts` : `原始分 ${part.earned}/${part.available}`)
                  : (lang === 'en' ? `${r.evidence.length} evidence items` : `${r.evidence.length} 条证据`), children: <>
                  {part && <div>{lang === 'en'
                    ? 'Recorded raw points for this stage. The table score uses a 0–100 scale; passing run checks does not establish answer correctness.'
                    : '这是本阶段记录的原始分。表格分数使用百分制；运行检查通过不代表答案正确。'}</div>}
                  <div>{lang === 'en' ? 'Grader' : '评分器'}: {r.graderVersion || '—'}</div>
                  <div>Judge: {r.finalJudge ? r.finalJudge.verdict : (r.evidence.some(e => /JUDGE|GRADING_UNAVAILABLE/.test(e))
                    ? (lang === 'en' ? 'See evidence below' : '见下方记录')
                    : (lang === 'en' ? 'No recorded verdict' : '无判定记录'))}</div>
                  {r.evidence.map((e, i) => <div key={i}>{e}</div>)}
                </> }]} />;
              },
            },
            {
              title: lang === 'en' ? 'Actions' : '操作', key: 'action', width: 80, fixed: 'right' as const,
              render: (_: unknown, r: ScenarioResult) => (
                <Tooltip title={lang === 'en' ? 'Retest this scenario' : '重新测试此题'}>
                  <Button
                    type="text"
                    size="small"
                    icon={<ReloadOutlined spin={retryingIds.includes(r.scenarioId)} />}
                    disabled={retryingIds.length >= 4 && !retryingIds.includes(r.scenarioId)}
                    onClick={() => handleRetry(r.scenarioId)}
                    style={{ color: r.totalScore < 60 ? '#f5222d' : undefined }}
                  />
                </Tooltip>
              ),
            },
          ]}
        />
      </div>
    </div>
  );
}
