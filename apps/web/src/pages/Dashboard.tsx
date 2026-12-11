import { useEffect, useState, type CSSProperties } from 'react';
import { Alert, Button, Skeleton } from 'antd';
import { ArrowRightOutlined, PlusOutlined } from '@ant-design/icons';
import { Link } from 'react-router-dom';
import PageIntro from '../components/PageIntro';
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
  const [sortByCount, setSortByCount] = useState(true);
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
  const maximum = Math.max(0, ...rows.map(row => row.count));
  const ceiling = Math.max(4, Math.ceil(maximum / 40) * 40);
  const dimensions = sortByCount ? [...rows].sort((a, b) => b.count - a.count) : rows;
  const current = monitor?.active[0];
  const activity = current ? (current.retrying?.length ? (zh ? '补跑中' : 'Retrying')
    : current.status === 'pending' ? (zh ? '排队中' : 'Queued') : (zh ? '运行中' : 'Running')) : null;
  const recent = monitor?.recent.filter(run => run.status === 'completed').slice(0, 3) ?? [];
  const retry = <Button size="small" onClick={() => setRevision(previous => previous + 1)}>{zh ? '重试' : 'Retry'}</Button>;

  return <div className="dashboard-workspace">
    <PageIntro title={zh ? '评测工作台' : 'Evaluation workspace'}
      description={zh ? '查看题库分布、当前运行与近期报告。' : 'See the question bank, active runs, and recent reports.'}
      actions={<Link className="workspace-action primary" to="/eval/create"><PlusOutlined />{zh ? '新建评测' : 'New evaluation'}</Link>} />
    <div className="dashboard-grid">
      <section className="bank-distribution" aria-labelledby="bank-heading">
        <div className="dashboard-panel-heading">
          <h2 id="bank-heading">{zh ? '主库题量分布' : 'Main-bank distribution'}</h2>
          <button type="button" className="bank-sort" onClick={() => setSortByCount(value => !value)} aria-pressed={sortByCount}>
            {sortByCount ? (zh ? '按题量' : 'By count') : (zh ? '按维度' : 'By dimension')}
          </button>
        </div>
        {statsError && <Alert showIcon type="error" message={zh ? '主库统计加载失败' : 'Could not load bank statistics'} action={retry} />}
        {stats ? <>
          <div className="bank-count"><strong>{number.format(stats.questionCount)}</strong><span>{zh ? '道主库题目' : 'main-bank questions'}</span></div>
          {dimensions.length > 0 ? <div className="bank-chart" role="list" aria-label={zh ? '各维度题目数' : 'Questions by dimension'}>
            {dimensions.map(row => {
              const label = dimLabel(row.name, lang);
              return <div className="bank-column" role="listitem" key={row.name} title={label}>
                <div className={`bank-track${row.count === maximum ? ' peak' : ''}`}>
                  <div className="bank-bar" style={{ height: `${row.count / ceiling * 100}%`, '--bar-size': `${row.count / ceiling * 100}%` } as CSSProperties}>
                    <span>{number.format(row.count)}</span>
                  </div>
                </div>
                <span className="bank-label">{label}</span>
              </div>;
            })}
          </div> : <p>{zh ? '主库暂无维度数据。' : 'No dimension data.'}</p>}
          <div className="bank-note">
            <span>{zh ? `可运行 ${number.format(stats.runnableQuestionCount)} 题 · ${rows.length} 个主库维度` : `${number.format(stats.runnableQuestionCount)} runnable · ${rows.length} dimensions`}</span>
            {officeCount > 0 && <Link to="/office">{zh ? `办公专项 ${officeCount} 题` : `Office suite: ${officeCount}`} <ArrowRightOutlined /></Link>}
          </div>
        </> : !statsError && <Skeleton active paragraph={{ rows: 4 }} />}
      </section>
      <section className="dashboard-current" aria-labelledby="current-heading">
        <div className="dashboard-panel-heading">
          <h2 id="current-heading">{zh ? '当前运行' : 'Current run'}</h2>
          {activity && <span className="workspace-state">{activity}</span>}
        </div>
        {monitorError && <Alert showIcon type="error" message={zh ? '运行状态更新失败' : 'Run status unavailable'} action={retry} />}
        {current && <div className="current-model">
          <h3>{current.modelConfig.displayName || current.modelConfig.name}</h3>
          <p>{current.name}</p>
          {progress?.runId === current.id && progress.total > 0 && <div className="current-progress">
            <div><span>{zh ? '已完成' : 'Completed'}</span><strong>{progress.completed} / {progress.total}</strong></div>
            <progress value={progress.completed} max={progress.total} aria-label={zh ? '评测进度' : 'Evaluation progress'} />
          </div>}
        </div>}
        {!monitor && !monitorError && <Skeleton active paragraph={{ rows: 2 }} />}
        {monitor && !current && <p className="dashboard-muted">{zh ? '当前没有运行中的评测。' : 'No runs are active.'}</p>}
        <Link className="workspace-action" to={current ? monitorRunLink(current) : '/eval/live'}>
          {zh ? '进入运行监控' : 'Open monitor'} <ArrowRightOutlined />
        </Link>
        {monitor && <dl className="current-counts">
          <div><dt>{zh ? '进行中' : 'Active'}</dt><dd>{monitor.active.length}</dd></div>
          <div><dt>{zh ? '最近暂停' : 'Recently paused'}</dt><dd>{monitor.paused.length}</dd></div>
          <div><dt>{zh ? '最近结束' : 'Recent runs'}</dt><dd>{monitor.recent.length}</dd></div>
        </dl>}
      </section>
      <section className="dashboard-records" aria-labelledby="recent-heading">
        <div className="dashboard-panel-heading">
          <h2 id="recent-heading">{zh ? '近期报告' : 'Recent reports'}</h2>
          <Link to="/reports">{zh ? '全部报告' : 'All reports'} <ArrowRightOutlined /></Link>
        </div>
        {monitor && !recent.length && <p className="dashboard-muted">{zh ? '最近暂无已完成的评测。' : 'No recently completed runs.'}</p>}
        {recent.map(run => <Link className="dashboard-record" key={run.id} to={'/report/' + encodeURIComponent(run.id)}>
          <time dateTime={run.updatedAt}>{stamp.format(new Date(run.updatedAt))}</time>
          <div><strong>{run.name}</strong><small>{run.modelConfig.displayName || run.modelConfig.name}</small></div>
          <ArrowRightOutlined />
        </Link>)}
      </section>
      <section className="dashboard-records" aria-labelledby="history-heading">
        <div className="dashboard-panel-heading">
          <h2 id="history-heading">{zh ? '历史记录' : 'History'}</h2>
          <Link to="/eval/history">{zh ? '评测历史' : 'Run history'} <ArrowRightOutlined /></Link>
        </div>
        {stats && <dl className="dashboard-totals">
          <div><dt>{zh ? '历史评测' : 'Evaluation runs'}</dt><dd>{number.format(stats.totalRuns)}</dd></div>
          <div><dt>{zh ? '已完成评测' : 'Completed runs'}</dt><dd>{number.format(stats.completedRuns)}</dd></div>
          <div><dt>{zh ? '历史结果记录' : 'Historical result records'}</dt><dd>{number.format(stats.totalResults)}</dd></div>
        </dl>}
      </section>
    </div>
    <details className="workspace-method"><summary>{zh ? '查看评测流程' : 'View evaluation process'}</summary><EvalFlowDiagram /></details>
  </div>;
}
