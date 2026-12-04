import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Table, Tag, Spin, Empty, Card, Tooltip } from 'antd';
import { FileTextOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';

interface ReportEntry {
  runId: string;
  runName: string;
  modelName: string;
  provider: string;
  status: string;
  totalScenarios: number;
  averageScore: number | null;
  passRate: number | null;
  passCount: number | null;
  redLineCount: number | null;
  createdAt: string;
}

function scoreColor(score: number): string {
  if (score >= 80) return '#52c41a';
  if (score >= 60) return '#1890ff';
  if (score >= 40) return '#faad14';
  return '#f5222d';
}

function observedNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export default function ReportList() {
  const navigate = useNavigate();
  const [data, setData] = useState<ReportEntry[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/runs?status=completed')
      .then((r) => r.json())
      .then((res) => {
        if (res.success && Array.isArray(res.data)) {
          const entries: ReportEntry[] = res.data
            .filter((r: { status: string }) => r.status === 'completed')
            .map((r: {
              id: string;
              name: string;
              modelConfig?: { name: string; provider: string };
              modelConfigId?: string;
              _count?: { scenarioResults: number };
              createdAt: string;
              status: string;
            }) => ({
              runId: r.id,
              runName: r.name || '未命名',
              modelName: r.modelConfig?.name || '未知模型',
              provider: r.modelConfig?.provider || '-',
              status: r.status,
              totalScenarios: r._count?.scenarioResults ?? 0,
              averageScore: null,
              passRate: null,
              passCount: null,
              redLineCount: null,
              createdAt: r.createdAt,
            }));
          setData(entries);
        }
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, []);

  // 加载每条运行的报告摘要
  useEffect(() => {
    if (data.length === 0) return;
    let cancelled = false;
    (async () => {
      const updated = await Promise.all(
        data.map(async (entry) => {
          try {
            const res = await fetch(`/api/runs/${entry.runId}/report`);
            const json = await res.json();
            if (json.success && json.data) {
              return {
                ...entry,
                averageScore: observedNumber(json.data.completeAssessment?.averageScore ?? json.data.averageScore),
                passRate: observedNumber(json.data.passRate),
                passCount: observedNumber(json.data.passCount),
                totalScenarios: json.data.totalScenarios ?? entry.totalScenarios,
                redLineCount: observedNumber(json.data.redLineCount),
              };
            }
            return entry;
          } catch {
            return entry;
          }
        })
      );
      if (!cancelled) setData(updated);
    })();
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.length > 0]);

  // 按成绩降序排列
  data.sort((a, b) => (b.averageScore ?? -Infinity) - (a.averageScore ?? -Infinity));

  const columns: ColumnsType<ReportEntry> = [
    {
      title: '评测名称',
      dataIndex: 'runName',
      key: 'runName',
      width: 200,
      render: (name: string, record: ReportEntry) => (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <FileTextOutlined style={{ color: 'var(--text-helper)' }} />
          <span style={{ fontWeight: 500 }}>{name}</span>
          <Tag color={record.status === 'completed' ? 'green' : 'default'} style={{ margin: 0 }}>{record.status === 'completed' ? '已完成' : record.status}</Tag>
        </div>
      ),
    },
    {
      title: '模型',
      dataIndex: 'modelName',
      key: 'modelName',
      width: 180,
      render: (name: string, record: ReportEntry) => (
        <div>
          <div style={{ fontWeight: 600 }}>{name}</div>
          <div style={{ fontSize: 11, color: 'var(--text-helper)' }}>{record.provider}</div>
        </div>
      ),
    },
    {
      title: '综合分',
      dataIndex: 'averageScore',
      key: 'averageScore',
      width: 90,
      sorter: (a, b) => (a.averageScore ?? -Infinity) - (b.averageScore ?? -Infinity),
      defaultSortOrder: 'descend',
      render: (score: number | null) => score === null ? (
        <Tooltip title="报告摘要尚未获取"><span>—</span></Tooltip>
      ) : (
        <span style={{ fontSize: 18, fontWeight: 700, color: scoreColor(score) }}>{score.toFixed(2)}</span>
      ),
    },
    {
      title: '通过率',
      key: 'passRate',
      width: 100,
      render: (_: unknown, record: ReportEntry) => (
        <div>
          <span style={{ fontWeight: 600, color: record.passRate === null ? 'var(--text-helper)' : record.passRate >= 70 ? '#52c41a' : '#faad14' }}>
            {record.passRate === null ? '—' : `${record.passRate}%`}
          </span>
          <div style={{ fontSize: 11, color: 'var(--text-helper)' }}>{record.passCount ?? '—'}/{record.totalScenarios}</div>
        </div>
      ),
    },
    {
      title: '题数',
      dataIndex: 'totalScenarios',
      key: 'totalScenarios',
      width: 70,
      render: (n: number) => <span style={{ color: n >= 400 ? '#52c41a' : 'var(--text-helper)' }}>{n}</span>,
    },
    {
      title: '安全红线',
      dataIndex: 'redLineCount',
      key: 'redLineCount',
      width: 80,
      render: (n: number | null) => (
        n === null ? <Tooltip title="报告摘要尚未获取"><span>—</span></Tooltip>
          : n > 0
          ? <Tag color="red">{n}</Tag>
          : <Tag color="green">无</Tag>
      ),
    },
    {
      title: '评测时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 120,
      render: (t: string) => <span style={{ fontSize: 12, color: 'var(--text-helper)' }}>{new Date(t).toLocaleString('zh-CN')}</span>,
    },
    {
      title: '操作',
      key: 'action',
      width: 100,
      fixed: 'right',
      render: (_: unknown, record: ReportEntry) => (
        <a onClick={() => navigate(`/report/${record.runId}`)}>查看报告</a>
      ),
    },
  ];

  return (
    <div style={{ maxWidth: 1200, margin: '0 auto' }}>
      <h2 className="swiss-page-title" style={{ marginBottom: 24 }}>评测报告</h2>
      <p><a href="/api/iteration-delivery/20261028-v3/report/export">下载本轮交付汇总（JSON）</a>：20题固定成果对照、54份首轮答卷，以及已有误判记录、覆盖与成本信息；未知项保留未知。</p>
      <Card className="swiss-card" title="受审软件成果" style={{ marginBottom: 24 }}>
        <p>5道题、35份既有软件成果：完整完成12份，未完整完成23份。保留原分数与受审判定，不计入模型排名。</p>
        <a href="/api/reviewed-program-completions/review-bound-program-completion-v1-runtime-20261028-agent/report/export">
          下载受审软件成果报告（JSON）
        </a>
      </Card>
      <Card className="swiss-card">
        {loading ? <div style={{ padding: 80, textAlign: 'center' }}><Spin size="large" /></div>
          : data.length === 0 ? <Empty description="暂无已完成的评测报告" style={{ padding: 80 }} />
          : <Table
          columns={columns}
          dataSource={data}
          rowKey="runId"
          scroll={{ x: 1000 }}
          pagination={false}
          size="middle"
        />}
      </Card>
    </div>
  );
}
