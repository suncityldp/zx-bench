import { useEffect, useState } from 'react';
import { Alert, Table, Tag } from 'antd';
import { AppstoreOutlined, CheckCircleOutlined, ExperimentOutlined, FileTextOutlined } from '@ant-design/icons';
import EvalFlowDiagram from '../components/EvalFlowDiagram';
import { useLanguage, dimLabel } from '../i18n';

interface Stats {
  totalRuns: number;
  completedRuns: number;
  totalResults: number;
  questionCount: number;
  runnableQuestionCount: number;
  dimensions: Array<{ name: string; count: number; bank: 'general' | 'office' }>;
}

export default function Dashboard() {
  const { lang } = useLanguage();
  const zh = lang === 'zh';
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState(false);
  const number = new Intl.NumberFormat(zh ? 'zh-CN' : 'en');

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/stats', { signal: controller.signal })
      .then(async response => {
        const payload = await response.json();
        if (!response.ok || !payload.success) throw Error('Evaluation overview unavailable');
        if (!controller.signal.aborted) setStats(payload.data);
      })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, []);

  const kpiCards = [
    { label: zh ? '主库题目' : 'Main question bank', value: stats?.questionCount, icon: <FileTextOutlined />, accent: true },
    { label: zh ? '评测维度' : 'Dimensions', value: stats?.dimensions.length, icon: <AppstoreOutlined /> },
    { label: zh ? '历史评测' : 'Evaluation runs', value: stats?.totalRuns, icon: <ExperimentOutlined /> },
    { label: zh ? '已完成评测' : 'Completed runs', value: stats?.completedRuns, icon: <CheckCircleOutlined /> },
  ];

  return (
    <div>
      <h2 className="swiss-page-title">{zh ? '评测总览' : 'Evaluation Overview'}</h2>
      {error && <Alert type="error" showIcon message={zh ? '评测总览加载失败' : 'Could not load evaluation overview'} />}
      <div className="swiss-kpi-grid">
        {kpiCards.map(kpi => (
          <div key={kpi.label} className={`swiss-kpi-card ${kpi.accent ? 'accent' : ''}`}>
            <div className="kpi-label">{kpi.label}</div>
            <div className={`kpi-value ${kpi.accent ? 'accent' : ''}`}>{kpi.value == null ? '—' : number.format(kpi.value)}</div>
            <div className="kpi-icon">{kpi.icon}</div>
          </div>
        ))}
      </div>
      {stats && <p style={{ color: 'var(--text-secondary)' }}>
        {zh
          ? `当前可运行 ${number.format(stats.runnableQuestionCount)} 道主库题 · 历史结果记录 ${number.format(stats.totalResults)} 条`
          : `${number.format(stats.runnableQuestionCount)} main-bank questions available · ${number.format(stats.totalResults)} historical result records`}
      </p>}

      <div className="swiss-card" style={{ marginBottom: 24 }}>
        <div className="swiss-card-title">{zh ? '维度分布' : 'Dimension Distribution'}</div>
        <Table
          size="small"
          dataSource={stats?.dimensions ?? []}
          rowKey="name"
          pagination={false}
          loading={!stats && !error}
          columns={[
            { title: zh ? '维度' : 'Dimension', dataIndex: 'name', render: (name: string) => <Tag color="blue">{dimLabel(name, lang)}</Tag> },
            { title: zh ? '题目数' : 'Questions', dataIndex: 'count', align: 'right', render: (count: number) => number.format(count) },
            { title: zh ? '题库' : 'Question bank', dataIndex: 'bank', render: (bank: 'general' | 'office') =>
              bank === 'office' ? (zh ? '办公专项' : 'Office suite') : (zh ? '通用主库' : 'Main bank') },
          ]}
        />
      </div>

      <div className="swiss-card">
        <div className="swiss-card-title">{zh ? '大模型评测流程图' : 'LLM Evaluation Flow'}</div>
        <EvalFlowDiagram />
      </div>
    </div>
  );
}
