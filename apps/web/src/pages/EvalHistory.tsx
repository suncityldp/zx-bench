import PageIntro from '../components/PageIntro';
import { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { Alert, Button, Empty, Input, Modal, Pagination, Select, Skeleton, Tag, Tooltip, message } from 'antd';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { DeleteOutlined, DownOutlined, FileSearchOutlined, InfoCircleOutlined, MonitorOutlined, PlayCircleOutlined, SearchOutlined } from '@ant-design/icons';
import { useLanguage } from '../i18n';
import { formatScore } from '../utils/formatScore';
import './EvalHistory.css';

import type { RunOverview as RunItem } from '@zxbench/types';

interface GroupedRun {
  groupKey: string;
  mainRun: RunItem;
  allRuns: RunItem[];
  avgScore: number | null;
  status: string;
  createdAt: string;
  finishedAt: string | null;
  avgTokensPerSecond: number | null;
}

const statusColors: Record<string, string> = {
  pending: 'default',
  running: 'processing',
  paused: 'warning',
  completed: 'success',
  failed: 'error',
  cancelled: 'warning',
};

const statusLabel = (status: string, lang: 'zh' | 'en'): string => {
  const labels: Record<string, { zh: string; en: string }> = {
    pending: { zh: '等待中', en: 'Pending' },
    running: { zh: '运行中', en: 'Running' },
    paused: { zh: '已暂停', en: 'Paused' },
    completed: { zh: '已完成', en: 'Completed' },
    failed: { zh: '已中断', en: 'Interrupted' },
    cancelled: { zh: '已取消', en: 'Cancelled' },
  };
  return labels[status]?.[lang] ?? status;
};

function formatTimeShort(t: string | null): string {
  if (!t) return '-';
  const d = new Date(t);
  const M = String(d.getMonth() + 1).padStart(2, '0');
  const D = String(d.getDate()).padStart(2, '0');
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${M}-${D} ${h}:${m}`;
}

export default function EvalHistory() {
  const [runs, setRuns] = useState<RunItem[]>([]);
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const statusFilter = params.get('status') || undefined;
  const order = params.get('sort') || 'recent';
  const requestedPage = Number(params.get('page'));
  const size = Number(params.get('size'));
  const pageSize = [10, 20, 50, 100].includes(size) ? size : 10;
  const expanded = params.getAll('expanded');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const activeRequest = useRef<AbortController>();
  const [deleting, setDeleting] = useState(false);
  const navigate = useNavigate();
  const { lang } = useLanguage();
  const zh = lang === 'zh';

  function changeFilters(changes: Record<string, string | undefined>) {
    const next = new URLSearchParams(params);
    next.delete('page');
    next.delete('expanded');
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
  }

  function toggleGroup(key: string) {
    const next = new URLSearchParams(params);
    if (expanded.includes(key)) next.delete('expanded', key);
    else next.append('expanded', key);
    setParams(next, { replace: true });
  }

  const fetchRuns = useCallback(async (silent = false) => {
    activeRequest.current?.abort();
    const request = new AbortController();
    activeRequest.current = request;
    if (!silent) setLoading(true);
    try {
      const res = await fetch('/api/runs/overview', { signal: request.signal });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error('Failed to load evaluation history');
      if (request.signal.aborted) return;
      setRuns(json.data);
      setLoadError(false);
    } catch {
      if (!request.signal.aborted) setLoadError(true);
    } finally {
      if (!request.signal.aborted) {
        activeRequest.current = undefined;
        setLoading(false);
      }
    }
  }, []);

  // 初次加载 + 每 5 秒轮询，使重测/重试后的综合分实时变动
  useEffect(() => {
    void fetchRuns();
    const refresh = () => {
      if (!document.hidden && !activeRequest.current) void fetchRuns(true);
    };
    const timer = window.setInterval(refresh, 5000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      activeRequest.current?.abort();
    };
  }, [fetchRuns]);

  // 保留已取消记录，让用户能够查看及删除。
  const groupedRuns = useMemo<GroupedRun[]>(() => {
    const groups = new Map<string, RunItem[]>();
    for (const run of runs) {
      const key = run.groupName || `solo-${run.id}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(run);
    }

    const result: GroupedRun[] = [];
    for (const [key, groupRuns] of groups) {
      // 主运行：取最新的 completed，否则取最新的
      const main = groupRuns.find((r) => r.status === 'completed') || groupRuns[0];
      // 组状态：有 running/pending → running；有 paused → paused；全 failed → failed；否则取主运行状态
      let groupStatus = main.status;
      if (groupRuns.some((r) => r.status === 'running' || r.status === 'pending')) groupStatus = 'running';
      else if (groupRuns.some((r) => r.status === 'paused')) groupStatus = 'paused';

      // 聚合分数：取「最新一次」completed 运行的加权综合分（重测/重试后实时跟随最新结果，而非历史最高）
      const completedRuns = groupRuns.filter((r) => r.status === 'completed' && r.summary);
      const latestCompleted = completedRuns.length > 0
        ? completedRuns.reduce((a, b) => (new Date(b.updatedAt).getTime() > new Date(a.updatedAt).getTime() ? b : a))
        : null;
      const latestScore = (latestCompleted ?? main).summary?.averageScore ?? null;

      // 完成时间：取所有子运行中最大的 updatedAt（仅 completed 运行）
      const completedRunsAll = groupRuns.filter((r) => r.status === 'completed');
      const finishedAt = completedRunsAll.length > 0
        ? completedRunsAll.map((r) => r.updatedAt).sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0]
        : null;

      // Token 速度：取所有 completed 运行中最高的 avgTokensPerSecond
      const completedWithTokens = completedRuns.filter((r) => r.summary?.avgTokensPerSecond != null);
      const bestTps = completedWithTokens.length > 0
        ? Math.max(...completedWithTokens.map((r) => r.summary!.avgTokensPerSecond!))
        : null;

      result.push({
        groupKey: key,
        mainRun: main,
        allRuns: groupRuns.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
        avgScore: latestScore,
        status: groupStatus,
        createdAt: main.createdAt,
        finishedAt,
        avgTokensPerSecond: bestTps,
      });
    }
    return result.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [runs]);

  const confirmDelete = (items: RunItem[]) => {
    Modal.confirm({
      title: lang === 'en' ? `Delete ${items.length} evaluation record(s)?` : `删除 ${items.length} 条评测记录？`,
      content: <div>
        <p>{lang === 'en'
          ? 'This permanently deletes the selected runs, answers, scores and saved per-run reports. Model settings, questions and separately exported files are kept.'
          : '将永久删除所选运行、模型回答、评分及运行内保存的报告，不可撤销。不会删除模型配置、题库或单独导出的文件。'}</p>
        <div style={{ maxHeight: 180, overflow: 'auto' }}>{items.map(item => <div key={item.id}>{item.name}<br /><small>{item.id}</small></div>)}</div>
      </div>,
      okText: lang === 'en' ? 'Delete permanently' : '确认永久删除',
      cancelText: lang === 'en' ? 'Cancel' : '取消',
      okButtonProps: { danger: true },
      onOk: async () => {
        setDeleting(true);
        try {
          const response = await fetch('/api/runs/delete', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids: items.map(item => item.id) }),
          });
          const data = await response.json();
          if (!response.ok || !data.success) throw new Error(data.error || (lang === 'en' ? 'Delete failed' : '删除失败'));
          message.success(lang === 'en' ? 'Evaluation records deleted' : '评测记录已删除');
          await fetchRuns(true);
        } catch (error) {
          message.error(error instanceof Error ? error.message : (lang === 'en' ? 'Request failed' : '请求失败'));
          throw error;
        } finally { setDeleting(false); }
      },
    });
  };

  // 恢复评测
  const handleResume = async (runId: string) => {
    try {
      const res = await fetch(`/api/runs/${runId}/resume`, { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        message.success(lang === 'en' ? 'Evaluation resumed, redirecting to live monitor...' : '评测已恢复，正在跳转实时监控...');
        navigate(`/eval/live/${runId}`);
      } else {
        message.error(data.error || (lang === 'en' ? 'Resume failed' : '恢复失败'));
      }
    } catch {
      message.error(lang === 'en' ? 'Request failed' : '请求失败');
    }
  };

  const needle = search.trim().toLocaleLowerCase();
  const visible = groupedRuns.filter(group => (!statusFilter || group.status === statusFilter)
    && (!needle || group.allRuns.some(run =>
      [run.name, run.modelConfig?.name, run.id].some(value => value?.toLocaleLowerCase().includes(needle)))));
  if (order === 'fastest' || order === 'slowest') {
    visible.sort((a, b) => {
      if (a.avgTokensPerSecond == null) return b.avgTokensPerSecond == null ? 0 : 1;
      if (b.avgTokensPerSecond == null) return -1;
      return (a.avgTokensPerSecond - b.avgTokensPerSecond) * (order === 'fastest' ? -1 : 1);
    });
  }
  const lastPage = Math.max(1, Math.ceil(visible.length / pageSize));
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? Math.min(requestedPage, lastPage) : 1;
  const pageGroups = visible.slice((page - 1) * pageSize, page * pageSize);

  const scoreLabel = (
    <Tooltip title={zh
      ? '最近一次完成的运行所保存的摘要。打开报告查看当前固定分母分数和测量覆盖率。'
      : 'Saved summary of the latest completed run. Open the report for current fixed-denominator scores and coverage.'}>
      <span className="history-score-label" tabIndex={0}>{zh ? '存档摘要' : 'Archived score'} <InfoCircleOutlined /></span>
    </Tooltip>
  );

  const renderRun = (run: RunItem, group?: GroupedRun) => {
    const items = group?.allRuns ?? [run];
    const active = items.find(item => item.status === 'running' || item.status === 'pending');
    const resumable = items.find(item => item.status === 'paused') ?? items.find(item => item.status === 'failed');
    const status = group?.status ?? run.status;
    const score = group ? group.avgScore : run.summary?.averageScore;
    const speed = group ? group.avgTokensPerSecond : run.summary?.avgTokensPerSecond;
    const id = encodeURIComponent(run.id);
    const open = group && expanded.includes(group.groupKey);
    const deletionLabel = items.length > 1 ? (zh ? '删除整组' : 'Delete group') : (zh ? '删除' : 'Delete');

    return <div className="history-row">
      <div className="history-name">
        <Link to={'/eval/' + id}>{run.name}</Link>
        <span>{run.modelConfig?.name || '—'}</span>
        {!group && <code>{run.id}</code>}
        {group && items.length > 1 && (
          <button type="button" className="history-toggle" aria-expanded={open} onClick={() => toggleGroup(group.groupKey)}>
            <DownOutlined />{zh ? `${items.length} 次运行` : `${items.length} runs`}
          </button>
        )}
      </div>
      <div className="history-status"><Tag color={statusColors[status]}>{statusLabel(status, lang)}</Tag></div>
      <div className="history-data">
        <span className="history-mobile-label">{scoreLabel}</span>
        <strong>{score == null ? '—' : score.toFixed(2)}</strong>
      </div>
      <div className="history-data">
        <span className="history-mobile-label">{zh ? '生成速度' : 'Speed'}</span>
        <span>{speed == null ? '—' : `${speed >= 1000 ? (speed / 1000).toFixed(1) + 'K' : formatScore(speed)} t/s`}</span>
      </div>
      <div className="history-dates">
        <time dateTime={run.createdAt}><span className="history-date-label">{zh ? '开始 ' : 'Start '}</span>{formatTimeShort(run.createdAt)}</time>
        {group ? <span><span className="history-date-label">{zh ? '完成 ' : 'End '}</span>{formatTimeShort(group.finishedAt)}</span>
          : <span>{zh ? '题数' : 'Questions'} {run.summary?.completedScenarios ?? '—'}</span>}
      </div>
      <div className="history-actions">
        {active && <Button type="primary" size="small" icon={<MonitorOutlined />}
          onClick={() => navigate('/eval/live/' + encodeURIComponent(active.id))}>{zh ? '实时监控' : 'Monitor'}</Button>}
        {!active && resumable && <Button type="primary" size="small" icon={<PlayCircleOutlined />}
          onClick={() => handleResume(resumable.id)}>{zh ? (resumable.status === 'paused' ? '继续' : '恢复') : 'Resume'}</Button>}
        <Link to={'/report/' + id}><FileSearchOutlined />{zh ? '报告' : 'Report'}</Link>
        <Link to={'/eval/' + id}>{zh ? '详情' : 'Details'}</Link>
        <Tooltip title={deletionLabel}>
          <Button type="text" danger size="small" icon={<DeleteOutlined />} aria-label={deletionLabel}
            disabled={deleting || !!active} onClick={() => confirmDelete(items)} />
        </Tooltip>
      </div>
    </div>;
  };

  return (
    <div>
      <PageIntro title={zh ? '评测历史' : 'Evaluation history'}
        description={zh ? '按模型、评测名称或状态找回运行，查看详情和报告。' : 'Find past evaluations, check progress or open a completed report.'} />
      <section className="section-surface history-results" aria-busy={loading}>
        <div className="history-filters">
          <Input allowClear prefix={<SearchOutlined />} value={search} onChange={event => changeFilters({ q: event.target.value })}
            aria-label={zh ? '搜索评测' : 'Search runs'} placeholder={zh ? '搜索评测名、模型或运行 ID' : 'Evaluation, model or run ID'} />
          <Select allowClear value={statusFilter} onChange={value => changeFilters({ status: value })}
            aria-label={zh ? '评测状态' : 'Run status'} placeholder={zh ? '全部状态' : 'All statuses'}
            options={Object.keys(statusColors).filter(value => value !== 'pending').map(value => ({ value, label: statusLabel(value, lang) }))} />
          <Select value={order} aria-label={zh ? '排序方式' : 'Sort runs'} onChange={value => changeFilters({ sort: value === 'recent' ? undefined : value })}
            options={[
              { value: 'recent', label: zh ? '最新开始' : 'Newest first' },
              { value: 'fastest', label: zh ? '速度从高到低' : 'Fastest first' },
              { value: 'slowest', label: zh ? '速度从低到高' : 'Slowest first' },
            ]} />
          {!loading && !loadError && <span className="data-caption" aria-live="polite">
            {zh ? `${visible.length} 条记录` : `${visible.length} entries`}
          </span>}
        </div>
        {loadError && <Alert showIcon type="error" message={zh ? '评测历史更新失败' : 'Could not refresh evaluation history'}
          action={<Button size="small" onClick={() => fetchRuns()}>{zh ? '重试' : 'Retry'}</Button>} />}
        {loading ? <Skeleton active paragraph={{ rows: 6 }} /> : pageGroups.length ? <>
          <div className="history-heading">
            <span>{zh ? '评测名称 / 模型' : 'Evaluation / Model'}</span>
            <span>{zh ? '状态' : 'Status'}</span>
            {scoreLabel}
            <span>{zh ? '生成速度' : 'Speed'}</span>
            <span>{zh ? '开始 / 完成' : 'Start / Finish'}</span>
            <span>{zh ? '操作' : 'Actions'}</span>
          </div>
          <ul className="history-groups">
            {pageGroups.map(group => <li key={group.groupKey}>
              {renderRun(group.mainRun, group)}
              {group.allRuns.length > 1 && expanded.includes(group.groupKey) &&
                <ul className="history-children">
                  {group.allRuns.map(run => <li key={run.id}>{renderRun(run)}</li>)}
                </ul>}
            </li>)}
          </ul>
          <Pagination current={page} total={visible.length} pageSize={pageSize} responsive showSizeChanger showLessItems
            onChange={(value, nextSize) => {
              const next = new URLSearchParams(params);
              if (value === 1 || nextSize !== pageSize) next.delete('page');
              else next.set('page', String(value));
              if (nextSize === 10) next.delete('size');
              else next.set('size', String(nextSize));
              next.delete('expanded');
              setParams(next);
            }} />
        </> : !loadError && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={zh ? '暂无匹配的评测' : 'No matching evaluations'}>
          {(search || statusFilter) && <Button onClick={() => changeFilters({ q: undefined, status: undefined })}>
            {zh ? '清除筛选' : 'Clear filters'}
          </Button>}
        </Empty>}
      </section>
    </div>
  );
}
