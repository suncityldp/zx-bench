import { useEffect, useState } from 'react';
import { Alert, Button, Select, Skeleton } from 'antd';
import { ArrowRightOutlined, PlayCircleOutlined, SettingOutlined } from '@ant-design/icons';
import PageIntro from '../components/PageIntro';
import { Link } from 'react-router-dom';

type Axis = { id: string; label: string; count: number };
type Model = { id: string; name: string; displayName: string | null; modelType: string };
type Run = {
  id: string;
  name?: string;
  status: string;
  config?: { benchmarkSuite?: string };
  summary?: { averageScore?: number };
  go60?: { title: string; count: number; completed: number; average: number | null }[];
};

async function api<T>(url: string, request?: RequestInit): Promise<T> {
  const response = await fetch(url, request);
  const result = await response.json();
  if (!response.ok || !result.success) throw new Error(result.error ?? '请求失败');
  return result.data;
}

const statusLabels: Record<string, string> = {
  pending: '排队中', running: '运行中', paused: '已暂停', completed: '已完成', failed: '已中断', cancelled: '已取消',
};

export default function GoSix60({ experimentsAvailable }: { experimentsAvailable?: boolean }) {
  const [pack, setPack] = useState<{ count: number; axes: Axis[] }>();
  const [models, setModels] = useState<Model[]>([]);
  const [model, setModel] = useState<string>();
  const [run, setRun] = useState<Run>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [modelsBusy, setModelsBusy] = useState(true);
  const [modelsFailed, setModelsFailed] = useState(false);
  const [catalogRevision, setCatalogRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api<Model[]>('/api/models', { signal: controller.signal })
      .then(configured => { if (!controller.signal.aborted) setModels(configured.filter(item => item.modelType !== 'judge')); })
      .catch(() => { if (!controller.signal.aborted) setModelsFailed(true); })
      .finally(() => { if (!controller.signal.aborted) setModelsBusy(false); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    api<{ count: number; axes: Axis[]; latestRunId?: string }>('/api/go-six-60', { signal })
      .then(async catalog => {
        if (signal.aborted) return;
        setPack(catalog);
        const id = new URLSearchParams(window.location.search).get('run');
        if (!id) return;
        const saved = await api<Run>('/api/runs/' + encodeURIComponent(id), { signal });
        if (saved.config?.benchmarkSuite !== 'go_six_60') throw new Error('所选运行不属于围棋六维评测');
        if (!signal.aborted) {
          setRun(saved);

        }
      })
      .catch(err => { if (!signal.aborted) setError(String(err.message)); });
    return () => controller.abort();
  }, [catalogRevision]);
  const runId = run?.id;
  const status = run?.status;
  useEffect(() => {
    if (!runId || !['pending', 'running'].includes(status ?? '')) return;
    let active=true;
    const timer = window.setInterval(() => {
      api<Run>('/api/runs/' + encodeURIComponent(runId)).then(next=>{if(active)setRun(next);}).catch(err => {if(active)setError(String(err.message));});
    }, 2200);
    return () => {active=false;window.clearInterval(timer);};
  }, [runId, status]);
  const start = async () => {
    setError(undefined); setLoading(true);
    try {
      setRun(await api<Run>('/api/runs', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: '围棋六维 · 60 题', modelConfigId: model, dimensionIds: [],
          config: { benchmarkSuite: 'go_six_60', parallelism: 1, constraints: { maxReasoningTokens: 98000 } } }),
      }));
    } catch (err) { setError((err as Error).message); }
    finally { setLoading(false); }
  };
  const blockedReason = loading ? null : modelsBusy ? '正在读取模型列表'
    : modelsFailed ? '模型列表暂不可用' : !model ? '选择被测模型后可以开始'
    : !pack ? '等待题集加载' : ['running', 'pending'].includes(status ?? '') ? '当前题集已有一项进行中的评测' : null;

  const measured = run?.go60?.reduce((sum, axis) => sum + axis.completed, 0);
  return <div className="go-workspace content-stack">
    <PageIntro title="围棋六维评测" description="查看六种推理能力的测量覆盖与分数。"
      actions={<><Link className="workspace-action" to="/go/experiments">围棋实验工作台 <ArrowRightOutlined /></Link>
        {experimentsAvailable === false && <span className="go-lab-status">实验资源未安装</span>}</>} />
    <div className="go-work-grid">
      <section className="go-score-panel" aria-labelledby="go-score-heading">
        <div className="go-board-art" aria-hidden="true"><i /><i /><i /><i /><i /></div>
        <div className="section-head">
          <h2 id="go-score-heading">{run?.go60 ? '本次运行成绩' : '题集概况'}</h2>
          <span className="go-edition">正式题集</span>
        </div>
        {run?.go60 ? <>
          <p className="go-run-name">{run.name}</p>
          <dl className="go-metrics">
            <div><dt>已评分 / 题量</dt><dd>{measured} / {pack?.count ?? '—'}</dd></div>
            <div><dt>评测维度</dt><dd>{pack?.axes.length ?? '—'}</dd></div>
          </dl>
        </> : <dl className="go-metrics"><div><dt>题目</dt><dd>{pack?.count ?? '—'}</dd></div>
          <div><dt>评测维度</dt><dd>{pack?.axes.length ?? '—'}</dd></div></dl>}
        <div className="go-panel-footer">
          <span>{run ? statusLabels[run.status] ?? run.status : pack ? '等待运行' : '读取题集'}</span>
          {run && <><Link to={'/eval/live/' + encodeURIComponent(run.id)}>查看进度 <ArrowRightOutlined /></Link>
            <Link to={'/eval/' + encodeURIComponent(run.id)}>查看答卷 <ArrowRightOutlined /></Link></>}
        </div>
      </section>
      <section className="section-surface go-config" aria-labelledby="go-config-title">
        <div className="section-head"><h2 id="go-config-title">运行评测</h2>
          <Link className="workspace-action" to="/settings"><SettingOutlined />配置模型</Link></div>
        <div className="go-config-fields go-config-single">
          <label htmlFor="go-model">被测模型</label>
          <Select id="go-model" showSearch optionFilterProp="label" placeholder="选择已配置模型" loading={modelsBusy}
            value={model} onChange={setModel} disabled={loading || modelsBusy} options={models.map(item => ({ value: item.id, label: item.displayName ?? item.name }))} />
        </div>
        <div className="go-submit">
          <Button type="primary" icon={<PlayCircleOutlined />} onClick={start} loading={loading} disabled={Boolean(blockedReason)} aria-describedby="go-run-help">开始评测</Button>
          <span id="go-run-help" className="data-caption" role="status">{blockedReason ?? '按所选题集启动评测'}</span>
        </div>
        <details className="inline-disclosure"><summary>引擎与计分说明</summary>
          <p>多步规划使用 KataGo。未配置引擎时，其余五维仍可运行。</p>

        </details>
      </section>
    </div>
    {error && <Alert showIcon type="error" message="无法完成围棋评测操作" description={error}
      action={!pack && <Button size="small" onClick={() => { setError(undefined); setCatalogRevision(value => value + 1); }}>重试</Button>} />}
    <section className="section-surface go-axis-board" aria-labelledby="go-axis-heading">
      <div className="section-head"><h2 id="go-axis-heading">六维表现</h2>
        <p className="data-caption">进度条显示已评分题数，每维独立计分。</p></div>
      {!pack && !error && <Skeleton active paragraph={{ rows: 3 }} />}
      <div className="go-axis-grid">{pack?.axes.map(axis => {
        const result = run?.go60?.find(row => row.title === axis.label);
        const completed = result?.completed ?? 0;
        return <article key={axis.id} className="go-axis">
          <h3>{axis.label}</h3>
          <div className="go-axis-progress"><span>已评分</span><strong>{completed} / {axis.count}</strong></div>
          <progress value={completed} max={axis.count} aria-label={`${axis.label}已评分`} />
          <dl><div><dt>维度均分</dt><dd>{result?.average?.toFixed(2) ?? '—'}</dd></div></dl>
        </article>;
      })}</div>
    </section>
  </div>;
}
