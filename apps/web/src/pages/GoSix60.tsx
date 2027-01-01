import { useEffect, useState } from 'react';
import { Alert, Button, Select, Skeleton } from 'antd';
import { ArrowRightOutlined, PlayCircleOutlined, SettingOutlined } from '@ant-design/icons';
import PageIntro from '../components/PageIntro';
import { Link } from 'react-router-dom';

type Axis = { id: string; label: string; count: number };
type Mode = 'classic60' | 'diagnostic60' | 'quick24';
type Panel = { mode: Mode; count: number; axes: Axis[]; hash:string; firstCalls:number; maxCalls:number };
const titles: Record<Mode,string> = {classic60:'原版 60 题',diagnostic60:'诊断版 60 题',quick24:'快速初筛 24 题'};
type Model = { id: string; name: string; displayName: string | null; modelType: string };
type Run = {
  id: string;
  name?: string;
  status: string;
  config?: { benchmarkSuite?: string; go60Mode?: Mode };
  hash?: string;
  go60?: { id:string; title: string; count: number; completed: number; average: number | null;
    unmeasured:number; formatFailures:number; minimumAverage:number|null; metrics:{label:string;value:string}[] }[];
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
  const [panels, setPanels] = useState<Panel[]>([]);
  const [mode, setMode] = useState<Mode>('classic60');
  const pack = panels.find(panel => panel.mode === mode);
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
    api<{modes:Panel[]}>('/api/go-six-60', { signal })
      .then(async catalog => {
        if (signal.aborted) return;
        setPanels(catalog.modes);
        const id = new URLSearchParams(window.location.search).get('run');
        if (!id) return;
        const saved = await api<Run>('/api/go-six-60/runs/' + encodeURIComponent(id), { signal });
        if (saved.config?.benchmarkSuite !== 'go_six_60') throw new Error('所选运行不属于围棋六维评测');
        if (!signal.aborted) {
          setRun(saved);
          setMode(saved.config.go60Mode ?? 'classic60');
        }
      })
      .catch(err => { if (!signal.aborted) setError(String(err.message)); });
    return () => controller.abort();
  }, [catalogRevision]);
  const runId = run?.id;
  const status = run?.status;
  useEffect(() => {
    if (!runId || !['pending', 'running'].includes(status ?? '')) return;
    const controller = new AbortController();
    let timer: number;
    const poll = async () => {
      try {
        const next = await api<Run>('/api/go-six-60/runs/' + encodeURIComponent(runId), {signal:controller.signal});
        if (!controller.signal.aborted) { setRun(next); setError(undefined); }
      } catch (err) {
        if (!controller.signal.aborted) setError((err as Error).message);
      }
      if (!controller.signal.aborted) timer = window.setTimeout(poll, 2200);
    };
    timer = window.setTimeout(poll, 1200);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [runId, status]);
  const start = async () => {
    setError(undefined); setLoading(true);
    try {
      const next = await api<Run>('/api/runs', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: '围棋六维 · ' + titles[mode], modelConfigId: model, dimensionIds: [],
          config: { benchmarkSuite: 'go_six_60', go60Mode:mode, parallelism: 1 } }),
      });
      setRun(next);
      window.history.replaceState(window.history.state, '', '?run=' + encodeURIComponent(next.id));
    } catch (err) { setError((err as Error).message); }
    finally { setLoading(false); }
  };
  const blockedReason = loading ? null : modelsBusy ? '正在读取模型列表'
    : modelsFailed ? '模型列表暂不可用' : !model ? '选择被测模型后可以开始'
    : !pack ? '等待题集加载' : ['running', 'pending'].includes(status ?? '') ? '当前题集已有一项进行中的评测' : null;

  const measured = run?.go60?.reduce((sum, axis) => sum + axis.completed, 0);
  const count = run?.go60?.reduce((sum,axis) => sum + axis.count,0) ?? pack?.count;
  const busy = loading || status === 'pending' || status === 'running';
  const switchMode = (value: Mode) => {
    setRun(undefined); setMode(value); setError(undefined);
    window.history.replaceState(window.history.state, '', window.location.pathname);
  };
  return <div className="go-workspace content-stack">
    <PageIntro title="围棋六维评测" description="查看六种推理能力的测量覆盖与分数。"
      actions={<><Link className="workspace-action" to="/go/experiments">围棋实验工作台 <ArrowRightOutlined /></Link>
        {experimentsAvailable === false && <span className="go-lab-status">实验资源未安装</span>}</>} />
    <div className="go-work-grid">
      <section className="go-score-panel" aria-labelledby="go-score-heading">
        <div className="go-board-art" aria-hidden="true"><i /><i /><i /><i /><i /></div>
        <div className="section-head">
          <h2 id="go-score-heading">{run?.go60 ? '本次运行成绩' : '题集概况'}</h2>
          <span className="go-edition">{titles[mode]}</span>
        </div>
        {run?.go60 ? <>
          <p className="go-run-name">{run.name}</p>
          <dl className="go-metrics">
            <div><dt>已评分 / 题量</dt><dd>{measured} / {count ?? '—'}</dd></div>
            <div><dt>评测维度</dt><dd>{pack?.axes.length ?? '—'}</dd></div>
          </dl>
        </> : <dl className="go-metrics"><div><dt>题目</dt><dd>{pack?.count ?? '—'}</dd></div>
          <div><dt>评测维度</dt><dd>{pack?.axes.length ?? '—'}</dd></div></dl>}
        {pack && <p className="go-plan">{mode === 'quick24' ? '每维 4 题，仅供初筛，不能代替全卷排名。' :
          mode === 'diagnostic60' ? '子答等权计分，另列每题最低分的均值。' : '沿用原评分，按每题最低子答分计分。'}
          <br />预计 {pack.firstCalls}–{pack.maxCalls} 次请求，含规划追问。题包 {(run?.hash ?? pack.hash).slice(0,8)}</p>}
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
          <label htmlFor="go-panel">评测题集</label>
          <Select id="go-panel" value={mode} disabled={busy || !pack} onChange={switchMode}
            options={panels.map(panel => ({value:panel.mode,label:titles[panel.mode]}))} />
        </div>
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
          <p>多步规划使用 KataGo，按选点、反击预判、原定续着和实际应对四项计分。引擎不可用时，规划题标为未测量。</p>
          <p>诊断版和初筛版保留完整局面与追问。单个子答格式不合格计零分，轨迹缺失或中断单列。修复和状态统计只含有效子答。迁移的映射点统计仅限明确给出映射且选点在候选范围内的变式。随机命中率按同一批分支的合法应手等概率计算。</p>
        </details>
      </section>
    </div>
    {error && <Alert showIcon type="error" message="无法完成围棋评测操作" description={error}
      action={!pack && <Button size="small" onClick={() => { setError(undefined); setCatalogRevision(value => value + 1); }}>重试</Button>} />}
    <section className="section-surface go-axis-board" aria-labelledby="go-axis-heading">
      <div className="section-head"><h2 id="go-axis-heading">六维表现</h2>
        <p className="data-caption">均分仅含已测题。缺测和格式错误分开显示。</p></div>
      {!pack && !error && <Skeleton active paragraph={{ rows: 3 }} />}
      <div className="go-axis-grid">{pack?.axes.map(axis => {
        const result = run?.go60?.find(row => row.id === axis.id);
        const completed = result?.completed ?? 0;
        const planned = result?.count ?? axis.count;
        return <article key={axis.id} className="go-axis">
          <h3>{axis.label}</h3>
          <div className="go-axis-progress"><span>已评分</span><strong>{completed} / {planned}</strong></div>
          <progress value={completed} max={planned} aria-label={`${axis.label}已评分`} />
          <dl><div><dt>维度均分</dt><dd>{result?.average?.toFixed(2) ?? '—'}</dd></div>
            {result?.minimumAverage != null && axis.id !== 'opposition' &&
              <div><dt>最低子答均分</dt><dd>{result.minimumAverage.toFixed(2)}</dd></div>}
            {result && <div><dt>缺测 / 格式异常题</dt><dd>{result.unmeasured} / {result.formatFailures}</dd></div>}
            {result?.metrics.map(m => <div key={m.label}><dt>{m.label}</dt><dd>{m.value}</dd></div>)}
          </dl>
        </article>;
      })}</div>
    </section>
  </div>;
}
