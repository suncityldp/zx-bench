import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Button, Skeleton } from 'antd';
import { ArrowRightOutlined, HistoryOutlined, PlayCircleOutlined } from '@ant-design/icons';
import { useLanguage } from '../i18n';

export interface MonitorRun {
  id: string;
  name: string;
  status: string;
  groupName?: string;
  updatedAt: string;
  retrying?: string[];
  modelConfig: { name: string; displayName?: string };
}

export interface MonitorOverview {
  active: MonitorRun[];
  paused: MonitorRun[];
  recent: MonitorRun[];
}

export function monitorRunLink(run: MonitorRun) {
  return run.groupName && !run.retrying?.length
    ? `/eval/batch/${encodeURIComponent(run.groupName)}`
    : `/eval/live/${encodeURIComponent(run.id)}`;
}

export default function MonitorHome() {
  const { lang } = useLanguage();
  const zh = lang === 'zh';
  const [data, setData] = useState<MonitorOverview>();
  const [error, setError] = useState(false);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    async function load() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const response = await fetch('/api/runs/monitor', { signal: controller.signal });
        const payload = await response.json();
        if (!response.ok || !payload.success) throw Error('Monitor overview unavailable');
        if (!controller.signal.aborted) {
          setData(payload.data);
          setError(false);
        }
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        pending = false;
      }
    }
    setError(false);
    void load();
    const timer = window.setInterval(load, 5000);
    document.addEventListener('visibilitychange', load);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, [revision]);

  const statuses: Record<string, [string,string]> = {
    running: ['运行中', 'Running'], pending: ['排队中', 'Queued'], paused: ['已暂停', 'Paused'],
    completed: ['已完成', 'Complete'], failed: ['中断', 'Interrupted'], cancelled: ['已取消', 'Cancelled'],
  };
  const stamp = new Intl.DateTimeFormat(zh ? 'zh-CN' : 'en', {
    month: 'short',day: 'numeric',hour: '2-digit',minute: '2-digit',
  });
  const section = (title: string, runs: MonitorRun[], empty: string) => (
    <section className="monitor-section" aria-label={title}>
      <h2>{title}<span>{runs.length}</span></h2>
      {runs.length ? <div className="monitor-list">{runs.map(run => {
        const retrying = (run.retrying?.length ?? 0) > 0;
        const subtitle = retrying ? run.retrying!.join(' · ') : run.name;
        return <Link className="monitor-run" key={run.id}
          to={monitorRunLink(run)}>
          <div className="monitor-run-title">
            <strong>{run.modelConfig.displayName || run.modelConfig.name}</strong>
            <span title={subtitle}>{subtitle}</span>
          </div>
          <span className={`monitor-state state-${retrying ? 'running' : run.status}`}>
            {retrying ? (zh ? '补跑中' : 'Retrying') : statuses[run.status]?.[zh ? 0 : 1] ?? run.status}
          </span>
          <time dateTime={run.updatedAt}>{stamp.format(new Date(run.updatedAt))}</time>
          <ArrowRightOutlined aria-hidden />
        </Link>;
      })}</div> : <div className="monitor-empty">{empty}</div>}
    </section>
  );

  return <div className="monitor-overview">
    <header className="monitor-hero">
      <div>
        <h1>{zh ? '实时监控' : 'Evaluation monitor'}</h1>
        <p>{zh ? '查看模型进度、评分与最近的评测。' : 'Track model progress, scores, and recent runs.'}</p>
      </div>
      <div className="monitor-actions">
        <Link className="monitor-link-button" to="/eval/history"><HistoryOutlined />{zh ? '评测历史' : 'History'}</Link>
        <Link className="monitor-link-button primary" to="/eval/create"><PlayCircleOutlined />{zh ? '新建评测' : 'New run'}</Link>
      </div>
    </header>
    {error && <Alert showIcon type="error" message={zh ? '无法加载运行列表' : 'Could not load runs'}
      action={<Button size="small" onClick={() => refresh(revision + 1)}>{zh ? '重试' : 'Retry'}</Button>} />}
    {!data && !error && <Skeleton active paragraph={{rows: 6}} />}
    {data && <>
      {section(zh ? '进行中的评测' : 'Active runs', data.active, zh ? '当前没有运行中的通用评测。' : 'No general benchmark runs are active.')}
      {section(zh ? '最近的评测' : 'Recent runs', data.recent, zh ? '暂无已结束的评测。' : 'No completed runs yet.')}
      {data.paused?.length > 0 && <details className="monitor-paused">
        <summary>{zh ? '已暂停的评测' : 'Paused runs'} · {data.paused.length}</summary>
        {section(zh ? '暂停记录' : 'Paused evaluations', data.paused, '')}
      </details>}
    </>}
  </div>;
}
