import { useLeaderboard } from '../utils/useLeaderboard';
import PageIntro from '../components/PageIntro';
import { Link, useNavigate } from 'react-router-dom';
import { Table, Tag, Card, Alert, Skeleton, Button, Empty, Tooltip } from 'antd';
import { DollarOutlined, InfoCircleOutlined } from '@ant-design/icons';
import ReactECharts from 'echarts-for-react';
import { useTheme } from '../theme';
import { useLanguage, dimLabel } from '../i18n';

interface ValueEntry {
  modelId: string;
  modelName: string;
  provider: string;
  reasoningModel?: boolean;
  averageScore: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  latestRunId: string;
}

function fmtTokens(n: number): string {
  if (!n || n <= 0) return '-';
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return String(n);
}

/** 性价比指数 = 综合分 ÷ (输出token/100万)，即每消耗 100 万输出 token 能拿多少综合分 */
function valueIndex(d: ValueEntry): number {
  return d.totalOutputTokens > 0 ? (d.averageScore * 1e6) / d.totalOutputTokens : 0;
}

/** token 数据是否可信：输入 token 过少（<2 万）说明本地框架没回报 prompt token，输出大概率也被少报 */
function tokenReliable(d: ValueEntry): boolean {
  return (d.totalInputTokens ?? 0) >= 20000;
}

function shortName(name: string): string {
  const parts = name.split('/');
  const last = parts[parts.length - 1];
  return last.length > 18 ? last.slice(0, 17) + '…' : last;
}

function scoreColor(v: number): string {
  if (v >= 80) return 'var(--success-ink)';
  if (v >= 60) return 'var(--accent)';
  return 'var(--warning-ink)';
}

export default function ModelValue() {
  const navigate = useNavigate();
  const { mode } = useTheme();
  const { lang } = useLanguage();
  const { data, loading, error, retry } = useLeaderboard<ValueEntry>('latest');

  const isDark = mode === 'dark';
  const axisLabelColor = isDark ? '#eff0fc' : '#181c30';
  const axisSubColor = isDark ? '#c0c6df' : '#4e566e';
  const gridColor = isDark ? 'rgba(210,205,198,0.16)' : 'rgba(20,20,20,0.12)';

  // A logarithmic axis cannot represent zero. Keep missing observations in the table.
  const points = data.filter(row => row.totalOutputTokens > 0);
  const minScoreX = Math.max(0, Math.floor(Math.min(100, ...points.map(row => row.averageScore))) - 5);

  const scatterOption = {
    animation: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    animationDuration: 440,
    tooltip: {
      trigger: 'item' as const,
      backgroundColor: isDark ? '#1a1e2d' : '#ffffff',
      borderColor: gridColor,
      textStyle: { color: axisLabelColor },
      formatter: (p: { dataIndex: number }) => {
        const d = points[p.dataIndex];
        if (!d) return '';
        return (
          '<b>' + d.modelName + '</b><br/>' + (lang === 'en' ? 'Score: ' : '综合分: ') + d.averageScore.toFixed(2) +
          '<br/>' + (lang === 'en' ? 'Output tokens: ' : '输出 token: ') + fmtTokens(d.totalOutputTokens) +
          '<br/>' + (lang === 'en' ? 'Total tokens: ' : '总 token: ') + fmtTokens(d.totalTokens) +
          (tokenReliable(d)
            ? '<br/>' + (lang === 'en' ? 'Value: <b>' : '性价比: <b>') + valueIndex(d).toFixed(1) + (lang === 'en' ? '</b> per 1M output tokens' : '</b> 分/百万输出token')
            : '<br/><span style="color:#faad14">⚠ ' + (lang === 'en' ? 'token data unverified; value unreliable' : 'token 数据待核实，性价比不可信') + '</span>')
        );
      },
    },
    grid: { left: 12, right: 26, top: 44, bottom: 40, containLabel: true },
    xAxis: {
      type: 'value' as const,
      name: lang === 'en' ? 'Composite Score' : '综合分',
      nameLocation: 'middle' as const,
      nameGap: 28,
      min: minScoreX,
      nameTextStyle: { color: axisSubColor, fontSize: 13 },
      axisLabel: { color: axisLabelColor, fontWeight: 600 },
      splitLine: { lineStyle: { color: gridColor } },
    },
    yAxis: {
      type: 'log' as const,
      name: lang === 'en' ? 'Output tokens (log)' : '输出 token（对数）',
      nameLocation: 'end' as const,
      nameGap: 18,
      nameTextStyle: { color: axisSubColor, fontSize: 12, align: 'left' as const },
      axisLabel: { color: axisSubColor, formatter: (v: number) => fmtTokens(v) },
      splitLine: { lineStyle: { color: gridColor } },
    },
    series: [{
      type: 'scatter' as const,
      data: points.map((d) => ({
        value: [d.averageScore, d.totalOutputTokens],
        name: d.modelName,
        itemStyle: { color: tokenReliable(d) ? (d.reasoningModel ? (isDark ? '#e2bd87' : '#8b5b2c') : (isDark ? '#b3acff' : '#5549d9')) : (isDark ? '#9fa8c5' : '#868ba1'), borderColor: isDark ? '#1a1e2d' : '#ffffff', borderWidth: 1 },
      })),
      symbolSize: 13,
      labelLayout: { hideOverlap: true },
      emphasis: { focus: 'self' as const, scale: 1.4 },
      label: {
        show: true,
        position: 'top' as const,
        fontSize: 11,
        color: axisLabelColor,
        formatter: (p: { name: string }) => shortName(String(p.name)),
      },
    }],
  };

  const sorted = [...data].sort((a, b) => (tokenReliable(b) ? valueIndex(b) : -1) - (tokenReliable(a) ? valueIndex(a) : -1));

  const columns = [
    {
      title: lang === 'en' ? 'Model' : '模型', dataIndex: 'modelName', key: 'name', width: 260,
      render: (v: string, r: ValueEntry) => (
        <div>
          <span style={{ fontWeight: 600 }}>{v}</span>
          {r.reasoningModel && <Tag color="purple" style={{ marginLeft: 6, marginRight: 0 }}>{lang === 'en' ? 'Reasoning' : '推理'}</Tag>}
          {!tokenReliable(r) && <Tooltip title={lang === 'en' ? 'Token data may be under-reported by the local framework; value unreliable' : 'token 数据可能被本地框架少报，性价比暂不可信'}><Tag color="orange" style={{ marginLeft: 6, marginRight: 0 }}>{lang === 'en' ? '⚠ token unverified' : '⚠ token 待核实'}</Tag></Tooltip>}
          <div style={{ fontSize: 11, color: 'var(--text-helper)' }}>{r.provider}</div>
        </div>
      ),
    },
    {
      title: lang === 'en' ? 'Composite Score' : '综合分', dataIndex: 'averageScore', key: 'score', width: 100,
      sorter: (a: ValueEntry, b: ValueEntry) => a.averageScore - b.averageScore,
      render: (v: number) => <span style={{ fontSize: 17, fontWeight: 700, color: scoreColor(v) }}>{v.toFixed(2)}</span>,
    },
    {
      title: lang === 'en' ? 'Output tokens' : '输出 token', dataIndex: 'totalOutputTokens', key: 'out', width: 120,
      sorter: (a: ValueEntry, b: ValueEntry) => a.totalOutputTokens - b.totalOutputTokens,
      render: (v: number) => <span style={{ color: 'var(--text-primary)' }}>{fmtTokens(v)}</span>,
    },
    {
      title: lang === 'en' ? 'Total tokens' : '总 token', dataIndex: 'totalTokens', key: 'total', width: 120,
      sorter: (a: ValueEntry, b: ValueEntry) => a.totalTokens - b.totalTokens,
      render: (v: number) => <span style={{ color: 'var(--text-primary)' }}>{fmtTokens(v)}</span>,
    },
    {
      title: (
        <Tooltip title={lang === 'en' ? 'Value = Score ÷ (output tokens / 1M). Higher means more score per 1M output tokens' : '性价比 = 综合分 ÷ (输出token/100万)。越高表示每消耗 100 万输出 token 拿到的分越多'}>
          <span>{lang === 'en' ? 'Value' : '性价比'} <InfoCircleOutlined style={{ fontSize: 12, opacity: 0.6 }} /></span>
        </Tooltip>
      ),
      key: 'value', width: 130,
      sorter: (a: ValueEntry, b: ValueEntry) => (tokenReliable(a) ? valueIndex(a) : -1) - (tokenReliable(b) ? valueIndex(b) : -1),
      defaultSortOrder: 'descend' as const,
      render: (_: unknown, r: ValueEntry) => tokenReliable(r)
        ? <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--accent)' }}>{valueIndex(r).toFixed(1)}</span>
        : <Tag color="orange" style={{ margin: 0 }}>{lang === 'en' ? '⚠ unverified' : '⚠ 待核实'}</Tag>,
    },
    {
      title: lang === 'en' ? 'Action' : '操作', key: 'action', width: 100,
      render: (_: unknown, r: ValueEntry) => <Link to={'/report/' + encodeURIComponent(r.latestRunId)}>{lang === 'en' ? 'View report' : '查看报告'}</Link>,
    },
  ];

  return (
    <div style={{ maxWidth: 1280, margin: '0 auto' }}>
      <PageIntro title={lang === 'en' ? 'Model cost-effectiveness' : '模型性价比'}
        description={lang === 'en' ? 'Compare composite scores against total output tokens per evaluation.' : '对照综合分与单次评测的总输出 token，点击散点查看实际报告。'} />
      <Card className="swiss-card" style={{ marginBottom: 16 }}>
        <div className="swiss-card-title">{lang === 'en' ? 'Score vs. output tokens' : '综合分与输出 Token'}</div>
        {loading ? <div role="status">
          <p className="data-caption">{lang === 'en' ? 'Loading scores and token counts…' : '正在读取评测分数和 Token 统计…'}</p>
          <Skeleton active paragraph={{ rows: 5 }} />
        </div> : error ? <Alert showIcon type="error" message={lang === 'en' ? 'Scores unavailable' : '成绩读取失败'}
          action={<Button onClick={retry}>{lang === 'en' ? 'Retry' : '重试'}</Button>} /> : points.length > 0 ? (
          <ReactECharts
            option={scatterOption}
            style={{ height: 'clamp(265px, 46vw, 430px)' }}
            onEvents={{ click: (p: { dataIndex: number }) => { const d = points[p.dataIndex]; if (d) navigate('/report/' + d.latestRunId); } }}
          />
        ) : (
          <Empty description={lang === 'en' ? 'No observations with a positive output token count' : '暂无带有效输出 Token 数的评测'} style={{ padding: 40 }} />
        )}
      </Card>

      {!loading && !error && <Card className="swiss-card">
        <div className="swiss-card-title">{lang === 'en' ? 'Value Ranking (by value index, descending)' : '性价比排名（按性价比指数降序）'}</div>
        <Table
          columns={columns}
          dataSource={sorted}
          rowKey="modelId"
          pagination={{ pageSize: 12 }}
          scroll={{ x: 950 }}
          size="middle"
          loading={loading}
          locale={{ emptyText: lang === 'en' ? 'No data' : '暂无数据' }}
        />
      </Card>}
    </div>
  );
}
