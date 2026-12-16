import { useEffect, useRef, useState, useCallback } from 'react';
import { Card, Progress, Tag, Button, Row, Col, Spin, Alert, Typography, Statistic, Tooltip, Tabs } from 'antd';
import { useParams, useNavigate, Link } from 'react-router-dom';
import type { BatchProgressResponse, BatchRunStatus } from '@zxbench/types';

import { dimLabel, useLanguage } from '../i18n';
import { formatScore, roundScore } from '../utils/formatScore';
import { mergeLiveDimensionAverages, mergeLiveDimensionProgress } from '../utils/liveDimensions';

const { Text, Title } = Typography;

interface AnchorModel {
  runId: string;
  name: string;
  generalCompleted: number;
  generalMeasured: number;
  officeCompleted: number;
  office: Array<{ id: string; score: number | null }>;
  officeScore: number | null;
  compositeScore: number | null;
  dimensionAverages: Record<string, number | null>;
  passCount: number;
}

interface AnchorOfficeSummary {
  generalTotal: number;
  officeIds: string[];
  dimensionIds: string[];
  models: AnchorModel[];
}

function anchorScore(value: number | null) {
  return value == null ? '待测' : formatScore(value);
}

function formatDuration(ms: number | null): string {
  if (ms == null || ms < 0) return '—';
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

const STATUS_COLOR: Record<string, string> = {
  completed: 'green',
  running: 'blue',
  failed: 'red',
  paused: 'orange',
  cancelled: 'default',
  pending: 'default',
};

const STATUS_LABEL: Record<string, string> = {
  completed: '已完成',
  running: '评测中',
  failed: '失败',
  paused: '已暂停',
  cancelled: '已取消',
  pending: '排队中',
};

export default function EvalBatchLive() {
  const { groupName } = useParams<{ groupName: string }>();
  const navigate = useNavigate();
  const { lang } = useLanguage();
  const [batch, setBatch] = useState<BatchProgressResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(Date.now());
  const [activeRunId, setActiveRunId] = useState<string>();
  const [anchor, setAnchor] = useState<AnchorOfficeSummary>();
  const [anchorLoading, setAnchorLoading] = useState(false);
  const [anchorError, setAnchorError] = useState<string>();
  const anchorRequest = useRef<AbortController>();
  const fetchAnchor = useCallback(async () => {
    if (!groupName || anchorRequest.current) return;
    const controller = new AbortController();
    anchorRequest.current = controller;
    setAnchorLoading(true);
    setAnchorError(undefined);
    try {
      const res = await fetch(`/api/runs/batch/${encodeURIComponent(groupName)}/anchor-office`, { signal: controller.signal });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || '抽检成绩读取失败');
      if (!controller.signal.aborted) setAnchor(json.data);
    } catch (error) {
      if (!controller.signal.aborted) setAnchorError(error instanceof Error ? error.message : '抽检成绩读取失败');
    } finally {
      if (anchorRequest.current === controller) anchorRequest.current = undefined;
      if (!controller.signal.aborted) setAnchorLoading(false);
    }
  }, [groupName]);
  useEffect(() => {
    setAnchor(undefined);
    void fetchAnchor();
    return () => {
      anchorRequest.current?.abort();
      anchorRequest.current = undefined;
    };
  }, [fetchAnchor]);

  const pollRef = useRef<number | null>(null);
  const inFlight = useRef<AbortController>();

  const fetchBatch = useCallback(async () => {
    if (!groupName || inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    try {
      const res = await fetch(`/api/runs/batch/${encodeURIComponent(groupName)}`, { signal: controller.signal });
      const json = await res.json();
      if (controller.signal.aborted) return;
      if (json.success) {
        setBatch(json.data);
        setError(null);
      } else {
        setError(json.error || '加载批量任务失败');
      }
    } catch {
      if (!controller.signal.aborted) setError('请求失败，请检查服务是否在线');
    } finally {
      if (inFlight.current === controller) inFlight.current = undefined;
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [groupName]);

  useEffect(() => {
    fetchBatch();
    return () => {
      inFlight.current?.abort();
      inFlight.current = undefined;
    };
  }, [fetchBatch]);

  const hasActiveRuns = batch?.runs.some(run => run.status === 'running' || run.status === 'pending');
  useEffect(() => {
    if (hasActiveRuns === false) return;
    pollRef.current = window.setInterval(() => { if (!document.hidden) fetchBatch(); }, 4000);
    return () => { if (pollRef.current != null) window.clearInterval(pollRef.current); };
  }, [fetchBatch, hasActiveRuns]);

  useEffect(() => {
    if (!hasActiveRuns) return;
    const timer = window.setInterval(() => { if (!document.hidden) setNow(Date.now()); }, 1000);
    return () => window.clearInterval(timer);
  }, [hasActiveRuns]);

  // 首次拿到批量数据时默认展示第一个模型；后续轮询不打断用户当前选中的 Tab。
  const currentRunId = batch?.runs.some(run => run.id === activeRunId) ? activeRunId : batch?.runs[0]?.id;

  if (loading && !batch) {
    return (
      <div style={{ textAlign: 'center', padding: 80 }}>
        <Spin size="large" />
        <div style={{ marginTop: 16, color: 'var(--text-helper)' }}>正在加载批量评测任务…</div>
      </div>
    );
  }

  if (error && !batch) {
    return (
      <div>
        <h2 className="swiss-page-title">多模型并行评测</h2>
        <Alert type="error" showIcon message={error} />
        <div style={{ marginTop: 16 }}>
          <Link to="/eval/create"><Button>返回创建评测</Button></Link>
        </div>
      </div>
    );
  }

  const data = batch!;
  // 组级耗时：进行中时实时计算到当前时刻
  const groupDuration = data.groupFinishedAt
    ? data.groupDurationMs
    : (data.groupStartedAt ? now - new Date(data.groupStartedAt).getTime() : null);

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2 className="swiss-page-title" style={{ marginBottom: 4 }}>多模型并行评测</h2>
          <Text type="secondary" style={{ fontSize: 13 }}>分组：{data.groupName}（{data.totalModels} 个模型并发执行）</Text>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <Button loading={anchorLoading} onClick={fetchAnchor}>新版 66 题汇总</Button>
          <Button onClick={() => { void fetchBatch(); void fetchAnchor(); }}>刷新</Button>
          <Link to="/eval/create"><Button type="primary">新建评测</Button></Link>
        </div>
      </div>

      {anchorError && <Alert style={{ marginBottom: 16 }} type="error" message={anchorError} />}
      {!!anchor?.models.length && <section className="anchor-scorecard" aria-labelledby="anchor-scorecard-heading">
        <header>
          <div>
            <h2 id="anchor-scorecard-heading">新版 66 题抽检汇总</h2>
            <p>通用题 {anchor.generalTotal} 道，占 92%。办公题 {anchor.officeIds.length} 道，占 8%。</p>
          </div>
          <Link to="/office?anchor=66">查看办公题</Link>
        </header>
        <div className="anchor-scorecards">
          {anchor.models.map(model => <div className="anchor-model" key={model.runId}>
            <h3 title={model.name}>{model.name}</h3>
            <dl>
              <div><dt>通用</dt><dd>{model.generalMeasured}<small>/{anchor.generalTotal}</small></dd></div>
              <div><dt>办公</dt><dd>{model.officeCompleted}<small>/{anchor.officeIds.length}</small></dd></div>
              <div><dt>综合分</dt><dd>{model.compositeScore == null
                ? (model.generalMeasured < model.generalCompleted ? '缺测' : '待齐') : formatScore(model.compositeScore)}</dd></div>
            </dl>
          </div>)}
        </div>
        <div className="anchor-scoretable">
          <table aria-label="66 题维度成绩">
            <thead><tr><th scope="col">维度</th>{anchor.models.map(model => <th scope="col" key={model.runId}>{model.name}</th>)}</tr></thead>
            <tbody>{anchor.dimensionIds.map(dim => <tr key={dim}>
              <th scope="row">{dimLabel(dim, lang)}</th>
              {anchor.models.map(model => <td key={model.runId}>{anchorScore(model.dimensionAverages[dim] ?? null)}</td>)}
            </tr>)}</tbody>
          </table>
        </div>
        <div className="anchor-scoretable">
          <table aria-label="逐题办公成绩">
            <thead><tr><th scope="col">模型</th>{anchor.officeIds.map(id => <th scope="col" key={id}>{id}</th>)}<th scope="col">办公分</th></tr></thead>
            <tbody>{anchor.models.map(model => <tr key={model.runId}>
              <th scope="row">{model.name}</th>
              {anchor.officeIds.map(id => {
                const score = model.office.find(row => row.id === id)?.score;
                return <td key={id}>{score == null ? '—' : formatScore(score)}</td>;
              })}
              <td>{anchorScore(model.officeScore)}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </section>}

      {/* 组级汇总 */}
      <Row gutter={16} style={{ marginBottom: 16 }}>
        <Col xs={12} sm={6} md={3}>
          <Card className="swiss-card" bodyStyle={{ padding: 16 }}>
            <Statistic title="模型总数" value={data.totalModels} />
          </Card>
        </Col>
        <Col xs={12} sm={6} md={3}>
          <Card className="swiss-card" bodyStyle={{ padding: 16 }}>
            <Statistic title="已完成" value={data.completedCount} valueStyle={{ color: '#52c41a' }} suffix={`/ ${data.totalModels}`} />
          </Card>
        </Col>
        <Col xs={12} sm={6} md={3}>
          <Card className="swiss-card" bodyStyle={{ padding: 16 }}>
            <Statistic title="评测中" value={data.runningCount} valueStyle={{ color: '#1677ff' }} />
          </Card>
        </Col>
        <Col xs={12} sm={6} md={3}>
          <Card className="swiss-card" bodyStyle={{ padding: 16 }}>
            <Statistic title="失败" value={data.failedCount} valueStyle={{ color: data.failedCount > 0 ? '#ff4d4f' : undefined }} />
          </Card>
        </Col>
        <Col xs={24} sm={12} md={6}>
          <Card className="swiss-card" bodyStyle={{ padding: 16 }}>
            <Statistic title="总耗时（最早开始 ~ 最晚结束）" value={formatDuration(groupDuration)} valueStyle={{ fontSize: 22 }} />
          </Card>
        </Col>
      </Row>

      {error && <Alert type="warning" showIcon message={error} style={{ marginBottom: 16 }} />}

      {/* 每个模型独立一个 Tab，轮询更新时保留当前 Tab。 */}
      <Card className="swiss-card" bodyStyle={{ paddingTop: 8 }}>
        <Tabs
          activeKey={currentRunId}
          onChange={setActiveRunId}
          tabBarGutter={12}
          items={data.runs.map((run) => ({
            key: run.id,
            label: (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <span>{run.modelName || run.name}</span>
                <Tag color={STATUS_COLOR[run.status] || 'default'} style={{ marginInlineEnd: 0 }}>
                  {run.status === 'running' ? `${formatScore(run.percentage)}%` : (STATUS_LABEL[run.status] || run.status)}
                </Tag>
              </span>
            ),
            children: <BatchRunPanel run={run} now={now}
              anchor={anchor?.models.find(model => model.runId === run.id)}
              anchorTotal={anchor ? anchor.generalTotal + anchor.officeIds.length : undefined} />,
          }))}
        />
      </Card>
    </div>
  );
}

function BatchRunPanel({ run, now, anchor, anchorTotal }: {
  run: BatchRunStatus; now: number; anchor?: AnchorModel; anchorTotal?: number;
}) {
  const { lang } = useLanguage();
  // 运行中耗时实时计算
  const liveDuration =
    run.status === 'running' || run.status === 'paused'
      ? now - new Date(run.createdAt).getTime()
      : run.durationMs;

  const avg = anchor ? anchor.compositeScore : run.summary?.averageScore ?? null;
  const passCount = anchor?.passCount ?? run.summary?.passCount ?? null;
  const passTotal = anchor ? anchorTotal : run.summary?.totalScenarios;
  const dimensionAverages = mergeLiveDimensionAverages(anchor?.dimensionAverages ?? run.summary?.dimensionAverages);
  const dimensionProgress = mergeLiveDimensionProgress(run.dimensionProgress ?? []);
  const progressPercent = run.total > 0 ? Math.round((run.completed / run.total) * 100) : roundScore(run.percentage || 0);

  const strokeColor = run.status === 'failed' ? '#ff4d4f' : run.status === 'completed' ? '#52c41a' : '#1677ff';

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 16, flexWrap: 'wrap' }}>
        <div>
          <Tooltip title={run.id}><Title level={4} style={{ margin: 0 }}>{run.modelName || run.name}</Title></Tooltip>
          <Text type="secondary">{run.name}</Text>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Tag color={STATUS_COLOR[run.status] || 'default'}>{STATUS_LABEL[run.status] || run.status}</Tag>
          <Link to={`/eval/live/${run.id}`}><Button type="primary">打开完整实时详情</Button></Link>
        </div>
      </div>

      <div style={{ marginBottom: 12 }}>
        <Progress
          percent={progressPercent}
          strokeColor={strokeColor}
          format={() => `${run.completed}/${run.total || '?'}`}
        />
      </div>

      <Row gutter={[12, 12]}>
        <Col span={8}>
          <Statistic title={anchor ? '66 题综合分' : '综合分'} value={avg != null ? formatScore(avg) : '—'} valueStyle={{ fontSize: 20 }} />
        </Col>
        <Col span={8}>
          <Statistic
            title="通过"
            value={passCount != null ? passCount : '—'}
            suffix={passTotal != null ? `/ ${passTotal}` : undefined}
            valueStyle={{ fontSize: 20 }}
          />
        </Col>
        <Col span={8}>
          <Statistic title="耗时" value={formatDuration(liveDuration)} valueStyle={{ fontSize: 20 }} />
        </Col>
      </Row>

      {dimensionAverages && Object.keys(dimensionAverages).length > 0 && (
        <div style={{ marginTop: 12 }}>
          <Text type="secondary" style={{ fontSize: 12 }}>{anchor ? '66 题维度均分' : '维度均分'}</Text>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
            {Object.entries(dimensionAverages).map(([dim, score]) => (
              <Tag key={dim} style={{ fontSize: 11, margin: 0 }}>
                {dimLabel(dim, lang)} · {anchorScore(score)}
              </Tag>
            ))}
          </div>
        </div>
      )}

      {dimensionProgress.length > 0 && (
        <div style={{ marginTop: 20 }}>
          <Text strong>{anchor ? '原运行维度进度' : '各维度进度'}</Text>
          <Row gutter={[12, 12]} style={{ marginTop: 10 }}>
            {dimensionProgress.map((dimension) => {
              const percent = dimension.total > 0 ? Math.round((dimension.completed / dimension.total) * 100) : 0;
              return (
                <Col xs={24} md={12} xl={8} key={dimension.dimension}>
                  <Card size="small" bordered>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                      <Text ellipsis={{ tooltip: dimLabel(dimension.dimension, lang) }}>{dimLabel(dimension.dimension, lang)}</Text>
                      <Text type="secondary">{dimension.completed}/{dimension.total}</Text>
                    </div>
                    <Progress percent={percent} size="small" showInfo={false} />
                    <div style={{ display: 'flex', gap: 10, fontSize: 12, marginTop: 6 }}>
                      <Text type="success">通过 {dimension.passed}</Text>
                      <Text type="danger">未通过 {dimension.failed}</Text>
                      <Text type="secondary">均分 {formatScore(dimension.avgScore)}</Text>
                    </div>
                  </Card>
                </Col>
              );
            })}
          </Row>
        </div>
      )}

      {run.status === 'failed' && (
        <Alert type="error" showIcon style={{ marginTop: 12 }} message="该模型评测失败，不影响其他模型。可进入详情页查看或重试。" />
      )}
    </div>
  );
}
