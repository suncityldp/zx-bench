import PageIntro from '../components/PageIntro';
import { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { Alert, Button, Empty, Input, Modal, Pagination, Select, Skeleton, Tag, Tooltip, message } from 'antd';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { DeleteOutlined, InfoCircleOutlined, MonitorOutlined, SearchOutlined } from '@ant-design/icons';
import { useLanguage } from '../i18n';
import { formatScore } from '../utils/formatScore';
import './EvalHistory.css';

import type { RunOverview as RunItem } from '@zxbench/types';

import {combineHistory,modelGroups,type HistoryRun} from './historyModels'
import HistoryEvidence,{points} from './HistoryEvidence'
import {Drawer} from 'antd'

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
  const [archive,setArchive]=useState<HistoryRun[]>([])
  const [archiveError,setArchiveError]=useState(false)
  const [selected,setSelected]=useState('')
  const model=params.get('model')
  useEffect(()=>{
    const controller=new AbortController()
    const load=async()=>{
      try{
        const res=await fetch('/history-v1/index.json',{cache:'no-cache',signal:controller.signal})
        const body=await res.json()
        if(!res.ok||body.version!==1||!Array.isArray(body.runs))throw Error()
        if(!controller.signal.aborted){setArchive(body.runs);setArchiveError(res.headers.has('X-History-Stale'))}
      }catch{if(!controller.signal.aborted)setArchiveError(true)}
    }
    void load()
    const timer=setInterval(()=>{if(!document.hidden)void load()},60000)
    return ()=>{controller.abort();clearInterval(timer)}
  },[])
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

  const groupedRuns=useMemo(()=>modelGroups(combineHistory(archive,runs)),[archive,runs])
  const focused=groupedRuns.find(g=>g.key===model)
  const evidence=focused?.items.find(item=>item.id===selected)
  const showModel=(key?:string)=>{
    const next=new URLSearchParams(params)
    if(key)next.set('model',key)
    else next.delete('model')
    setSelected('')
    setParams(next)
  }

  const confirmDelete = (items: RunItem[]) => {
    Modal.confirm({
      title: lang === 'en' ? `Delete ${items.length} evaluation record(s)?` : `删除 ${items.length} 条评测记录？`,
      content: <div>
        <p>{lang === 'en'
          ? 'This permanently deletes the selected runs, answers, scores and saved per-run reports. The independent history archive and exports are kept.'
          : '将删除当前工作库中的运行、答卷、评分及报告。独立历史库和导出文件仍会保留。'}</p>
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
  const visible = groupedRuns.filter(group => (!statusFilter || group.items.some(r=>r.status===statusFilter))
    && (!needle || group.title.toLowerCase().includes(needle)|| group.items.some(run =>
      [run.name, run.modelConfig?.name, run.id].some(value => value?.toLocaleLowerCase().includes(needle)))));
  if (order === 'fastest' || order === 'slowest') {
    visible.sort((a, b) => {
      if (a.speed == null) return b.speed == null ? 0 : 1;
      if (b.speed == null) return -1;
      return (a.speed - b.speed) * (order === 'fastest' ? -1 : 1);
    });
  }
  const lastPage = Math.max(1, Math.ceil(visible.length / pageSize));
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? Math.min(requestedPage, lastPage) : 1;
  const pageGroups = visible.slice((page - 1) * pageSize, page * pageSize);

  const scoreLabel = <Tooltip title={zh?'优先展示复核后综合成绩。其余取完成题数最多的已完成批次，同题数取最近一次。':'Reviewed score or most recent completed run with largest coverage.'}>
    <span>{zh?'综合 / 存档分':'Score'} <InfoCircleOutlined /></span>
  </Tooltip>

  if(focused)return <section className="section-surface hist-model">
    <Button onClick={()=>showModel()}>{zh?'← 全部模型':'← All models'}</Button>
    <h2>{focused.title}</h2>
    <p>{focused.key} · {focused.items.length} {zh?'次运行':'runs'}</p>
    {focused.items.filter(r=>r.review).slice(0,1).map(run=><HistoryEvidence key={run.id} run={run} zh={zh}/>)}
    <h3>{zh?'测试记录':'Run history'}</h3>
    <div className="hist-scroll"><table>
      <thead><tr>{(zh?['测试名称 / 运行 ID','时间','状态','原测题数','原库分','复核综合','操作']:['Run','Start','Status','Items','Stored','Reviewed','Actions']).map(x=><th key={x}>{x}</th>)}</tr></thead>
      <tbody>{focused.items.map(run=>{
        const id=encodeURIComponent(run.id)
        const active=['pending','running'].includes(run.status)
        return <tr key={id}>
          <td>{run.parentRunId&&<Tag>{zh?'复测':'Retest'}</Tag>}{run.name}<small>{run.id}</small>
            {run.review&&<small>{run.batch} · {zh?'本轮':'Current'} {run.review.current} · {zh?'复用':'Reused'} {run.review.reuse}</small>}
          </td>
          <td>{new Date(run.createdAt).toLocaleString()}</td>
          <td><Tag color={statusColors[run.status]}>{statusLabel(run.status,lang)}</Tag></td>
          <td>{run.summary?.completedScenarios??'—'}</td><td>{points(run.summary?.averageScore)}</td>
          <td>{points(run.review?.after?.composite.averageScore)}</td>
          <td><div className="history-actions">
            {run.detail && <Button size="small" onClick={()=>setSelected(run.id)}>{zh?'逐题':'Scores'}</Button>}
            {run.live && <>
              {active && <Link to={'/eval/live/'+id}>{zh?'监控':'Live'}</Link>}
              {['paused','failed'].includes(run.status)&&<Button size="small" onClick={()=>handleResume(run.id)}>{zh?'继续':'Resume'}</Button>}
              <Link to={'/report/'+id}>{zh?'报告':'Report'}</Link>
              <Link to={'/eval/'+id}>{zh?'详情':'Details'}</Link>
              <Button type="text" danger size="small" icon={<DeleteOutlined/>} aria-label={zh?'删除':'Delete'} disabled={deleting||active} onClick={()=>confirmDelete([run])}/>
            </>}
          </div></td>
        </tr>
      })}</tbody></table></div>
    <Drawer width="min(1080px,96vw)" title={focused.title} open={!!evidence} onClose={()=>setSelected('')}>
      {evidence && <HistoryEvidence key={evidence.id} run={evidence} zh={zh}/>}
    </Drawer>
  </section>

  return (
    <div>
      <PageIntro title={zh ? '评测历史' : 'Evaluation history'}
        description={zh ? '每个模型一行。进入模型查看原测、复测、AI Judge 补判和逐题成绩。' : 'Find past evaluations, check progress or open a completed report.'} />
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
            {zh ? `${visible.length} 个模型` : `${visible.length} models`}
          </span>}
        </div>
        {archiveError && <Alert type="warning" showIcon message={zh?"历史库暂不可用，仅显示上次载入的归档和当前实例。":"Archive unavailable"}/>}
        {loadError && <Alert showIcon type="error" message={zh ? '评测历史更新失败' : 'Could not refresh evaluation history'}
          action={<Button size="small" onClick={() => fetchRuns()}>{zh ? '重试' : 'Retry'}</Button>} />}
        {loading ? <Skeleton active paragraph={{ rows: 6 }} /> : pageGroups.length ? <>
          <div className="history-heading">
            <span>{zh ? '模型 / 测试次数' : 'Evaluation / Model'}</span>
            <span>{zh ? '状态' : 'Status'}</span>
            {scoreLabel}
            <span>{zh ? '生成速度' : 'Speed'}</span>
            <span>{zh ? '最近测试' : 'Last run'}</span>
            <span>{zh ? '操作' : 'Actions'}</span>
          </div>
          <ul className="history-groups">
            {pageGroups.map(g=>{
              const status=g.active?.status ?? (g.main.review?.after?'completed':g.latest.status)
              const review=g.main.review
              const url=new URLSearchParams(params)
              url.set('model',g.key)
              return <li key={g.key} className="history-row">
                <div className="history-name">
                  <Link to={'?'+url.toString()}>{g.title}</Link>
                  <span>{g.items.length} {zh?'次运行':'runs'} · {review?.after?`${review.coverage} ${zh?'题 · AI Judge 已复核':'reviewed'}`:g.active?zh?'测评中':'Live':zh?'历史存档':'Archived'}</span>
                </div>
                <div className="history-status"><Tag color={statusColors[status]}>{statusLabel(status,lang)}</Tag></div>
                <div className="history-data"><span className="history-mobile-label">{scoreLabel}</span><strong>{points(g.score)}</strong>
                  {g.score!=null&&<small>{review?.after?zh?'复核后':'Reviewed':zh?'历史原分':'Stored'}</small>}</div>
                <div className="history-data">{g.speed==null?'—':formatScore(g.speed)+' t/s'}</div>
                <div className="history-dates">{formatTimeShort(g.latest.createdAt)}</div>
                <div className="history-actions">
                  {g.active&&<Link to={'/eval/live/'+encodeURIComponent(g.active.id)}><MonitorOutlined/>{zh?'实时监控':'Monitor'}</Link>}
                  <Button size="small" onClick={()=>showModel(g.key)}>{zh?'测试详情':'Tests'}</Button>
                </div>
              </li>
            })}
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
