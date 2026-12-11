import PageIntro from '../components/PageIntro';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Table, Tag, Card, Tooltip, Segmented, Alert, Grid, Button } from 'antd';
import { TrophyOutlined, InfoCircleOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import ScoreFormulaTooltip from '../components/ScoreFormulaTooltip';
import { useLanguage, dimLabel } from '../i18n';
import { generationConfigDisplay } from '../utils/generationConfigDisplay';

/** 维度 key 的规范展示顺序（展示标签统一走 i18n 的 dimLabel） */
const DIMENSION_LABELS: Record<string, string> = {
  program: '编程能力',
  reasoning_math: '推理与数学',
  safety_authority: '安全与权限',
  cli_deep_tasks: '深度命令行任务',
  data_extraction: '数据抽取',
  agent_workflow: '智能体工作流',
  instruction_following: '指令遵循',
  tool_cli_workflow: '工具/CLI/工作流',
  agent_loop: '多轮工具闭环',
  agent_execution: '智能体任务执行',
  office: '办公文件交付',
  hallucination_resistance: '幻觉抵抗',
  structured_output: '结构化输出',
};

interface DimensionScore {
  avg: number;
  count: number;
  passRate: number | null;
  redLine: number;
}

interface LeaderboardEntry {
  comparison?:{cohort:string|null;rank:number|null;status:string;missing:string[];warnings?:string[]};
  measurement?:{byState:Record<string,number>;measured:number;expected:number;scopeMismatch?:{excess:number}};
  componentScores?:Record<string,DimensionScore>;
  modelId: string;
  modelName: string;
  provider: string;
  reasoningModel?: boolean;
  maxTokens?: number;
  truncationRate?: number;
  totalScenarios: number;
  completedScenarios?: number;
  missingScenarios?: number;
  averageScore: number;
  passRate: number;
  passCount: number;
  redLineCount: number;
  dimensionScores: Record<string, DimensionScore>;
  runCount: number;
  evaluatedAt: string;
  latestRunId: string;
}

function scoreColor(score: number): string {
  if (score >= 80) return 'var(--success-ink)';
  if (score >= 60) return 'var(--accent)';
  if (score >= 40) return 'var(--warning-ink)';
  return 'var(--error-ink)';
}

function rankStyle(rank: number): { color: string; fontSize: number; fontWeight: number } {
  if (rank === 1) return { color: '#faad14', fontSize: 24, fontWeight: 700 };
  if (rank === 2) return { color: '#bfbfbf', fontSize: 22, fontWeight: 700 };
  if (rank === 3) return { color: '#d48806', fontSize: 20, fontWeight: 700 };
  return { color: 'var(--text-secondary)', fontSize: 16, fontWeight: 400 };
}

export default function Leaderboard({officeEnabled=true}:{officeEnabled?:boolean}) {
  const navigate = useNavigate();
  const compact = Grid.useBreakpoint().sm === false;
  const { lang } = useLanguage();
  const [data, setData] = useState<LeaderboardEntry[]>([]);
  const [excludedRunCount, setExcludedRunCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [rankBy, setRankBy] = useState<string>('overall');
  const [scope, setScope] = useState<'latest' | 'best' | 'office-composite-v1'>(officeEnabled?'office-composite-v1':'latest');

  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    async function load() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const url = scope === 'office-composite-v1' ? '/api/leaderboard?scoring=office-composite-v1' : `/api/leaderboard?scope=${scope}`;
        const res = await fetch(url, { signal: controller.signal });
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error('Leaderboard unavailable');
        if (!controller.signal.aborted) {
          setData(json.data);
          setExcludedRunCount(json.excludedRuns?.length ?? 0);
          setError(false);
        }
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        pending = false;
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    setLoading(true);
    setError(false);
    setExcludedRunCount(0);
    setData([]);
    void load();
    const timer = window.setInterval(load, 30000);
    document.addEventListener('visibilitychange', load);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, [scope, revision]);

  const referenceWarning = excludedRunCount > 0 && scope !== 'office-composite-v1' ? <Alert showIcon type="warning" style={{ marginBottom: 16 }}
    message={lang === 'en' ? `${excludedRunCount} runs excluded after reference-answer review` : `${excludedRunCount} 轮评测因旧版答案或争议题暂不纳入榜单`}
    description={lang === 'en' ? 'Original results remain in history. Rerun with the revised math dataset before comparing scores.' : '原始结果保留在评测历史中。请更新推理题库后重新评测，再参与分数比较。'} /> : null;


  // ===== 按维度排名：过滤出该维度有成绩的模型，并按维度均分排序 =====
  const isDimMode = rankBy !== 'overall';
  const ranked: LeaderboardEntry[] = isDimMode
    ? data
        .filter((e) => e.dimensionScores && (e.dimensionScores[rankBy]?.count ?? 0) > 0)
        .sort((a, b) => (b.dimensionScores[rankBy]?.avg ?? 0) - (a.dimensionScores[rankBy]?.avg ?? 0))
    : data;

  /** 当前排名模式下的主分数（维度模式=维度均分，总览模式=加权综合分） */
  const mainScore = (e: LeaderboardEntry): number =>
    isDimMode ? (e.dimensionScores[rankBy]?.avg ?? 0) : e.averageScore;
  const mainPassRate = (e: LeaderboardEntry): number | null =>
    isDimMode ? (e.dimensionScores[rankBy]?.passRate ?? null) : e.passRate;

  // 排名切换选项：总览 + 实际有数据的维度
  const dimsPresent = Array.from(new Set(data.flatMap((e) => Object.keys(e.dimensionScores || {}).filter((d) => (e.dimensionScores[d]?.count ?? 0) > 0))));
  const agentDetails = (entry: LeaderboardEntry) => entry.componentScores &&
    Object.entries(entry.componentScores).map(([key, value]) => dimLabel(key, lang) + ' ' + value.avg.toFixed(2)).join(' · ');
  const rankOptions = [
    { value: 'overall', label: lang === 'en' ? 'Overview' : '总览' },
    ...Object.keys(DIMENSION_LABELS).filter((d) => dimsPresent.includes(d)).map((d) => ({ value: d, label: d === 'office' ? (lang === 'en' ? 'Office deliverables' : '办公文件交付') : d === 'agent_execution' ? (lang === 'en' ? 'Agent execution' : '智能体任务执行') : dimLabel(d, lang) })),
  ];

  const columns: ColumnsType<LeaderboardEntry> = [
    {title:lang==='en'?'Measurement':'测量状态',key:'measurement',width:170,render:(_:unknown,r:LeaderboardEntry)=>r.measurement
      ? <span title={JSON.stringify(r.measurement.byState)}>{r.measurement.scopeMismatch?(lang==='en'?'Coverage unknown':'覆盖率未知'):`有效 ${r.measurement.measured}/${r.measurement.expected}`} · 无效提交 {r.measurement.byState.invalid_submission??0}</span>
      : <span>unknown</span>},

    {
      title: lang === 'en' ? 'Rank' : '排名',
      key: 'rank',
      width: 80,
      fixed: 'left',
      render: (_: unknown, record: LeaderboardEntry) => {
        const peers=ranked.filter(e=>e.comparison?.cohort&&e.comparison.cohort===record.comparison?.cohort);
        const rank=record.comparison?.rank==null?null:peers.indexOf(record)+1;
        return rank?<Tooltip title={`同条件组 ${record.comparison?.cohort?.slice(0,8)}；${peers.length}个模型`}><span style={rankStyle(rank)}>{rank}</span></Tooltip>
          :<Tooltip title={`条件不可直接比较：${[...(record.comparison?.missing??[]),...(record.comparison?.warnings??[])].join('、')||'跨运行择优或缺测'}`}><Tag>参考</Tag></Tooltip>;
      },
    },
    {
      title: lang === 'en' ? 'Model Name' : '模型名称',
      dataIndex: 'modelName',
      key: 'modelName',
      width: 240,
      fixed: 'left',
      render: (name: string, record: LeaderboardEntry) => (
        <div>
          <span style={{ fontWeight: 600 }}>{name}</span>
          <div style={{ fontSize: 11, color: 'var(--text-helper)' }}>{record.provider}</div>
        </div>
      ),
    },
    {
      title: lang === 'en' ? 'Type' : '类型',
      key: 'type',
      width: 90,
      render: (_: unknown, record: LeaderboardEntry) => (
        <Tag color={record.reasoningModel ? 'purple' : 'blue'} style={{ marginRight: 0 }}>
          {record.reasoningModel ? (lang === 'en' ? 'Reasoning' : '推理') : (lang === 'en' ? 'Non-reasoning' : '非推理')}
        </Tag>
      ),
    },
    {
      title: (
        <Tooltip title={generationConfigDisplay(undefined,undefined,lang).disclosure}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            {lang === 'en' ? 'Eval Config' : '评测配置'}
            <InfoCircleOutlined style={{ fontSize: 12, color: 'var(--text-helper)' }} />
          </span>
        </Tooltip>
      ),
      key: 'config',
      width: 190,
      render: (_: unknown, record: LeaderboardEntry) => {
        const display = generationConfigDisplay(record.maxTokens,record.truncationRate,lang);
        return (
          <div title={display.disclosure}>
            <div style={{ fontSize: 12, color: 'var(--text-helper)' }}>
              {display.label}: {display.configuredValue}
            </div>
            <div style={{ fontSize: 12, color: display.truncationRate != null && display.truncationRate > 30 ? '#f5222d' : 'var(--text-helper)' }}>
              {lang === 'en' ? 'Truncation: ' : '截断率: '}{display.truncationValue}
            </div>
          </div>
        );
      },
    },
    {
      title: (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          {isDimMode ? `${dimLabel(rankBy, lang)} ${lang === 'en' ? 'Score' : '成绩'}` : (lang === 'en' ? 'Composite Score' : '综合分')}
          <ScoreFormulaTooltip placement="bottom" />
        </span>
      ),
      key: 'averageScore',
      width: 120,
      sorter: (a, b) => mainScore(a) - mainScore(b),
      defaultSortOrder: 'descend',
      render: (_: unknown, record: LeaderboardEntry) => {
        const score = mainScore(record);
        const dimCount = isDimMode ? (record.dimensionScores[rankBy]?.count ?? 0) : 0;
        return (
          <div>
            <span style={{ fontSize: 22, fontWeight: 800, color: scoreColor(score) }}>{score.toFixed(2)}</span>
            {isDimMode && <div style={{ fontSize: 11, color: 'var(--text-helper)' }}>{dimCount} {lang === 'en' ? 'questions' : '题'}</div>}
          </div>
        );
      },
    },
    {
      title: lang === 'en' ? 'Pass Rate' : '通过率',
      key: 'passRate',
      width: 110,
      sorter: (a, b) => (mainPassRate(a) ?? -1) - (mainPassRate(b) ?? -1),
      render: (_: unknown, record: LeaderboardEntry) => {
        const pr = mainPassRate(record);
        if (pr === null) return '—';
        return (
          <div>
            <span style={{ fontWeight: 600, color: pr >= 70 ? '#52c41a' : '#faad14' }}>{pr}%</span>
            {!isDimMode && (
              <>
                <div style={{ fontSize: 11, color: 'var(--text-helper)' }}>{record.passCount}/{record.totalScenarios} {lang === 'en' ? 'questions' : '题'}</div>
                {(record.missingScenarios ?? 0) > 0 && (
                  <div style={{ fontSize: 11, color: '#f5222d' }}>⚠ {lang === 'en' ? `Missing ${record.missingScenarios} questions` : `缺失 ${record.missingScenarios} 题`}</div>
                )}
              </>
            )}
          </div>
        );
      },
    },
    {
      title: lang === 'en' ? 'Evaluated At' : '评测时间',
      dataIndex: 'evaluatedAt',
      key: 'evaluatedAt',
      width: 130,
      render: (t: string) => <span style={{ fontSize: 12, color: 'var(--text-helper)' }}>{new Date(t).toLocaleDateString(lang === 'en' ? 'en-US' : 'zh-CN')}</span>,
    },
    {
      title: lang === 'en' ? 'Actions' : '操作',
      key: 'action',
      width: 100,
      fixed: 'right',
      render: (_: unknown, record: LeaderboardEntry) => (
        <a onClick={() => navigate(`/report/${record.latestRunId}`)}>{lang === 'en' ? 'View Report' : '查看报告'}</a>
      ),
    },
  ];

  // 前三名奖牌卡片
  const rankedCohorts=new Set(ranked.map(e=>e.comparison?.cohort).filter(Boolean));
  const top3 = rankedCohorts.size===1?ranked.filter(e=>e.comparison?.rank!=null).slice(0, 3):[];
  const medalColors = ['#faad14', '#bfbfbf', '#d48806'];
  const medalLabels = lang === 'en' ? ['Champion', 'Runner-up', 'Third Place'] : ['冠军', '亚军', '季军'];

  const compactColumns = ['modelName', 'averageScore', 'measurement', 'action'].map(key => {
    const column = columns.find(item => item.key === key)!;
    return {
      ...column,
      className: key === 'averageScore' ? 'leaderboard-compact-score' : undefined,
      fixed: false as const,
      width: key === 'modelName' ? 138 : key === 'measurement' ? 116 : key === 'averageScore' ? 100 : 64,
    };
  });

  return (
    <div style={{ maxWidth: 1280, margin: '0 auto' }}>
      <PageIntro title={lang === 'en' ? 'Model leaderboard' : '模型排行榜'}
        description={lang === 'en' ? 'Rankings apply within the same frozen evaluation conditions.' : '先选择计分口径，再比较同一冻结条件组内的成绩。'}
        actions={scope === 'office-composite-v1'
          ? <Tooltip title={lang === 'en' ? '92% original capabilities and 8% Office' : '原能力占 92%，办公占 8%。工作流和工具闭环按 8∶3 合成。'}><Button icon={<InfoCircleOutlined />}>{lang === 'en' ? 'Scoring basis' : '计分说明'}</Button></Tooltip>
          : <ScoreFormulaTooltip placement="bottom" icon={true} />} />
      <section className="section-surface leaderboard-controls">
      {/* 分数口径：最新 run（默认）或跨 run 最优 */}
      <div style={{ marginBottom: 12 }}>
        <span style={{ fontSize: 13, color: 'var(--text-secondary)', marginRight: 8 }}>{lang === 'en' ? 'Score basis: ' : '分数口径：'}</span>
        <Segmented
          options={[
            ...(officeEnabled?[{ value: 'office-composite-v1', label: lang === 'en' ? 'New composite' : '新版综合榜' }]:[]),
            { value: 'latest', label: lang === 'en' ? 'Historical scoring' : '原版计分' },
            { value: 'best', label: lang === 'en' ? 'Best across runs' : '跨 run 最优' },
          ]}
          value={scope}
          onChange={(v) => { setRankBy('overall'); setScope(v as typeof scope); }}
        />
      </div>

      {/* 排名依据切换：总览（加权综合分）或单一维度均分 */}
      <div className="leaderboard-dimensions">
        <Segmented
          options={rankOptions}
          value={rankBy}
          onChange={(v) => setRankBy(v as string)}
          size="large"
        />
        <div style={{ fontSize: 12, color: 'var(--text-helper)', marginTop: 8 }}>
          {isDimMode
            ? (lang === 'en'
              ? `Ordered by complete scores on ${dimLabel(rankBy, lang)}; ranks only within identical frozen conditions`
              : `按「${dimLabel(rankBy, lang)}」完整成绩排序；仅在相同冻结条件内排名`)
            : (scope === 'best'
              ? (lang === 'en' ? 'Ranked by best composite score across runs (dimension weights: see score formula)' : '按跨 run 最优的加权综合分排名（各维度权重见分数公式）')
              : (lang === 'en' ? 'Complete fixed-denominator scores; ranks only within identical frozen conditions. Historical runs are references.' : '展示完整评测的固定分母综合分；仅在相同冻结条件内排名，历史运行标为参考。'))}
        </div>
      </div>

      </section>
      {referenceWarning}
      {error && <Alert type="error" showIcon message={lang === 'en' ? 'Could not load leaderboard' : '排行榜读取失败'}
        action={<Button size="small" onClick={() => setRevision(value => value + 1)}>{lang === 'en' ? 'Retry' : '重试'}</Button>} />}
      {/* Top 3 Cards */}
      {top3.length > 0 && (
        <div style={{ display: 'flex', gap: 16, marginBottom: 24, flexWrap: 'wrap' }}>
          {top3.map((entry, i) => (
            <Card
              key={entry.modelId}
              className="swiss-card"
              style={{
                flex: '1 1 220px',
                borderColor: `${medalColors[i]}44`,
                borderWidth: 2,
                cursor: 'pointer',
              }}
              onClick={() => navigate(`/report/${entry.latestRunId}`)}
            >
              <div style={{ textAlign: 'center' }}>
                <TrophyOutlined style={{ fontSize: 32, color: medalColors[i] }} />
                <div style={{ fontSize: 14, color: 'var(--text-helper)', marginTop: 8 }}>
                  {isDimMode ? `${dimLabel(rankBy, lang)} · ${medalLabels[i]}` : medalLabels[i]}
                </div>
                <div style={{ fontSize: 16, fontWeight: 700, margin: '4px 0' }}>{entry.modelName}</div>
                <div style={{ fontSize: 40, fontWeight: 800, color: scoreColor(mainScore(entry)) }}>
                  <span title={rankBy === 'agent_execution' ? agentDetails(entry) : undefined}>{mainScore(entry).toFixed(2)}</span>
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-helper)' }}>
                  {mainPassRate(entry) === null ? '' : (lang === 'en' ? 'Pass rate ' : '通过率 ') + mainPassRate(entry) + '%'}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Full Table */}
      <Card className="swiss-card leaderboard-table">
        <Table
          loading={loading}
          columns={compact ? compactColumns : columns}
          dataSource={ranked}
          rowKey="modelId"
          scroll={{ x: compact ? 418 : 1100 }}
          pagination={false}
          size="middle"
          locale={{ emptyText: loading ? '' : isDimMode
            ? (lang === 'en' ? `No models have scores in the ${dimLabel(rankBy, lang)} dimension` : `暂无模型在「${dimLabel(rankBy, lang)}」维度有成绩`)
            : scope === 'office-composite-v1'
              ? (lang === 'en' ? 'No models have both verified benchmark and Office scores' : '暂没有同时具备完整新版评测与办公成绩的模型')
              : (lang === 'en' ? 'No scores available' : '当前口径暂无成绩') }}
        />
      </Card>
    </div>
  );
}
