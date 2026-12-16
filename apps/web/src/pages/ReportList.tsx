import PageIntro from '../components/PageIntro';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Table, Tag, Spin, Input, Empty, Card, Tooltip, Alert } from 'antd';
import { FileTextOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import { formatScore } from '../utils/formatScore';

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
  if (score >= 80) return 'var(--success-ink)';
  if (score >= 60) return 'var(--accent)';
  if (score >= 40) return 'var(--warning-ink)';
  return 'var(--error-ink)';
}

function observedNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export default function ReportList() {
  const [data, setData] = useState<ReportEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState(false);
  const [params, setParams] = useSearchParams();
  const query = params.get('q')?.trim() ?? '';
  const pageSize = 12;
  const filtered = useMemo(() => {
    const term = query.toLowerCase();
    return data.filter(entry => [entry.runName, entry.modelName, entry.runId].some(value => value.toLowerCase().includes(term)));
  }, [data, query]);
  const page = Math.min(Math.max(1, Number.parseInt(params.get('page') || '1', 10) || 1), Math.ceil(filtered.length / pageSize) || 1);
  function showPage(nextPage: number, text: string) {
    const next = new URLSearchParams(params);
    if (nextPage > 1) next.set('page', String(nextPage));
    else next.delete('page');
    if (text.trim()) next.set('q', text.trim());
    else next.delete('q');
    setParams(next);
  }
  const [summaries, setSummaries] = useState<Record<string, ReportEntry>>({});

  useEffect(() => {
    fetch('/api/runs/overview')
      .then((r) => r.json())
      .then((res) => {
        if (res.success && Array.isArray(res.data)) {
          const entries: ReportEntry[] = res.data
            .filter((r: { status: string }) => r.status === 'completed')
            .map((r: {
              id: string;
              name: string;
              modelConfig?: { name: string; provider: string };
              summary: { totalScenarios?: number };
              createdAt: string;
              status: string;
            }) => ({
              runId: r.id,
              runName: r.name || '未命名',
              modelName: r.modelConfig?.name || '未知模型',
              provider: r.modelConfig?.provider || '-',
              status: r.status,
              totalScenarios: r.summary.totalScenarios ?? 0,
              averageScore: null,
              passRate: null,
              passCount: null,
              redLineCount: null,
              createdAt: r.createdAt,
            }));
          setData(entries);
        }
      })
      .catch(() => setListError(true))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const pageRows = filtered.slice((page - 1) * pageSize, page * pageSize);
    const outstanding = pageRows.filter(row => !summaries[row.runId]);
    async function load(entry: ReportEntry) {
      try {
        const res = await fetch('/api/runs/' + encodeURIComponent(entry.runId) + '/report?view=summary', { signal: controller.signal });
        const json = await res.json();
        if (res.ok && json.success) {
          const report = json.data;
          return {
            ...entry,
            averageScore: observedNumber(report.penalizedScore ?? report.completeAssessment?.averageScore ?? report.averageScore),
            passRate: observedNumber(report.passRate),
            passCount: observedNumber(report.passCount),
            totalScenarios: report.totalScenarios ?? entry.totalScenarios,
            redLineCount: observedNumber(report.redLineCount),
          };
        }
      } catch {
        // A failed summary leaves the row and its report link available.
      }
      return entry;
    }
    if (outstanding.length) void Promise.all(outstanding.map(load)).then(rows => {
      if (!controller.signal.aborted) setSummaries(current => ({
        ...current, ...Object.fromEntries(rows.map(row => [row.runId, row])),
      }));
    });
    return () => controller.abort();
  }, [filtered, page, summaries]);

  const columns: ColumnsType<ReportEntry> = [
    {
      title: '评测名称',
      dataIndex: 'runName',
      key: 'runName',
      width: 235,
      render: (name: string, record: ReportEntry) => (
        <Link className="report-name-link" to={'/report/' + encodeURIComponent(record.runId)}>
          <FileTextOutlined /><span>{name}</span>
        </Link>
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
          <span style={{ fontWeight: 600, color: record.passRate === null ? 'var(--text-helper)' : record.passRate >= 70 ? 'var(--success-ink)' : 'var(--warning-ink)' }}>
            {record.passRate === null ? '—' : `${formatScore(record.passRate)}%`}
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
      render: (n: number) => <span style={{ color: 'var(--text-secondary)' }}>{n}</span>,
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
        <Link to={`/report/${encodeURIComponent(record.runId)}`}>查看报告</Link>
      ),
    },
  ];

  return (
    <div style={{ maxWidth: 1200, margin: '0 auto' }}>
      <PageIntro title="评测报告" description="从最近完成的评测进入报告，查看计分口径和答卷证据。" />
      {listError && <Alert type="error" showIcon message="报告列表读取失败" style={{ marginBottom: 12 }} />}
      <section className="section-surface report-browser">
        <div className="section-head">
          <h2>已完成评测 <span className="data-caption">{filtered.length} 份报告</span></h2>
          <Input.Search key={query} defaultValue={query} allowClear aria-label="搜索报告" placeholder="搜索评测名称、模型或运行 ID"
            onSearch={value => showPage(1, value)} style={{ width: 320, maxWidth: '100%' }} />
        </div>
        {loading ? <div style={{ padding: 60, textAlign: 'center' }}><Spin size="large" /></div>
          : !listError && (filtered.length === 0 ? <Empty description={query ? '没有匹配的评测报告' : '暂无已完成的评测报告'} />
          : <Table
          columns={columns}
          dataSource={filtered.map(entry => summaries[entry.runId] ?? entry)}
          rowKey="runId"
          scroll={{ x: 1040 }}
          pagination={{ current: page, pageSize, showSizeChanger: false, onChange: next => showPage(next, query) }}
          size="middle"
        />)}
      </section>
      <details className="inline-disclosure report-archive">
        <summary>历史交付与专项复核</summary>
      <p><a href="/api/iteration-delivery/20261028-v3/report/export">下载本轮交付汇总（JSON）</a>：20题固定成果对照、54份首轮答卷，以及已有误判记录、覆盖与成本信息；未知项保留未知。</p>
      <Card className="swiss-card" title="受审软件成果" style={{ marginBottom: 24 }}>
        <p>5道题、35份既有软件成果：完整完成12份，未完整完成23份。保留原分数与受审判定，不计入模型排名。</p>
        <a href="/api/reviewed-program-completions/review-bound-program-completion-v1-runtime-20261028-agent/report/export">
          下载受审软件成果报告（JSON）
        </a>
      </Card>
      </details>
    </div>
  );
}
