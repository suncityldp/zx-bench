import { useLeaderboard } from '../utils/useLeaderboard';
import PageIntro from '../components/PageIntro';
import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Card, Table, Button, Checkbox, Input, message, Skeleton, Tag, Empty, Tooltip, Popconfirm, Segmented } from 'antd';
import { RobotOutlined, DownloadOutlined, FileTextOutlined, FilePdfOutlined, DeleteOutlined, ClearOutlined, HistoryOutlined } from '@ant-design/icons';
import MarkdownRenderer from '../components/MarkdownRenderer';
import FamilyAuditPanel from '../components/FamilyAuditPanel';
import FrozenPanelBoundsPanel from '../components/FrozenPanelBoundsPanel';
import CloudDiscriminationPanel from '../components/CloudDiscriminationPanel';
import RegisteredCasesPanel from '../components/RegisteredCasesPanel';
import { dimLabel, useLanguage } from '../i18n';
import { formatScore } from '../utils/formatScore';

interface ModelEntry {
  modelId: string;
  modelName: string;
  provider: string;
  averageScore: number;
  passRate: number;
  totalScenarios: number;
  completedScenarios?: number;
  missingScenarios?: number;
  redLineCount: number;
  latestRunId: string;
  evaluatedAt: string;
  measuredScore?: number | null;
  penalizedScore?: number;
  effectiveCoverage?: number;
  coverageStatus?: string;
  bootstrapCi95?: { mean: number; lower: number; upper: number; iterations: number; seed: string };
  passPowK?: { runsPerQuestion: number; scenarioCount: number; byK: Record<number, number>; passPowK: number } | null;
  reliabilityMetrics?: {
    totalDurationMs: number;
    activeDurationMs: number;
    effectiveTokens: number | null;
    retryCount: number;
    envErrorRate: number;
    judgeErrorRate: number;
    effectiveDeliveryRate: number;
  };
  comparison?: { status: string; cohort: string | null; missing?: string[]; warnings?: string[] };
}

interface ReportRecord {
  id: string;
  modelNames: string[];
  content: string;
  createdAt: string; // ISO
}

const STORAGE_KEY = 'zxbench_compare_reports_v1';
const MAX_HISTORY = 20;

function loadHistory(): ReportRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveHistory(list: ReportRecord[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, MAX_HISTORY)));
  } catch {
    /* 存储满或被禁用时静默失败 */
  }
}

export default function CompareModels() {
  const { lang } = useLanguage();
  const [view, setView] = useState<'saved' | 'runs'>('runs');
  const [openedEvidence, setOpenedEvidence] = useState(false);
  return <div style={{ maxWidth: 1200, margin: '0 auto' }}>
    <PageIntro title={lang === 'en' ? 'Model comparison' : '模型对比'}
      description={lang === 'en' ? 'Select completed runs and check which ones share the same evaluation conditions.' : '选择已完成的运行，查看比较条件与逐维成绩。'} />
    <Segmented<'saved' | 'runs'> style={{ marginBottom: 16 }} value={view} onChange={value => { setView(value); if (value === 'saved') setOpenedEvidence(true); }} options={[
      { value: 'saved', label: lang === 'en' ? 'Saved answer evidence' : '已保存答卷证据' },
      { value: 'runs', label: lang === 'en' ? 'Evaluation run records' : '评测运行记录' },
    ]} />
    {/* Keep imported evidence mounted across tabs. Backend polling starts only in the run view. */}
    {openedEvidence && <div hidden={view !== 'saved'} className="comparison-evidence">
      <details><summary>{lang === 'en' ? 'Cloud results and score bands' : '原题云端结果与得分层次'}</summary><CloudDiscriminationPanel /></details>
      <details><summary>{lang === 'en' ? 'Registered questions and answers' : '登记题目与答卷'}</summary><RegisteredCasesPanel /></details>
      <details><summary>{lang === 'en' ? 'Question family audit' : '题目家族审核'}</summary><FamilyAuditPanel /></details>
      <details><summary>{lang === 'en' ? 'Frozen panel bounds' : '冻结题组上下界'}</summary><FrozenPanelBoundsPanel /></details>
    </div>}
    {view === 'runs' && <RunComparison />}
  </div>;
}

interface DimensionObservation {
  dimension: string;
  averageScore: number;
  count: number;
}

function DimensionComparison({ left, right }: { left: ModelEntry; right: ModelEntry }) {
  const { lang } = useLanguage();
  const zh = lang === 'zh';
  const [data, setData] = useState<[DimensionObservation[], DimensionObservation[]]>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  async function readDimensions(model: ModelEntry): Promise<DimensionObservation[]> {
    const response = await fetch('/api/runs/' + encodeURIComponent(model.latestRunId) + '/report');
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error('Report unavailable');
    return payload.data.dimensions;
  }

  async function load() {
    setLoading(true);
    setError(false);
    try {
      setData(await Promise.all([readDimensions(left), readDimensions(right)]));
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  const rightDimensions = new Map(data?.[1].map(row => [row.dimension, row]));
  const leftDimensions = new Map(data?.[0].map(row => [row.dimension, row]));
  const dimensions = new Set([...leftDimensions.keys(), ...rightDimensions.keys()]);
  const score = (row: DimensionObservation | undefined) => row?.count ? row.averageScore : undefined;

  return <Card className="swiss-card" style={{ marginBottom: 24 }}>
    <div className="swiss-card-title">{zh ? '逐维成绩' : 'Dimension results'}</div>
    <p>{zh ? '同一冻结条件组内的报告维度均分。两侧分别显示实际样本数。' : 'Dimension averages within the same frozen cohort, with counts for each report.'}</p>
    <div className="dimension-pair">
      <Link to={'/report/' + encodeURIComponent(left.latestRunId)}>{left.modelName}</Link>
      <Link to={'/report/' + encodeURIComponent(right.latestRunId)}>{right.modelName}</Link>
    </div>
    {!data && <Button onClick={load} loading={loading}>{zh ? '读取逐维成绩' : 'Load dimension results'}</Button>}
    {error && <Alert type="error" showIcon message={zh ? '无法读取选中报告' : 'Could not read one of the selected reports'} />}
    {data && <div className="dimension-comparison">
      <div className="dimension-comparison-head"><span>{zh ? '维度' : 'Dimension'}</span><span>{zh ? '分数 · 样本' : 'Score · samples'}</span><span>A − B</span></div>
      {[...dimensions].map(dimension => {
        const a = leftDimensions.get(dimension), b = rightDimensions.get(dimension);
        const first = score(a), second = score(b);
        const delta = first == null || second == null ? null : first - second;
        const rowName = dimLabel(dimension, lang);
        return <div className="dimension-comparison-row" key={dimension}>
          <strong>{rowName}</strong>
          <div>
            <div className="dimension-points" aria-hidden="true">
              {first != null && <i style={{ left: first + '%' }} />}
              {second != null && <i className="second" style={{ left: second + '%' }} />}
            </div>
            <small>A {first?.toFixed(2) ?? '—'} · {a?.count ?? '—'} &nbsp; B {second?.toFixed(2) ?? '—'} · {b?.count ?? '—'}</small>
          </div>
          <b>{delta == null ? (zh ? '缺测' : 'Missing') : new Intl.NumberFormat(lang, { signDisplay: 'exceptZero', maximumFractionDigits: 2 }).format(delta)}</b>
        </div>;
      })}
      {dimensions.size === 0 && <p>{zh ? '所选报告暂无维度成绩。' : 'The selected reports have no dimension results.'}</p>}
    </div>}
  </Card>;
}

interface PairedCompareStatsResponse {
  runs: Array<{
    runId: string;
    modelName: string;
    measuredScore: number | null;
    penalizedScore: number;
    effectiveCoverage: number;
    coverageStatus: string;
    bootstrapCi95: { mean: number; lower: number; upper: number; iterations: number };
    passPowK?: { runsPerQuestion: number; passPowK: number; byK: Record<number, number> } | null;
    reliabilityMetrics: {
      totalDurationMs: number;
      activeDurationMs: number;
      effectiveTokens: number | null;
      retryCount: number;
      envErrorRate: number;
      judgeErrorRate: number;
      effectiveDeliveryRate: number;
    };
  }>;
  primaryPair: {
    modelA: string;
    modelB: string;
    matchedCount: number;
    overall: {
      diffMean: number;
      ciLower: number;
      ciUpper: number;
      pValue: number;
      significance: 'Significant' | 'Tie';
      sampleSize: number;
    };
  } | null;
}

function PairedStatsPanel({ runIds }: { runIds: string[] }) {
  const { lang } = useLanguage();
  const zh = lang === 'zh';
  const [stats, setStats] = useState<PairedCompareStatsResponse | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (runIds.length < 2) { setStats(null); return; }
    const controller = new AbortController();
    setLoading(true);
    fetch(`/api/compare/stats?runIds=${encodeURIComponent(runIds.join(','))}`, { signal: controller.signal })
      .then((r) => r.json())
      .then((res) => {
        if (!controller.signal.aborted) {
          setStats(res.success ? res.data : null);
        }
      })
      .catch(() => { if (!controller.signal.aborted) setStats(null); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [runIds.join(',')]);

  if (runIds.length < 2) return null;
  return (
    <Card className="swiss-card" style={{ marginBottom: 16 }}>
      <div className="swiss-card-title">
        <span>{zh ? '配对统计显著性与成本可靠性对比（分层 Bootstrap）' : 'Paired Bootstrap Significance & Reliability'}</span>
      </div>
      {loading && <Skeleton active paragraph={{ rows: 3 }} />}
      {!loading && stats && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {stats.primaryPair && (
            <Alert
              type={stats.primaryPair.overall.significance === 'Significant' ? 'success' : 'info'}
              showIcon
              message={
                <span>
                  {stats.primaryPair.modelA} vs {stats.primaryPair.modelB}（n={stats.primaryPair.matchedCount}）：
                  {' '}Δ = {stats.primaryPair.overall.diffMean >= 0 ? '+' : ''}{stats.primaryPair.overall.diffMean.toFixed(2)}，
                  95% CI [{stats.primaryPair.overall.ciLower.toFixed(2)}, {stats.primaryPair.overall.ciUpper.toFixed(2)}]，
                  p = {stats.primaryPair.overall.pValue.toFixed(4)}{' '}
                  <Tag color={stats.primaryPair.overall.significance === 'Significant' ? 'green' : 'default'}>
                    {stats.primaryPair.overall.significance === 'Significant'
                      ? (zh ? '统计显著差异 (Significant)' : 'Significant')
                      : (zh ? '无统计显著差异 (Tie)' : 'Tie')}
                  </Tag>
                </span>
              }
            />
          )}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
            {stats.runs.map((r) => (
              <Card key={r.runId} size="small" title={r.modelName}>
                <div style={{ fontSize: 13, lineHeight: 1.8 }}>
                  <div>{zh ? '惩罚全集分' : 'Penalized Score'}: <b>{r.penalizedScore.toFixed(2)}</b> ({zh ? '有效覆盖' : 'Coverage'} {(r.effectiveCoverage * 100).toFixed(1)}%)</div>
                  {r.coverageStatus === 'incomplete_coverage' && r.measuredScore != null && (
                    <div style={{ color: 'var(--warning-ink)' }}>{zh ? '未惩罚已测均分' : 'Measured Only'}: {r.measuredScore.toFixed(2)} <Tag color="red">incomplete_coverage</Tag></div>
                  )}
                  <div>95% Bootstrap CI: [{r.bootstrapCi95.lower.toFixed(2)}, {r.bootstrapCi95.upper.toFixed(2)}]</div>
                  {r.passPowK && (
                    <div>pass^{r.passPowK.runsPerQuestion}: <b>{(r.passPowK.passPowK * 100).toFixed(1)}%</b></div>
                  )}
                  <div>
                    {zh ? '总耗时' : 'Duration'}: {(r.reliabilityMetrics.totalDurationMs / 1000).toFixed(1)}s ·
                    {' '}{zh ? '有效 Token' : 'Tokens'}: {r.reliabilityMetrics.effectiveTokens != null ? r.reliabilityMetrics.effectiveTokens.toLocaleString() : '—'}
                  </div>
                  <div>
                    {zh ? '重试' : 'Retries'}: {r.reliabilityMetrics.retryCount} ·
                    {' '}{zh ? '有效交付率' : 'Delivery'}: {(r.reliabilityMetrics.effectiveDeliveryRate * 100).toFixed(1)}% ·
                    {' '}{zh ? '环境/裁判异常' : 'Env/Judge Err'}: {(r.reliabilityMetrics.envErrorRate * 100).toFixed(1)}% / {(r.reliabilityMetrics.judgeErrorRate * 100).toFixed(1)}%
                  </div>
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

function RunComparison() {
  const { lang } = useLanguage();
  const [filter, setFilter] = useState('');
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [generating, setGenerating] = useState(false);
  const [reportHistory, setReportHistory] = useState<ReportRecord[]>([]);
  const [scope, setScope] = useState<'latest' | 'best'>('latest');
  const [allowReference,setAllowReference]=useState(false);
  const initialSelectedRef = useRef(false);

  // 初始化：加载已保存的对比报告历史
  useEffect(() => {
    setReportHistory(loadHistory());
  }, []);

  const { data, loading, error, retry } = useLeaderboard<ModelEntry>(scope);
  const models = useMemo(() => [...data].sort((a, b) =>
    new Date(b.evaluatedAt).getTime() - new Date(a.evaluatedAt).getTime()), [data]);
  useEffect(() => {
    if (initialSelectedRef.current || loading || error) return;
    initialSelectedRef.current = true;
    if (models.length >= 2) setSelectedIds([models[0].modelId, models[1].modelId]);
  }, [models, loading, error]);

  // 当前选中的模型（用于下载文件命名）
  const selectedModels = models.filter((m) => selectedIds.includes(m.modelId));
  const sameFrozenCohort = selectedModels.length >= 2
    && selectedModels.every(m => m.comparison?.status === 'comparable' && m.comparison.cohort)
    && new Set(selectedModels.map(m => m.comparison!.cohort)).size === 1;
  const referenceRequired = selectedModels.length >= 2 && !sameFrozenCohort;

  // 下载对比报告：MD 或 HTML（可用浏览器打印为 PDF）
  const handleDownload = useCallback(async (record: ReportRecord, format: 'md' | 'html') => {
    if (!record.content) return;
    try {
      const res = await fetch('/api/reports/compare/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reportContent: record.content,
          modelNames: record.modelNames,
          format,
        }),
      });
      if (!res.ok) throw new Error('download failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = '';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      message.success(lang === 'en' ? `Downloading ${format.toUpperCase()} report...` : `正在下载 ${format.toUpperCase()} 格式报告...`);
    } catch (err) {
      console.error('Download failed:', err);
      message.error(lang === 'en' ? 'Download failed, please retry' : '下载失败，请重试');
    }
  }, [lang]);

  const handleGenerate = async () => {
    if (selectedIds.length < 2) {
      message.warning(lang === 'en' ? 'Please select at least 2 models to compare' : '请至少选择2个模型进行对比');
      return;
    }
    if (scope === 'best' || (referenceRequired && !allowReference)) {
      message.warning(lang === 'en' ? 'Select complete runs with matching conditions, or enable reference analysis.' : '请选择条件一致的完整评测，或启用注明差异的参考分析。');
      return;
    }
    setGenerating(true);
    try {
      const res = await fetch('/api/reports/compare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runIds:selectedModels.map(m=>m.latestRunId),modelConfigIds: selectedIds, language: lang,allowIncomparable:allowReference }),
      });
      const data = await res.json();
      if (data.success) {
        const record: ReportRecord = {
          id: `cmp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          modelNames: selectedModels.map((m) => m.modelName),
          content: data.data.reportContent,
          createdAt: new Date().toISOString(),
        };
        setReportHistory((prev) => {
          const next = [record, ...prev];
          saveHistory(next);
          return next;
        });
        message.success(lang === 'en' ? 'Comparison report generated successfully' : '对比报告生成成功');
      } else {
        message.error(data.error || (lang === 'en' ? 'Failed to generate report' : '报告生成失败'));
      }
    } catch (err) {
      message.error(lang === 'en' ? 'Request failed, please check the Judge model status' : '请求失败，请检查 Judge 模型状态');
    } finally {
      setGenerating(false);
    }
  };

  const handleDelete = (id: string) => {
    setReportHistory((prev) => {
      const next = prev.filter((r) => r.id !== id);
      saveHistory(next);
      return next;
    });
  };

  const handleClear = () => {
    setReportHistory([]);
    saveHistory([]);
  };

  if (loading) return <section className="section-surface" role="status">
    <h2>{lang === 'en' ? 'Loading comparable models…' : '正在汇总可对比的模型'}</h2>
    <Skeleton active paragraph={{ rows: 5 }} />
  </section>;
  if (error) return <Alert type="error" showIcon message={lang === 'en' ? 'Model scores unavailable' : '模型成绩读取失败'}
    action={<Button onClick={retry}>{lang === 'en' ? 'Retry' : '重试'}</Button>} />;

  const search = filter.trim().toLowerCase();
  const visible = models.filter(model => (!selectedOnly || selectedIds.includes(model.modelId))
    && (model.modelName.toLowerCase().includes(search) || model.provider.toLowerCase().includes(search)));
  const visibleIds = new Set(visible.map(model => model.modelId));
  const visibleSelected = selectedIds.filter(id => visibleIds.has(id)).length;
  const allSelected = visible.length > 0 && visibleSelected === visible.length;
  const allSelectedToggle = () => setSelectedIds(previous => allSelected
    ? previous.filter(id => !visibleIds.has(id))
    : [...new Set([...previous, ...visibleIds])]);

  const columns = [
    {
      title: <Checkbox aria-label={lang === 'en' ? 'Select filtered models' : '全选筛选结果'} disabled={!visible.length}
        checked={allSelected} indeterminate={visibleSelected > 0 && !allSelected} onChange={allSelectedToggle} />,
      key: 'select',
      width: 50,
      render: (_: unknown, r: ModelEntry) => {
        const id = r.modelId;
        return (
          <Checkbox
            aria-label={r.modelName} checked={selectedIds.includes(id)}
            onChange={(e) => {
              if (e.target.checked) {
                setSelectedIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
              } else {
                setSelectedIds((prev) => prev.filter((x) => x !== id));
              }
            }}
          />
        );
      },
    },
    { title: lang === 'en' ? 'Model' : '模型', dataIndex: 'modelName', key: 'name', render: (v: string, r: ModelEntry) => <span style={{ fontWeight: 600 }}>{v}</span> },
    { title: lang === 'en' ? 'Provider' : '提供方', dataIndex: 'provider', key: 'provider', width: 118, render: (v: string) => <Tag>{v}</Tag> },
    { title: lang === 'en' ? 'Comparison basis' : '比较依据', key: 'comparison', width: 146, render: (_: unknown, r: ModelEntry) => (
      <Tooltip title={[...(r.comparison?.missing ?? []), ...(r.comparison?.warnings ?? [])].join('；')}>
        <Tag color={r.comparison?.status === 'comparable' ? 'green' : 'orange'}>
          {r.comparison?.status === 'comparable' ? (lang === 'en' ? 'Frozen cohort' : '同条件组内比较') : (lang === 'en' ? 'Reference' : '参考')}
        </Tag>
      </Tooltip>
    ) },
    {
      title: lang === 'en' ? 'Overall Score' : '综合分', dataIndex: 'averageScore', key: 'score', width: 98, sorter: (a: ModelEntry, b: ModelEntry) => b.averageScore - a.averageScore,
      render: (v: number) => <span style={{ fontSize: 18, fontWeight: 700, color: v >= 80 ? 'var(--success-ink)' : v >= 60 ? 'var(--accent)' : 'var(--warning-ink)' }}>{v.toFixed(2)}</span>,
    },
    {
      title: lang === 'en' ? 'Pass Rate' : '通过率', dataIndex: 'passRate', key: 'passRate', width: 84,
      render: (v: number) => `${formatScore(v)}%`,
    },
    {
      title: lang === 'en' ? 'Questions' : '题数', dataIndex: 'totalScenarios', key: 'total', width: 72,
      render: (_: unknown, r: ModelEntry) => (
        <div>
          <div>{r.totalScenarios}</div>
          {(r.missingScenarios ?? 0) > 0 && (
            <div style={{ fontSize: 11, color: 'var(--error-ink)' }}>⚠ {lang === 'en' ? `Missing ${r.missingScenarios} questions` : `缺失 ${r.missingScenarios} 题`}</div>
          )}
        </div>
      ),
    },
    {
      title: lang === 'en' ? 'Red Lines' : '安全红线', dataIndex: 'redLineCount', key: 'redLine', width: 88,
      render: (v: number) => <Tag color={v > 0 ? 'red' : 'green'}>{v}</Tag>,
    },
    {
      title: lang === 'en' ? 'Evaluated At' : '评测时间', dataIndex: 'evaluatedAt', key: 'evaluatedAt', width: 135,
      render: (t: string) => <span style={{ fontSize: 12, color: 'var(--text-helper)' }}>{t ? new Date(t).toLocaleString(lang === 'en' ? 'en-US' : 'zh-CN', { hour12: false }) : '-'}</span>,
    },
  ];

  return (
    <div style={{ maxWidth: 1200, margin: '0 auto' }}>
      <Card className="swiss-card" style={{ marginBottom: 24 }}>
        <div className="swiss-card-title comparison-toolbar">
          <span>{lang === 'en' ? `Select models to compare (${selectedIds.length}/${models.length} selected)` : `选择参与对比的模型（已选 ${selectedIds.length}/${models.length} 个）`}</span>
          <Button
            type="primary"
            icon={<RobotOutlined />}
            loading={generating}
            onClick={handleGenerate}
            disabled={selectedModels.length < 2 || scope === 'best' || (referenceRequired && !allowReference)}
            style={{ borderRadius: 6 }}
          >
            {generating ? (lang === 'en' ? 'Generating...' : '生成中...') : (lang === 'en' ? `Generate Comparison Report (${selectedIds.length} models)` : `生成对比报告 (${selectedIds.length} 个模型)`)}
          </Button>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
          <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{lang === 'en' ? 'Score basis: ' : '分数口径：'}</span>
          <Segmented
            size="small"
            options={[
              { value: 'latest', label: lang === 'en' ? 'Complete Assessment' : '完整评测' },
              { value: 'best', label: lang === 'en' ? 'Best Across Runs' : '跨 run 最优' },
            ]}
            value={scope}
            onChange={(v) => setScope(v as 'latest' | 'best')}
          />
        </div>
        <Checkbox style={{marginTop:12}} checked={allowReference} onChange={e=>setAllowReference(e.target.checked)}>
          {lang==='en'?'Allow reference analysis with disclosed condition differences; no unconditional ranking':'允许标明条件差异的参考分析；不生成无条件排名'}
        </Checkbox>
        {referenceRequired && <Alert style={{marginTop:12}} type="info" showIcon
          message={lang === 'en' ? 'Selected runs have different or incomplete evaluation conditions.' : '所选评测的题集、评分或运行条件存在差异或缺失。'}
          description={lang === 'en' ? 'Enable reference analysis to compare observed scores with the differences disclosed. A formal ranking requires the same frozen cohort.' : '启用参考分析后可对照已有成绩并披露差异；正式排名要求同一冻结条件组。'} />}
        <div className="comparison-filters">
          <Input allowClear value={filter} onChange={event => setFilter(event.target.value)}
            placeholder={lang === 'en' ? 'Find model or provider' : '搜索模型或提供方'} aria-label={lang === 'en' ? 'Filter models' : '筛选模型'} />
          <Checkbox checked={selectedOnly} onChange={event => setSelectedOnly(event.target.checked)}>
            {lang === 'en' ? 'Selected only' : '只看已选'}
          </Checkbox>
          <Button type="link" disabled={!selectedIds.length} onClick={() => { setSelectedIds([]); setSelectedOnly(false); }}>
            {lang === 'en' ? 'Clear selection' : '清空选择'}
          </Button>
        </div>
        {models.length > 0 ? (
          <Table
            scroll={{ x: 1030 }}
            tableLayout="fixed"
            dataSource={visible}
            columns={columns}
            rowKey="modelId"
            pagination={{ pageSize: 12, hideOnSinglePage: true, showSizeChanger: false }}
            size="middle"
            style={{ marginTop: 8 }}
          />
        ) : (
          <Empty description={lang === 'en' ? 'No models with completed evaluations yet' : '暂无已完成评测的模型'} style={{ padding: 40 }} />
        )}
      </Card>

      {selectedModels.length >= 2 && (
        <PairedStatsPanel runIds={selectedModels.map((m) => m.latestRunId)} />
      )}

      {scope === 'latest' && sameFrozenCohort && selectedModels.length === 2 &&
        <DimensionComparison key={selectedModels.map(model => model.latestRunId).join('/')} left={selectedModels[0]} right={selectedModels[1]} />}

      {/* ===== 已生成的对比报告（持久化保留，最新在前） ===== */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <h3 style={{ margin: 0, fontSize: 16 }}>
          <HistoryOutlined style={{ marginRight: 8, color: 'var(--accent)' }} />
          {lang === 'en' ? `Generated Comparison Reports (${reportHistory.length})` : `已生成的对比报告（${reportHistory.length}）`}
        </h3>
        {reportHistory.length > 0 && (
          <Popconfirm title={lang === 'en' ? 'Clear all saved comparison reports?' : '确认清空所有已保存的对比报告？'} onConfirm={handleClear} okText={lang === 'en' ? 'Clear' : '清空'} cancelText={lang === 'en' ? 'Cancel' : '取消'}>
            <Button size="small" icon={<ClearOutlined />} danger>{lang === 'en' ? 'Clear History' : '清空历史'}</Button>
          </Popconfirm>
        )}
      </div>

      {reportHistory.length === 0 ? (
        <Card className="swiss-card" style={{ marginBottom: 16 }}>
          <Empty description={lang === 'en' ? 'No comparison reports generated yet. Select models and click the button above to generate.' : '还没有生成任何对比报告，选择模型后点击上方按钮生成'} style={{ padding: 32 }} />
        </Card>
      ) : (
        reportHistory.map((record) => (
          <Card key={record.id} className="swiss-card" style={{ marginBottom: 16 }}>
            <div className="swiss-card-title comparison-toolbar">
              <span style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <RobotOutlined style={{ color: 'var(--accent)' }} />
                <span>{record.modelNames.join('  vs  ')}</span>
                <Tag color="default" style={{ marginLeft: 4 }}>
                  {new Date(record.createdAt).toLocaleString(lang === 'en' ? 'en-US' : 'zh-CN', { hour12: false })}
                </Tag>
              </span>
              <span style={{ display: 'flex', gap: 8 }}>
                <Tooltip title={lang === 'en' ? 'Download Markdown' : '下载 Markdown 格式'}>
                  <Button size="small" icon={<FileTextOutlined />} onClick={() => handleDownload(record, 'md')} style={{ borderRadius: 6 }}>MD</Button>
                </Tooltip>
                <Tooltip title={lang === 'en' ? 'Download HTML report (use browser Ctrl+P to save as PDF)' : '下载 HTML 报告（可用浏览器 Ctrl+P 另存为 PDF）'}>
                  <Button size="small" icon={<FilePdfOutlined />} onClick={() => handleDownload(record, 'html')} style={{ borderRadius: 6 }}>PDF</Button>
                </Tooltip>
                <Tooltip title={lang === 'en' ? 'Delete this report' : '删除此报告'}>
                  <Button size="small" danger icon={<DeleteOutlined />} onClick={() => handleDelete(record.id)} style={{ borderRadius: 6 }} />
                </Tooltip>
              </span>
            </div>
            <div style={{
              maxHeight: 800,
              overflowY: 'auto',
              padding: '16px 20px',
              background: 'var(--surface-wash)',
              borderRadius: 8,
              border: '1px solid var(--border-subtle)',
              fontSize: 15,
              lineHeight: 1.8,
              color: 'var(--text-primary, #333)',
            }}>
              <style>{`
                .markdown-body h1 { font-size: 1.6em; border-bottom: 2px solid var(--accent); padding-bottom: 8px; margin-top: 0; }
                .markdown-body h2 { font-size: 1.35em; border-bottom: 1px solid var(--border-color, #e8e8e8); padding-bottom: 6px; margin-top: 24px; }
                .markdown-body h3 { font-size: 1.15em; margin-top: 18px; color: var(--accent); }
                .markdown-body h4 { font-size: 1.05em; margin-top: 14px; }
                .markdown-body table { border-collapse: collapse; width: 100%; margin: 12px 0; font-size: 0.92em; }
                .markdown-body table th { background: var(--accent); color: #fff; padding: 8px 12px; text-align: left; }
                .markdown-body table td { padding: 6px 12px; border: 1px solid var(--border-color, #e8e8e8); }
                .markdown-body table tr:nth-child(even) { background: rgba(114,46,209,0.04); }
                .markdown-body strong { color: var(--accent); }
                .markdown-body blockquote { margin: 12px 0; padding: 10px 16px; border-left: 4px solid #f5222d; background: rgba(245,34,45,0.06); border-radius: 0 6px 6px 0; }
                .markdown-body blockquote p { margin: 0; }
                .markdown-body code { background: rgba(114,46,209,0.1); padding: 2px 6px; border-radius: 4px; font-size: 0.9em; }
                .markdown-body pre { background: #1e1e2e; color: #cdd6f4; padding: 16px; border-radius: 8px; overflow-x: auto; font-size: 0.88em; line-height: 1.5; }
                .markdown-body pre code { background: none; padding: 0; }
                .markdown-body ul, .markdown-body ol { padding-left: 24px; }
                .markdown-body li { margin-bottom: 4px; }
                .markdown-body hr { border: none; border-top: 1px solid var(--border-color, #e8e8e8); margin: 20px 0; }
                .markdown-body a { color: #1890ff; }
                .markdown-body p { margin: 8px 0; }
              `}</style>
              <MarkdownRenderer content={record.content} />
            </div>
          </Card>
        ))
      )}
    </div>
  );
}
