import { useEffect, useState } from 'react';
import { Alert, Button, Card, Select, Space, Table, Typography } from 'antd';
import { Link } from 'react-router-dom';

type Axis = { id: string; label: string; count: number };
type Model = { id: string; name: string; displayName: string | null; modelType: string };
type Run = { id: string; status: string; go60?: { title: string; count: number; completed: number; average: number | null }[] };

async function api<T>(url: string, request?: RequestInit): Promise<T> {
  const response = await fetch(url, request);
  const result = await response.json();
  if (!response.ok || !result.success) throw new Error(result.error ?? '请求失败');
  return result.data;
}

export default function GoSix60() {
  const [pack, setPack] = useState<{ count: number; axes: Axis[] }>();
  const [models, setModels] = useState<Model[]>([]);
  const [model, setModel] = useState<string>();
  const [run, setRun] = useState<Run>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    Promise.all([api<{ count: number; axes: Axis[] }>('/api/go-six-60'), api<Model[]>('/api/models')])
      .then(([catalog, configured]) => { setPack(catalog); setModels(configured.filter(item => item.modelType !== 'judge')); })
      .catch(err => setError(String(err.message)));
  }, []);
  const runId = run?.id;
  const status = run?.status;
  useEffect(() => {
    if (!runId || !['pending', 'running'].includes(status ?? '')) return;
    const timer = window.setInterval(() => {
      api<Run>('/api/runs/' + encodeURIComponent(runId)).then(setRun).catch(err => setError(String(err.message)));
    }, 2200);
    return () => window.clearInterval(timer);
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
  return <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 860 }}>
    <div>
      <Typography.Title level={2} style={{ marginBottom: 6 }}>围棋六维评测</Typography.Title>
      <Typography.Text type="secondary">{pack?.count ?? 60} 题，分别查看六种推理能力的成绩。</Typography.Text>
    </div>
    <Card title="运行评测" extra={<Link to="/go/experiments">围棋实验工作台</Link>}>
      <Space wrap>
        <Select aria-label="被测模型" placeholder="选择已配置模型" value={model} onChange={setModel}
          style={{ minWidth: 230 }} options={models.map(item => ({ value: item.id, label: item.displayName ?? item.name }))} />
        <Button type="primary" onClick={start} loading={loading}
          disabled={!model || !pack || ['running', 'pending'].includes(status ?? '')}>开始评测</Button>
        {run && <Link to={'/eval/live/' + run.id}>查看进度</Link>}
        {run && <Link to={'/eval/' + run.id}>查看答卷</Link>}
      </Space>
      <Typography.Paragraph type="secondary" style={{ marginTop: 15, marginBottom: 0 }}>
        多步规划使用 KataGo。未配置引擎时，其他五维仍可运行。 <Link to="/settings">配置模型</Link>
      </Typography.Paragraph>
    </Card>
    {error && <Alert showIcon type="error" message={error} />}
    <Table rowKey="id" pagination={false} dataSource={pack?.axes ?? []} columns={[
      { title: '维度', dataIndex: 'label' },
      { title: '题量', dataIndex: 'count' },
      { title: '已评分', render: (_, axis) => run?.go60?.find(row => row.title === axis.label)?.completed ?? 0 },
      { title: '均分', render: (_, axis) => run?.go60?.find(row => row.title === axis.label)?.average?.toFixed(1) ?? '—' },
    ]} />
  </Space>;
}
