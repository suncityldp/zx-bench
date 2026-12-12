import { useEffect, useState, type CSSProperties } from 'react';
import { Alert, Button, Segmented, Skeleton, Tooltip } from 'antd';
import {
  ArrowRightOutlined, BlockOutlined, CheckCircleOutlined, CloseCircleOutlined,
  FileTextOutlined, PauseCircleOutlined, PlusOutlined, RightOutlined,
} from '@ant-design/icons';
import { Link } from 'react-router-dom';
import './Dashboard.css';
import EvalFlowDiagram from '../components/EvalFlowDiagram';
import { useLanguage, dimLabel } from '../i18n';
import { monitorRunLink, type MonitorOverview } from './MonitorHome';

interface Stats {
  totalRuns: number;
  completedRuns: number;
  totalResults: number;
  questionCount: number;
  runnableQuestionCount: number;
  dimensions: Array<{ name: string; count: number; bank: 'general' | 'office' }>;
}

interface Progress {
  completed: number;
  total: number;
}

async function loadOverview<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal });
  const payload = await response.json();
  if (!response.ok || !payload.success) throw new Error(url);
  return payload.data;
}

export default function Dashboard() {
  const { lang } = useLanguage();
  const zh = lang === 'zh';
  const [stats, setStats] = useState<Stats>();
  const [monitor, setMonitor] = useState<MonitorOverview>();
  const [progress, setProgress] = useState<Progress & { runId: string }>();
  const [statsError, setStatsError] = useState(false);
  const [monitorError, setMonitorError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [order, setOrder] = useState('count');
  const [feed, setFeed] = useState<string>();
  const number = new Intl.NumberFormat(lang);
  const stamp = new Intl.DateTimeFormat(lang, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setStatsError(false);
    loadOverview<Stats>('/api/stats', signal)
      .then(value => { if (!signal.aborted) setStats(value); })
      .catch(() => { if (!signal.aborted) setStatsError(true); });

    let pending = false;
    async function refreshRuns() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const value = await loadOverview<MonitorOverview>('/api/runs/monitor', signal);
        if (signal.aborted) return;
        setMonitorError(false);
        const running = value.active[0];
        setMonitor(value);
        if (!running) setProgress(undefined);
        else {
          const count = await loadOverview<Progress>('/api/runs/' + encodeURIComponent(running.id) + '/progress', signal)
            .catch(() => undefined);
          if (!signal.aborted) setProgress(count && { ...count, runId: running.id });
        }
      } catch {
        if (!signal.aborted) setMonitorError(true);
      } finally {
        pending = false;
      }
    }
    void refreshRuns();
    const timer = window.setInterval(refreshRuns, 15000);
    document.addEventListener('visibilitychange', refreshRuns);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshRuns);
    };
  }, [revision]);

  const rows = stats?.dimensions.filter(row => row.bank === 'general') ?? [];
  const officeCount = stats?.dimensions.filter(row => row.bank === 'office').reduce((sum, row) => sum + row.count, 0) ?? 0;
  const ceiling = Math.max(4, Math.ceil(Math.max(0, ...rows.map(row => row.count)) / 40) * 40);
  const dimensions = order === 'count' ? [...rows].sort((a, b) => b.count - a.count) : rows;
  const current = monitor?.active[0];
  const activity = current?.retrying?.length ? (zh ? '补跑中' : 'Retrying')
    : current?.status === 'pending' ? (zh ? '排队中' : 'Queued')
    : current ? (zh ? '运行中' : 'Running') : (zh ? '空闲' : 'Idle');
  const visibleFeed = feed ?? (monitor?.paused.length ? 'paused' : 'recent');
  const runs = visibleFeed === 'paused' ? monitor?.paused : monitor?.recent;
  const recent = monitor?.recent.filter(run => run.status === 'completed').slice(0, 3) ?? [];
  const retry = <Button size="small" onClick={() => setRevision(previous => previous + 1)}>{zh ? '重试' : 'Retry'}</Button>;

  return <div className="dashboard-workspace">
    <header className="summit">
      <h1>{zh ? '评测工作台' : 'Evaluation workspace'}</h1>
      {stats ? <Link className="summit-history" to="/eval/history">
        <span><b>{number.format(stats.totalRuns)}</b> {zh ? '次评测' : 'runs'}</span>
        <span><b>{number.format(stats.completedRuns)}</b> {zh ? '次已完成' : 'completed'}</span>
        <span><b>{number.format(stats.totalResults)}</b> {zh ? '条结果' : 'results'}</span>
        <RightOutlined />
      </Link> : statsError ? <Link to="/eval/history">{zh ? '查看评测历史' : 'Run history'}</Link>
        : <Skeleton.Input active size="small" />}
      <div className="summit-actions">
        <Link className="workspace-action primary" to="/eval/create"><PlusOutlined />{zh ? '新建评测' : 'New evaluation'}</Link>
        <Link className="workspace-action" to="/eval/create?addModel=1"><BlockOutlined />{zh ? '添加模型' : 'Add model'}</Link>
      </div>
    </header>
    <div className="dashboard-grid">
      <section className="section-surface bank-distribution" aria-labelledby="bank-heading">
        <div className="dashboard-panel-heading">
          <h2 id="bank-heading">{zh ? '主库题量分布' : 'Main question bank'}</h2>
          <Segmented size="small" aria-label={zh ? '排序' : 'Sort'} value={order} onChange={setOrder}
            options={[{ label: zh ? '按题量' : 'By count', value: 'count' }, { label: zh ? '按维度' : 'By axis', value: 'axis' }]} />
        </div>
        {statsError && <Alert showIcon type="error" message={zh ? '主库统计加载失败' : 'Bank statistics unavailable'} action={retry} />}
        {stats ? <>
          <div className="bank-count">
            <strong>{number.format(stats.questionCount)}</strong>
            <span>{zh ? '题' : 'questions'}</span>
            <span>{zh ? `${rows.length} 个维度` : `${rows.length} dimensions`}</span>
            {stats.runnableQuestionCount !== stats.questionCount && <span>
              {zh ? `可运行 ${stats.runnableQuestionCount} 题` : `${stats.runnableQuestionCount} runnable`}
            </span>}
          </div>
          {dimensions.length > 0 ? <div key={order} className="bank-chart" aria-label={zh ? '各维度题目数' : 'Questions by dimension'}>
            <div className="bank-rules" aria-hidden="true">
              {[4, 3, 2, 1, 0].map(step => <span key={step}>{step * ceiling / 4}</span>)}
            </div>
            {dimensions.map((row, i) => {
              const label = dimLabel(row.name, lang);
              const share = stats.questionCount ? (row.count * 100 / stats.questionCount).toFixed(1) : '0.0';
              const tip = zh ? `${label} · ${row.count} 题（${share}%）` : `${label} · ${row.count} questions (${share}%)`;
              const action = zh ? '查看本地登记题目' : 'Browse local questions';
              return <Tooltip key={row.name} title={<>{tip}<br />{action} →</>} trigger={['hover', 'focus']} mouseEnterDelay={0.1}>
                <Link className="bank-column" to={'/scenarios?dimension=' + encodeURIComponent(row.name)}
                  aria-label={tip + ' ' + action} style={{ '--bar-size': row.count / ceiling * 100 + '%', '--bar-i': i } as CSSProperties}>
                  <span className="bank-track"><span className="bank-bar"><b>{number.format(row.count)}</b></span></span>
                  <span className="bank-label">{row.name === 'agent_execution' && zh ? '智能体执行' : label}</span>
                </Link>
              </Tooltip>;
            })}
          </div> : <p>{zh ? '主库暂无维度数据。' : 'No dimension data.'}</p>}
        </> : !statsError && <Skeleton active paragraph={{ rows: 5 }} />}
      </section>

      <section className="section-surface dashboard-current" aria-labelledby="current-heading">
        <div className="dashboard-panel-heading">
          <h2 id="current-heading">{zh ? '运行动态' : 'Run activity'}</h2>
          {monitor && !monitorError && <span className={current ? 'activity active' : 'activity'}>{activity}</span>}
        </div>
        {monitorError && <Alert showIcon type="error" message={zh ? '运行状态更新失败' : 'Run status unavailable'} action={retry} />}
        {!monitor && !monitorError && <Skeleton active paragraph={{ rows: 4 }} />}
        {current && <Link className="active-run" to={monitorRunLink(current)}>
          <strong>{current.modelConfig.displayName || current.modelConfig.name}</strong>
          <small>{current.name}</small>
          {progress?.runId === current.id && progress.total > 0 && <div className="current-progress">
            <div><span>{zh ? '已完成' : 'Completed'}</span><strong>{progress.completed} / {progress.total}</strong></div>
            <progress value={progress.completed} max={progress.total} aria-label={zh ? '评测进度' : 'Evaluation progress'} />
          </div>}
        </Link>}
        {monitor && <>
          <Segmented size="small" value={visibleFeed} onChange={setFeed} aria-label={zh ? '运行记录' : 'Run list'}
            options={[{ value: 'paused', label: zh ? '最近暂停' : 'Paused' }, { value: 'recent', label: zh ? '最近结束' : 'Finished' }]} />
          <div className="run-feed" key={visibleFeed}>
            {!runs?.length && <p className="data-caption">{zh ? '暂无相关记录' : 'No matching runs'}</p>}
            {runs?.slice(0, current ? 1 : 3).map(run => {
              const paused = run.status === 'paused';
              const complete = run.status === 'completed';
              const status = paused ? (zh ? '已暂停' : 'Paused') : complete ? (zh ? '已完成' : 'Completed')
                : run.status === 'failed' ? (zh ? '失败' : 'Failed') : (zh ? '已取消' : 'Cancelled');
              return <Link key={run.id} className="run-feed-row" to={monitorRunLink(run)} title={(run.modelConfig.displayName || run.modelConfig.name) + " · " + run.name}>
                <span className={'feed-icon ' + run.status} aria-label={status} role="img">
                  {paused ? <PauseCircleOutlined /> : complete ? <CheckCircleOutlined /> : <CloseCircleOutlined />}
                </span>
                <span><strong>{run.modelConfig.displayName || run.modelConfig.name}</strong><small>{run.name}</small></span>
                <RightOutlined />
              </Link>;
            })}
          </div>
        </>}
        <Link className="monitor-entry" to={current ? monitorRunLink(current) : '/eval/live'}>
          {zh ? '进入运行监控' : 'Open monitor'} <ArrowRightOutlined />
        </Link>
      </section>

      <section className="section-surface dashboard-records" aria-labelledby="recent-heading">
        <div className="dashboard-panel-heading">
          <h2 id="recent-heading">{zh ? '近期报告' : 'Recent reports'}</h2>
          <Link to="/reports">{zh ? '全部报告' : 'All reports'} <ArrowRightOutlined /></Link>
        </div>
        {!monitor && !monitorError && <Skeleton active paragraph={{ rows: 3 }} />}
        {monitorError && !monitor && <p className="data-caption">{zh ? '暂时无法获取近期报告' : 'Recent reports unavailable'}</p>}
        {monitor && !recent.length && <p className="data-caption">{zh ? '近期暂无已完成的评测。' : 'No recently completed runs.'}</p>}
        {recent.map(run => <Link className="dashboard-record" key={run.id} to={'/report/' + encodeURIComponent(run.id)} title={run.name}>
          <span className="feed-icon"><FileTextOutlined /></span>
          <span><strong>{run.name}</strong><small>{run.modelConfig.displayName || run.modelConfig.name}</small></span>
          <time dateTime={run.updatedAt}>{stamp.format(new Date(run.updatedAt))}</time>
          <RightOutlined />
        </Link>)}
      </section>
      <section className="section-surface suite-links" aria-labelledby="suite-heading">
        <h2 id="suite-heading">{zh ? '专项评测' : 'Specialized suites'}</h2>
        <Link to="/office" className="office-entry">
          <span className="suite-art" aria-hidden="true"><i /><i /></span>
          <span><strong>{zh ? '办公智能体评测' : 'Office agents'}</strong>
            <small>{officeCount > 0 && (zh ? `${officeCount} 题 · ` : `${officeCount} tasks · `)}{zh ? '文件交付与复核' : 'Deliverables and review'}</small></span>
          <ArrowRightOutlined />
        </Link>
        <Link to="/go" className="go-entry">
          <span className="suite-art" aria-hidden="true"><i /><i /></span>
          <span><strong>{zh ? '围棋推理实验' : 'Go reasoning'}</strong>
            <small>{zh ? '60 题 · 六维推理能力' : '60 tasks · Six dimensions'}</small></span>
          <ArrowRightOutlined />
        </Link>
      </section>
    </div>
    <details className="workspace-method"><summary>{zh ? '查看评测流程' : 'View evaluation process'}</summary><EvalFlowDiagram /></details>
  </div>;
}
