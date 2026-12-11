import PageIntro from '../components/PageIntro';
import { useEffect, useState } from 'react';
import { Table, Tag, Select, Space, Button, Modal, Input, message, Popconfirm } from 'antd';
import { PlusOutlined, EditOutlined, DeleteOutlined, CloudDownloadOutlined } from '@ant-design/icons';
import ReferenceSuccessorPreview from '../components/ReferenceSuccessorPreview';

interface ScenarioItem {
  id: string;
  dimension: string;
  category: string;
  difficulty: string;
  language: string;
  status: string;
  grader: string;
  scenarioVersion: string;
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
  const [scenarios, setScenarios] = useState<ScenarioItem[]>([]);
  const [dimensions, setDimensions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [dimensionFilter, setDimensionFilter] = useState<string>('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorValue, setEditorValue] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [packOpen, setPackOpen] = useState(false);
  const [packUrl, setPackUrl] = useState('http://127.0.0.1:4545/packs/zxbench-pro-cr.tar.gz');
  const [importing, setImporting] = useState(false);
  const [referenceOpen, setReferenceOpen] = useState(false);

  const loadScenarios = () => {
    setLoading(true);
    const url = dimensionFilter ? `/api/scenarios?dimension=${dimensionFilter}` : '/api/scenarios';
    fetch(url)
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setScenarios(res.data);
          // A filtered response is not the dimension catalogue.
          if (!dimensionFilter) setDimensions([...new Set<string>(res.data.map((s: ScenarioItem) => s.dimension))]);
        }
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  };

  useEffect(() => { loadScenarios(); }, [dimensionFilter]);

  const openNew = () => {
    setEditingId(null);
    setEditorValue(JSON.stringify(NEW_SCENARIO_TEMPLATE, null, 2));
    setEditorOpen(true);
  };

  const openEdit = (record: ScenarioItem) => {
    setEditingId(record.id);
    // 剔除 DB 元数据字段，只保留题目定义
    const { createdAt, updatedAt, ...rest } = record;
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
      <PageIntro title="题目管理" description="按维度查看题目、评分器和版本。"
        actions={<><Button icon={<CloudDownloadOutlined />} onClick={() => setPackOpen(true)}>导入测试包</Button><Button type="primary" icon={<PlusOutlined />} onClick={openNew}>新增题目</Button></>} />
      <section className="section-surface">
      <div className="data-toolbar">
        <Select
          placeholder="按维度筛选"
          allowClear
          value={dimensionFilter || undefined}
          style={{ width: 200 }}
          onChange={(v) => setDimensionFilter(v || '')}
        >
          {dimensions.map((d) => <Select.Option key={d} value={d}>{d}</Select.Option>)}
        </Select>
        <Button onClick={() => setReferenceOpen(true)}>参考修订预览</Button>
        <span className="data-caption">{loading ? '正在读取' : `${scenarios.length} 道题目`}</span>
      </div>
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
        dataSource={scenarios}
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
          { title: '评分器', dataIndex: 'grader', key: 'grader', width: 260 },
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
