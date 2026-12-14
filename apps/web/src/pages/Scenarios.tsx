import PageIntro from '../components/PageIntro';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Table, Tag, Select, Space, Button, Modal, Input, message, Popconfirm } from 'antd';
import { PlusOutlined, EditOutlined, DeleteOutlined, CloudDownloadOutlined } from '@ant-design/icons';
import ReferenceSuccessorPreview from '../components/ReferenceSuccessorPreview';
import { dimLabel, useLanguage } from '../i18n';
import { liveDisplayDimension } from '../utils/liveDimensions';

interface BankStats {
  questionCount: number;
  dimensions: Array<{ name: string; count: number; bank: string }>;
}

interface ScenarioPsychometrics {
  mean: number;
  gap: number;
  discriminationTier: string;
  discriminationLabel?: string;
  nearBoundary: boolean;
  stabilityFlags: string[];
  renovationPriority?: string;
}

interface ScenarioItem {
  id: string;
  dimension: string;
  category: string;
  difficulty: string;
  language: string;
  status: string;
  grader: string;
  scenarioVersion: string;
  psychometrics?: ScenarioPsychometrics | null;
  [key: string]: unknown;
}

const difficultyColors: Record<string, string> = {
  easy: 'green',
  medium: 'blue',
  hard: 'orange',
  adversarial: 'red',
};

const statusColors: Record<string, string> = {
  valid: 'green',
  invalid: 'red',
  ambiguous: 'orange',
  needs_context: 'blue',
  retired: 'default',
};

/** 新增题目的默认模板 */
const NEW_SCENARIO_TEMPLATE = {
  id: 'program-new-001',
  dimension: 'program',
  category: 'cp_v1_basic',
  difficulty: 'medium',
  language: 'javascript',
  status: 'valid',
  tier: 'public_dev',
  promptTemplate: '请实现以下函数：\n\n{{source_code}}',
  sourceCode: 'function add(a, b) {\n  // TODO: implement\n}',
  functionName: 'add',
  expectedVerdict: null,
  grader: 'code_repair',
  scoring: {
    type: 'code_repair',
    weights: { pass_rate: 1.0 },
    partialCredit: true,
  },
  hiddenTests: [
    { id: 'ht1', type: 'public', testCode: 'console.assert(add(2,3)===5)', expectedExitCode: 0 },
  ],
};

/** Pack 短名选项 */
  const PACK_OPTIONS = [
  { short: 'all', label: '全量包 (9维度)' },
  { short: 'de', label: 'DE 数据抽取' },
  { short: 'if', label: 'IF 指令遵循' },
  { short: 'rm', label: 'RM 推理数学' },
  { short: 'so', label: 'SO 结构化输出' },
  { short: 'tc', label: 'TC 工具CLI' },
  { short: 'sa', label: 'SA 安全权限' },
  { short: 'aw', label: 'AW 智能体工作流' },
  { short: 'cli', label: 'CLI 深度命令行' },
  { short: 'pr', label: 'PR 编程能力' },
];

export default function Scenarios() {
  const { lang, t } = useLanguage();
  const zh = lang === 'zh';
  const [params, setParams] = useSearchParams();
  const dimensionFilter = params.get('dimension') || '';
  const [scenarios, setScenarios] = useState<ScenarioItem[]>([]);
  const [bankStats, setBankStats] = useState<BankStats>();
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorValue, setEditorValue] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [packOpen, setPackOpen] = useState(false);
  const [packUrl, setPackUrl] = useState('http://127.0.0.1:4545/packs/zxbench-pro-cr.tar.gz');
  const [importing, setImporting] = useState(false);
  const [referenceOpen, setReferenceOpen] = useState(false);
  const [discriminationFilter, setDiscriminationFilter] = useState<string>('');
  const [stabilityFilter, setStabilityFilter] = useState<string>('');

  const dimensions = useMemo(() => {
    const names = new Set<string>();
    for (const { dimension } of scenarios) {
      names.add(liveDisplayDimension(dimension));
      names.add(dimension);
    }
    return [...names];
  }, [scenarios]);
  const visibleScenarios = useMemo(() => scenarios.filter((item) => {
    if (dimensionFilter && item.dimension !== dimensionFilter && liveDisplayDimension(item.dimension) !== dimensionFilter) {
      return false;
    }
    if (discriminationFilter && item.psychometrics?.discriminationTier !== discriminationFilter) {
      return false;
    }
    if (stabilityFilter === 'unstable' && !(item.psychometrics?.nearBoundary || (item.psychometrics?.stabilityFlags?.length ?? 0) > 0)) {
      return false;
    }
    if (stabilityFilter === 'stable' && (!item.psychometrics || item.psychometrics.nearBoundary || (item.psychometrics.stabilityFlags?.length ?? 0) > 0)) {
      return false;
    }
    return true;
  }), [scenarios, dimensionFilter, discriminationFilter, stabilityFilter]);
  const mainCount = dimensionFilter
    ? bankStats?.dimensions.find(row => row.bank === 'general' && row.name === dimensionFilter)?.count
    : bankStats?.questionCount;

  const changeDimension = (value?: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set('dimension', value);
    else next.delete('dimension');
    setParams(next);
  };

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/stats', { signal: controller.signal })
      .then(response => response.json())
      .then(result => { if (result.success) setBankStats(result.data); })
      .catch(error => { if (error.name !== 'AbortError') console.error(error); });
    return () => controller.abort();
  }, []);

  const loadScenarios = () => setRevision(value => value + 1);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setLoadFailed(false);
    fetch('/api/scenarios?view=list', { signal })
      .then((r) => r.json())
      .then((res) => {
        if (!res.success) throw new Error(res.error);
        if (!signal.aborted) setScenarios(res.data);
      })
      .catch(() => { if (!signal.aborted) setLoadFailed(true); })
      .finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [revision]);

  const openNew = () => {
    setEditingId(null);
    setEditorValue(JSON.stringify(NEW_SCENARIO_TEMPLATE, null, 2));
    setEditorOpen(true);
  };

  const openEdit = async ({ id }: ScenarioItem) => {
    let record: ScenarioItem;
    try {
      const res = await fetch('/api/scenarios?id=' + encodeURIComponent(id));
      const body = await res.json();
      if (!res.ok || !body.success || body.data?.[0]?.id !== id) throw new Error();
      record = body.data[0];
    } catch {
      message.error(zh ? '无法读取完整题目，请刷新后重试' : 'Unable to load the full scenario. Refresh and retry.');
      return;
    }
    setEditingId(record.id);
    // 剔除 DB 与叠加层元数据字段，只保留题目定义
    const { createdAt, updatedAt, psychometrics, benchmarkSource, ...rest } = record as ScenarioItem & { benchmarkSource?: unknown };
    void psychometrics;
    void benchmarkSource;
    setEditorValue(JSON.stringify(rest, null, 2));
    setEditorOpen(true);
  };

  const handleSave = async () => {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(editorValue);
    } catch {
      message.error('JSON 格式错误，请检查语法');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/scenarios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed),
      });
      const body = await res.json();
      if (body.success) {
        message.success(editingId ? `题目 ${editingId} 已更新` : `题目 ${parsed.id} 已创建`);
        setEditorOpen(false);
        loadScenarios();
      } else {
        message.error(body.error || '保存失败');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    await fetch(`/api/scenarios/${id}`, { method: 'DELETE' });
    message.success(`题目 ${id} 已删除`);
    loadScenarios();
  };

  const handleImportPack = async () => {
    setImporting(true);
    try {
      const res = await fetch('/api/migrate/pack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: packUrl }),
      });
      const body = await res.json();
      if (body.success) {
        const d = body.data;
        message.success(`导入完成：${d.packId} · ${d.imported}/${d.total} 题（维度: ${d.dimensionFilter}）`);
        setPackOpen(false);
        loadScenarios();
      } else {
        message.error(body.error || '导入失败');
      }
    } catch (err) {
      message.error(`导入失败: ${String(err)}`);
    } finally {
      setImporting(false);
    }
  };

  return (
    <div style={{ minWidth: 0 }}>
      <PageIntro title={t('menu.scenarios')} description={zh ? '按维度查看本地题目、评分器和版本。' : 'Browse local questions, graders and versions by dimension.'}
        actions={<><Button icon={<CloudDownloadOutlined />} onClick={() => setPackOpen(true)}>{zh ? '导入测试包' : 'Import pack'}</Button><Button type="primary" icon={<PlusOutlined />} onClick={openNew}>{zh ? '新增题目' : 'New question'}</Button></>} />
      <section className="section-surface">
      <div className="data-toolbar">
        <Select
          aria-label={zh ? '按维度筛选' : 'Filter by dimension'}
          placeholder={zh ? '全部维度' : 'All dimensions'}
          loading={loading}
          value={dimensionFilter || undefined}
          style={{ width: 230 }}
          onChange={changeDimension}
        >
          {dimensions.map((d) => <Select.Option key={d} value={d}>{dimLabel(d, lang)}</Select.Option>)}
        </Select>
        <Select
          allowClear
          aria-label={zh ? '按区分度筛选' : 'Filter by discrimination'}
          placeholder={zh ? '全部区分度' : 'All discrimination'}
          value={discriminationFilter || undefined}
          style={{ width: 170 }}
          onChange={(v) => setDiscriminationFilter(v || '')}
        >
          <Select.Option value="high">{zh ? '高区分 (≥40)' : 'High gap'}</Select.Option>
          <Select.Option value="medium">{zh ? '中区分 (15-39)' : 'Medium gap'}</Select.Option>
          <Select.Option value="low">{zh ? '低区分 (<15)' : 'Low gap'}</Select.Option>
          <Select.Option value="saturated">{zh ? '双满分饱和' : 'Saturated'}</Select.Option>
        </Select>
        <Select
          allowClear
          aria-label={zh ? '按稳定性筛选' : 'Filter by stability'}
          placeholder={zh ? '全部稳定性' : 'All stability'}
          value={stabilityFilter || undefined}
          style={{ width: 150 }}
          onChange={(v) => setStabilityFilter(v || '')}
        >
          <Select.Option value="stable">{zh ? '稳定题' : 'Stable'}</Select.Option>
          <Select.Option value="unstable">{zh ? '临界/带标记' : 'Boundary / flagged'}</Select.Option>
        </Select>
        {(dimensionFilter || discriminationFilter || stabilityFilter) && (
          <Button type="link" onClick={() => { changeDimension(); setDiscriminationFilter(''); setStabilityFilter(''); }}>
            {zh ? '清除筛选' : 'Clear filter'}
          </Button>
        )}
        <span className="data-caption" role="status">
          {loading ? (zh ? '正在读取' : 'Loading') : !loadFailed && <>
            {zh ? `本地登记 ${visibleScenarios.length} 题` : `${visibleScenarios.length} local questions`}
            {mainCount != null && (zh ? ` · 发布主库 ${mainCount} 题` : ` · ${mainCount} in the published bank`)}
          </>}
        </span>
        <Button style={{ marginInlineStart: 'auto' }} onClick={() => setReferenceOpen(true)}>{zh ? '参考修订预览' : 'Preview revisions'}</Button>
      </div>
      {loadFailed && <Alert type="error" showIcon message={zh ? '读取本地题库失败' : 'Could not load local questions'}
        action={<Button size="small" onClick={loadScenarios}>{zh ? '重试' : 'Retry'}</Button>} />}
      <details className="inline-disclosure question-evidence"><summary>下载冻结题库与历史证据</summary><Space wrap>
        <Button icon={<CloudDownloadOutlined />}
          href="/api/development-pilot-datasets/next-current-selected120-evidence-current/export?format=zip"
          title="11月11日选定120题的版本与360格保存结果索引，保留未知、未测和组件层级；不是完整可执行题库或答卷包。">
          下载本版120题版本与成绩索引
        </Button>
        <Button icon={<CloudDownloadOutlined />}
          href="/api/development-pilot-datasets/development-original20-catalog-9profiles-20261028-v3/export?format=zip"
          title="历史20题目录、9配置、54份选定原题首答及4份修订题答卷；126展示格未纳入选定观测。各历史协议分别保留。">
          下载历史先导证据包
        </Button>
        <Button icon={<CloudDownloadOutlined />}
          href="/api/development-pilot-datasets/next-full-catalog-saved-evidence-20261029-v2/export?format=zip"
          title="10月29日历史快照：920执行实例、原803源题19配置历史记录；当时120题中105题已配对实测、15题未测。">
          下载10月29日全量目录与历史证据
        </Button>
        <Button icon={<CloudDownloadOutlined />}
          href="/api/development-pilot-datasets/next-adopted126-two-conditions-20261029-v1/export?format=zip"
          title="10月29日历史采用126题、两个既有配置：当时111题已配对实测、15题未测；原答案、旧版本与协议保留。">
          下载10月29日126题与答卷
        </Button>
      </Space></details>

      {referenceOpen && <ReferenceSuccessorPreview onClose={() => setReferenceOpen(false)} />}
      <Table
        key={dimensionFilter}
        dataSource={visibleScenarios}
        rowKey="id"
        loading={loading}
        scroll={{ x: 1500 }}
        tableLayout="fixed"
        pagination={{ pageSize: 20 }}
        columns={[
          { title: 'ID', dataIndex: 'id', key: 'id', width: 200 },
          { title: '维度', dataIndex: 'dimension', key: 'dimension', width: 220, render: (v: string) => <Tag color="blue">{v}</Tag> },
          { title: '类别', dataIndex: 'category', key: 'category', width: 240 },
          {
            title: '难度', dataIndex: 'difficulty', key: 'difficulty',
            width: 120,
            render: (v: string) => <Tag color={difficultyColors[v] || 'default'}>{v}</Tag>,
          },
          { title: '语言', dataIndex: 'language', key: 'language', width: 100 },
          {
            title: '状态', dataIndex: 'status', key: 'status',
            width: 120,
            render: (v: string) => <Tag color={statusColors[v] || 'default'}>{v}</Tag>,
          },
          { title: '评分器', dataIndex: 'grader', key: 'grader', width: 220 },
          {
            title: zh ? '难度均值' : 'Mean',
            key: 'psychMean',
            width: 100,
            sorter: (a: ScenarioItem, b: ScenarioItem) => (a.psychometrics?.mean ?? -1) - (b.psychometrics?.mean ?? -1),
            render: (_: unknown, r: ScenarioItem) => r.psychometrics ? r.psychometrics.mean.toFixed(1) : '—',
          },
          {
            title: zh ? '区分度分差' : 'Discrim Gap',
            key: 'psychGap',
            width: 165,
            sorter: (a: ScenarioItem, b: ScenarioItem) => (a.psychometrics?.gap ?? -1) - (b.psychometrics?.gap ?? -1),
            render: (_: unknown, r: ScenarioItem) => {
              const p = r.psychometrics;
              if (!p) return '—';
              const color = p.discriminationTier === 'high' ? 'green' : p.discriminationTier === 'medium' ? 'blue' : p.discriminationTier === 'saturated' ? 'red' : 'default';
              return <Space size={4}><span>{p.gap.toFixed(1)}</span><Tag color={color}>{p.discriminationTier}</Tag></Space>;
            },
          },
          {
            title: zh ? '稳定性标记' : 'Stability',
            key: 'psychStability',
            width: 180,
            render: (_: unknown, r: ScenarioItem) => {
              const p = r.psychometrics;
              if (!p) return '—';
              return p.stabilityFlags.length > 0
                ? <Space size={4} wrap>{p.stabilityFlags.map((f) => <Tag key={f} color="orange">{f}</Tag>)}</Space>
                : p.nearBoundary
                  ? <Tag color="gold">{zh ? '临界档' : 'Boundary'}</Tag>
                  : <Tag color="green">{zh ? '稳定' : 'Stable'}</Tag>;
            },
          },
          { title: '版本', dataIndex: 'scenarioVersion', key: 'scenarioVersion', width: 120 },
          {
            title: '操作', key: 'actions', width: 120,
            render: (_: unknown, record: ScenarioItem) => (
              <Space size="small">
                <Button size="small" aria-label={`编辑题目 ${record.id}`} icon={<EditOutlined />} onClick={() => openEdit(record)} />
                <Popconfirm title={`删除题目 ${record.id}？`} onConfirm={() => handleDelete(record.id)}>
                  <Button size="small" danger aria-label={`删除题目 ${record.id}`} icon={<DeleteOutlined />} />
                </Popconfirm>
              </Space>
            ),
          },
        ]}
      />

      </section>
      <Modal
        title={editingId ? `编辑题目：${editingId}` : '新增题目（JSON）'}
        open={editorOpen}
        onOk={handleSave}
        onCancel={() => setEditorOpen(false)}
        confirmLoading={saving}
        okText="保存"
        cancelText="取消"
        width={760}
      >
        <Input.TextArea
          value={editorValue}
          onChange={(e) => setEditorValue(e.target.value)}
          rows={22}
          style={{ fontFamily: 'monospace', fontSize: 12 }}
        />
      </Modal>

      <Modal
        title="导入测试包（Pack）"
        open={packOpen}
        onOk={handleImportPack}
        onCancel={() => setPackOpen(false)}
        confirmLoading={importing}
        okText="下载并导入"
        cancelText="取消"
        width={640}
      >
        <p style={{ color: 'var(--text-helper)', marginBottom: 8 }}>
          从本地 pack 服务下载 tar.gz 测试包，自动提取题目、隐藏测试并入库。同 ID 题目会被更新（upsert）。
        </p>
        <Space wrap style={{ marginBottom: 12 }}>
          {PACK_OPTIONS.map((p) => (
            <Tag
              key={p.short}
              color={packUrl.includes(`-${p.short}.tar.gz`) ? 'blue' : 'default'}
              style={{ cursor: 'pointer' }}
              onClick={() => setPackUrl(`http://127.0.0.1:4545/packs/zxbench-pro-${p.short}.tar.gz`)}
            >
              {p.label}
            </Tag>
          ))}
        </Space>
        <Input
          value={packUrl}
          onChange={(e) => setPackUrl(e.target.value)}
          placeholder="http://127.0.0.1:4545/packs/zxbench-pro-cr.tar.gz"
        />
      </Modal>
    </div>
  );
}
