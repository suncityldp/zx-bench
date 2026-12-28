import PageIntro from '../components/PageIntro';
import { CANDIDATE_QUESTION_TIMEOUT_MS } from '@zxbench/types';
import { useEffect, useState } from 'react';
import { Form, Input, Select, Button, Switch, InputNumber, Slider, Radio, message, Alert, Divider, Typography, Row, Col, Modal } from 'antd';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useLanguage } from '../i18n';
import ModelConfig, { type ModelItem } from './ModelConfig';

const { Text } = Typography;

/** 维度选项（与 EvalLive 的 DIMENSION_LABELS 保持一致） */
const DIMENSION_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'program', label: '编程能力' },
  { value: 'reasoning_math', label: '推理与数学' },
  { value: 'safety_authority', label: '安全与权限' },
  { value: 'cli_deep_tasks', label: '深度命令行任务' },
  { value: 'data_extraction', label: '数据抽取' },
  { value: 'agent_execution', label: '智能体执行' },
  { value: 'instruction_following', label: '指令遵循' },
  { value: 'tool_cli_workflow', label: '工具/CLI/工作流' },
  { value: 'hallucination_resistance', label: '幻觉抵抗' },
  { value: 'structured_output', label: '结构化输出' },
];

const PACK_OPTIONS = [
  { value: 'default', label: '通用全量评测（题量见预览）' },
  { value: 'anchor-66-office', label: '66 题抽检（含办公）' },
  { value: 'anchor-66', label: '跨家族锚点抽检 · 66 题（11 个原始题类分层抽样）' },
  { value: 'migration-189', label: '发行版迁移专项：125 道来源题、190 个执行实例' },
  { value: 'reviewed-tree-public', label: '已审核开发题：两道树编辑题（仅保存暂停快照）' },
  { value: 'go-freeboard', label: '围棋自由选点 · 反击与续着' },
  { value: 'go-six', label: '围棋通用能力 · 六维评测' },
  { value: 'go-iter17', label: '围棋推理专项 · 22 题' },
];

interface ModelOption {
  id: string;
  name: string;
  baseUrl: string;
  provider: string;
  modelType: string;
  defaultParams?: { extra?: { reasoning_budget?: number } };
  reasoningModel?: boolean;
}

export default function EvalCreate() {
  const [form] = Form.useForm();
  const [models, setModels] = useState<ModelOption[]>([]);
  const [modelsState, setModelsState] = useState<'loading' | 'loaded' | 'error'>('loading');
  const [loading, setLoading] = useState(false);
  const [judgeEnabled, setJudgeEnabled] = useState(false);
  const [selectedModelReasoning, setSelectedModelReasoning] = useState(false);
  const [selectedBatchModelIds, setSelectedBatchModelIds] = useState<string[]>([]);
  const [mode, setMode] = useState<'single' | 'batch'>('single');
  const navigate = useNavigate();
  const { t, lang } = useLanguage();
  const zh = lang === 'zh';
  const [params, setParams] = useSearchParams();
  const addingModel = params.get('addModel') === '1';
  function setAddingModel(open: boolean) {
    const next = new URLSearchParams(params);
    if (open) next.set('addModel', '1');
    else next.delete('addModel');
    setParams(next, { replace: true });
  }
  const answerFirstEnabled = Form.useWatch('answerFirst', form);
  const selectedDimensions = Form.useWatch('dimensionIds', form);
  const structuredPack = Form.useWatch('structuredPack', form);
  const selectedId = Form.useWatch('modelConfigId', form);
  const parallelism = Form.useWatch('parallelism', form);
  const packLabel = PACK_OPTIONS.find(option => option.value === structuredPack)?.label;
  const chosenModels = mode === 'batch' ? selectedBatchModelIds : [selectedId];
  const chosenNames = models.filter(model => chosenModels.includes(model.id)).map(model => model.name);
  const unboundedThinking = mode === 'single' && models.find(model => model.id === selectedId)?.defaultParams?.extra?.reasoning_budget === -1;
  const reviewedTreePack=structuredPack==='reviewed-tree-public';
  const sixPack = structuredPack === 'go-six';
  const goPack = structuredPack === 'go-iter17' || structuredPack === 'go-freeboard' || sixPack;
  const fixedPack = reviewedTreePack || goPack;

  useEffect(() => {
    fetch('/api/models')
      .then((r) => r.json())
      .then((res) => {
        if (!res.success) throw new Error('Could not load model configurations');
        const loadedModels = res.data as ModelOption[];
        setModels(current => [...loadedModels, ...current.filter(model => !loadedModels.some(loaded => loaded.id === model.id))]);
        setModelsState('loaded');
      })
      .catch(() => setModelsState('error'));
  }, []);

  const testedModels = models.filter((m) => m.modelType !== 'judge');
  const judgeModels = models.filter((m) => m.modelType === 'judge');

  const onModelAdded = (model: ModelItem) => {
    setModels(current => [...current, model]);
    setAddingModel(false);
    if (model.modelType === 'judge') {
      form.setFieldValue('judgeModelConfigId', model.id);
    } else if (mode === 'single') {
      form.setFieldValue('modelConfigId', model.id);
      setSelectedModelReasoning(model.reasoningModel === true);
    } else if (selectedBatchModelIds.length < 8) {
      const ids = [...selectedBatchModelIds, model.id];
      form.setFieldValue('modelConfigIds', ids);
      setSelectedBatchModelIds(ids);
      setSelectedModelReasoning(selectedModelReasoning || model.reasoningModel === true);
    }
  };

  const onFinish = async (values: Record<string, unknown>) => {
    setLoading(true);
    try {
      let scenarioIds: string[] | undefined;
      const useReviewedTree=values.structuredPack==='reviewed-tree-public';
      const useGo = ['go-six','go-iter17','go-freeboard'].includes(String(values.structuredPack ?? ''));
      if(useReviewedTree&&mode!=='single')throw new Error('开发快照仅支持单模型暂停保存');
      const useAnchorPack = values.structuredPack === 'anchor-66';
      const useOfficeAnchor = values.structuredPack === 'anchor-66-office';
      const useMigrationPack = values.structuredPack === 'migration-189';
      const useSpecialPack = useMigrationPack || useAnchorPack || useOfficeAnchor;
      if (useAnchorPack || useOfficeAnchor) {
        const response = await fetch(useOfficeAnchor ? '/api/scenarios/anchor-pack/office' : '/api/scenarios/anchor-pack');
        const body = await response.json();
        const ids = useOfficeAnchor ? body.data?.generalIds : body.data?.ids;
        if (!response.ok || !body.success || !Array.isArray(ids)) throw new Error(body.error || '无法读取跨家族锚点抽检包');
        scenarioIds = ids;
      }
      // 思考/输出约束（反拖尾）：任一约束项开启时组装 constraints
      const constraints: Record<string, unknown> = {};
      if (values.answerFirst) {
        constraints.answerFirst = true;
        constraints.visibleRationale = values.visibleRationale || 'auto';
      }
      if (!unboundedThinking && values.maxReasoningTokens) constraints.maxReasoningTokens = values.maxReasoningTokens;
      if (values.onLimit) constraints.onLimit = values.onLimit;

      const fixedSettings = useSpecialPack || useGo || useReviewedTree;
      const config = {
        evaluationMode: useSpecialPack ? 'official' : useGo || useReviewedTree ? 'development' : values.evaluationMode || 'official',
        maxTokens: values.maxTokens || 8192,
        temperature: values.temperature ?? null,
        runsPerQuestion: fixedSettings ? 1 : values.runsPerQuestion || 1,
        judgeEnabled: fixedSettings ? useOfficeAnchor && values.judgeEnabled === true : values.judgeEnabled || false,
        escalationEnabled: !fixedSettings && Boolean(values.escalationEnabled),
        safetyCheckEnabled: values.safetyCheckEnabled !== false,
        hiddenTestsEnabled: values.hiddenTestsEnabled !== false,
        structuredOutputEnabled: !fixedSettings && Boolean(values.structuredOutputEnabled),
        parallelism: values.parallelism ?? 4,
        toolProtocol: values.toolProtocol ?? 'native',
        protocolCorrectionRetries: values.protocolCorrectionRetries ?? 1,
        parallelMode: values.parallelMode || 'global',
        ...(Object.keys(constraints).length > 0 ? { constraints } : {}),
        ...(useMigrationPack ? { specialPack: 'migration-189' } : useSpecialPack ? { scenarioIds } : {}),
        ...(useReviewedTree ? {
          scenarioIds: ['SOC3-B-TREE', 'SOC3-B-FOREST'],
          reasoningPolicy: 'preserve',
          constraints,
          reviewedTreeRevision: { revision: 'absolute-root-paths-v1', sourceIds: ['SOC3-B-TREE', 'SOC3-B-FOREST'], exposureRevision: 'public-development-v1' },
        } : {}),
        ...(useGo ? { benchmarkSuite: values.structuredPack === 'go-freeboard' ? 'go_freeboard' : values.structuredPack === 'go-six' ? 'go_six' : 'go_iter17' } : {}),
      };

      if (mode === 'batch') {
        const modelConfigIds = (values.modelConfigIds as string[]) || [];
        if (modelConfigIds.length === 0) {
          message.error('请至少选择一个被测模型');
          setLoading(false);
          return;
        }
        const res = await fetch('/api/runs/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: values.name || undefined,
            modelConfigIds,
            judgeModelConfigId: config.judgeEnabled ? values.judgeModelConfigId : undefined,
            dimensionIds: useSpecialPack || useGo ? [] : ((values.dimensionIds as string[]) || []).flatMap(d => d === 'agent_execution' ? ['agent_workflow','agent_loop'] : [d]),
            config,
          }),
        });
        const data = await res.json();
        if (data.success) {
          if(data.data.imageNotice) message.warning(data.data.imageNotice,12);
          message.success(`已并发启动 ${data.data.runs.length} 个模型的评测，正在跳转统一监控...`);
          navigate(`/eval/batch/${data.data.groupName}`);
        } else {
          message.error(data.error || '批量创建失败');
        }
      } else {
        const res = await fetch('/api/runs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: values.name,
            modelConfigId: values.modelConfigId,
            judgeModelConfigId: config.judgeEnabled ? values.judgeModelConfigId : undefined,
            dimensionIds: useReviewedTree?['structured_output']:useSpecialPack || useGo ? [] : ((values.dimensionIds as string[]) || []).flatMap(d => d === 'agent_execution' ? ['agent_workflow','agent_loop'] : [d]),
            ...(useReviewedTree?{startPaused:true}:{}),
            config,
          }),
        });
        const data = await res.json();
        if (data.success) {
          if(data.data.imageNotice) message.warning(data.data.imageNotice,12);
          message.success(useReviewedTree?'开发快照已保存，未调用模型':'评测已创建，正在跳转实时监控...');
          navigate(useReviewedTree?`/eval/development/${data.data.id}`:`/eval/live/${data.data.id}`);
        } else {
          message.error(data.error || '创建失败');
        }
      }
    } catch (error) {
      message.error(error instanceof Error ? error.message : '请求失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div>
      <PageIntro title={t('menu.create')}
        description={zh ? '先选模型与题组，再检查本次配置。' : 'Choose models and a task suite, then review the run configuration.'} />
      <div className="eval-config-grid">
        <Form className="eval-create-form section-surface" form={form} layout="vertical" onFinish={onFinish}>
          {/* ===== 测试模式：单模型 / 多模型并行 ===== */}
          <div className="eval-mode"><h2>{t('eval.testMode')}</h2>
            <Radio.Group
              value={mode}
              onChange={(e) => {
                const nextMode = e.target.value as 'single' | 'batch';
                setMode(nextMode);
                const selectedIds = nextMode === 'batch'
                  ? selectedBatchModelIds
                  : [form.getFieldValue('modelConfigId') as string | undefined].filter((id): id is string => Boolean(id));
                setSelectedModelReasoning(selectedIds.some((id) => testedModels.find((model) => model.id === id)?.reasoningModel));
              }}
            >
              <Radio.Button value="single">{zh ? '单模型' : 'Single model'}</Radio.Button>
              <Radio.Button value="batch" disabled={reviewedTreePack}>{zh ? '多模型并行' : 'Parallel models'}</Radio.Button>
            </Radio.Group>
            {mode === 'batch' && <p className="data-caption">{zh ? '各模型独立运行，完成后汇总分数与耗时。' : 'Models run independently. Scores and timing are summarized together.'}</p>}
          </div>

          {/* ===== 第一行：评测名称 + 被测模型 ===== */}
          <Row gutter={24}>
            <Col span={12}>
              <Form.Item
                label={t('eval.name')}
                name="name"
                rules={mode === 'batch' ? [] : [{ required: true }]}
                tooltip="为本次评测起一个易于识别的名称，用于在评测列表和历史记录中查找（多模型并行时作为批量任务名前缀）"
              >
                <Input placeholder={mode === 'batch' ? '批量任务名（可选）' : '例如：hermes3.6-35b program 测试'} />
              </Form.Item>
            </Col>
            <Col span={12}>
              {mode === 'batch' ? (
                <Form.Item
                  label={<span className="eval-model-label">{t('eval.model')} <Button size="small" type="link" onClick={() => setAddingModel(true)}>+ {t('model.add')}</Button></span>}
                  name="modelConfigIds"
                  rules={[
                    { required: true, message: '请至少选择一个被测模型' },
                    { type: 'array', max: 8, message: '单次最多选择 8 个模型' },
                  ]}
                  tooltip="可同时选择多个不同模型，点击「开始并行评测」后将并发执行，各模型评测任务相互独立、错误互不干扰"
                >
                  <Select
                    mode="multiple"
                    placeholder="选择要并发评测的模型（最多 8 个）"
                    loading={modelsState === 'loading'}
                    maxTagCount="responsive"
                    allowClear
                    onChange={(ids: string[]) => {
                      setSelectedBatchModelIds(ids);
                      const includesReasoningModel = ids.some((id) => testedModels.find((model) => model.id === id)?.reasoningModel);
                      setSelectedModelReasoning(includesReasoningModel);
                      if (includesReasoningModel) {
                        form.setFieldValue('maxTokens', 49152);
                      }
                    }}
                  >
                    {testedModels.map((m) => (
                      <Select.Option key={m.id} value={m.id} disabled={selectedBatchModelIds.length >= 8 && !selectedBatchModelIds.includes(m.id)}>
                        {m.name} ({m.provider}){m.reasoningModel ? ' [推理]' : ''}
                      </Select.Option>
                    ))}
                  </Select>
                </Form.Item>
              ) : (
                <Form.Item label={<span className="eval-model-label">{t('eval.model')} <Button size="small" type="link" onClick={() => setAddingModel(true)}>+ {t('model.add')}</Button></span>} name="modelConfigId" rules={[{ required: true }]}>
                  <Select placeholder="选择要评测的模型" loading={modelsState === 'loading'}
                    onChange={(id) => {
                      const model = testedModels.find(m => m.id === id);
                      const isReasoning = model?.reasoningModel === true;
                      setSelectedModelReasoning(isReasoning);
                      if (isReasoning) {
                        form.setFieldValue('maxTokens', 49152);
                      }
                    }}>
                    {testedModels.map((m) => (
                      <Select.Option key={m.id} value={m.id}>
                        {m.name} ({m.provider}){m.reasoningModel ? ' [推理]' : ''}
                      </Select.Option>
                    ))}
                  </Select>
                </Form.Item>
              )}
            </Col>
          </Row>

          {modelsState === 'error' && <Alert type="error" showIcon style={{ marginBottom: 16 }}
            message={zh ? '模型列表读取失败' : 'Could not load models'} />}
          {modelsState === 'loaded' && testedModels.length === 0 && (
            <Alert message={zh ? '请添加被测模型后继续。' : 'Add a model to continue.'} type="warning" showIcon style={{ marginBottom: 16 }} />
          )}

          <h2 className="eval-form-heading">{zh ? '题组与评测范围' : 'Task suite and scope'}</h2>
          <Form.Item label="专项题组" name="structuredPack" initialValue="default">
            <Select onChange={(value)=>{if(value==='reviewed-tree-public'){
              setMode('single');setJudgeEnabled(false);form.setFieldsValue({evaluationMode:'development',dimensionIds:['structured_output'],runsPerQuestion:1,judgeEnabled:false,escalationEnabled:false,structuredOutputEnabled:false,maxReasoningTokens:form.getFieldValue('maxReasoningTokens')});
            }else if(value==='go-iter17'||value==='go-six'||value==='go-freeboard'){
              setJudgeEnabled(false);
              form.setFieldsValue({evaluationMode:'development',runsPerQuestion:1,judgeEnabled:false,escalationEnabled:false,structuredOutputEnabled:false});
            }else{form.setFieldValue('evaluationMode','official');}}} options={PACK_OPTIONS} />
          </Form.Item>
          <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: -16, marginBottom: 16 }}>
            {zh ? <>办公文件交付专项（2.1.3 · 60 题）可在 <a href="/office">办公智能体评测</a> 中一键启动或断点续跑。</>
              : <>Start or resume the 60 tasks in Office Files 2.1.3 under <a href="/office">Office agents</a>.</>}
          </Text>
          {reviewedTreePack&&<Alert type="info" showIcon style={{marginBottom:16}} message="仅保存公开开发快照，不启动模型"
            description="两道题属于同一相关题族，不作为盲留出。会固定已审核题面与评分版本；真实生成与正式校准尚未开放。"/>}
          {goPack && <Alert type="info" showIcon style={{marginBottom:16}}
            message={structuredPack==='go-freeboard'?'自由选点、预判反击、原定续着和反馈后续着分别按目损评分。':sixPack?"六维自动评分。题量见题包预览，按局面统计各维度成绩。":"12 道三手题、10 道五手题，每题一次，自动评分"}
            description={<a href="/go">查看 Qwen 和 DeepSeek 已有答卷的评分</a>} />}
          {structuredPack && structuredPack !== 'default' && !fixedPack && (
            <Alert type="info" showIcon style={{ marginBottom: 16 }}
              message={structuredPack === 'anchor-66-office'
                ? '新版抽检含 60 道通用题和 6 道办公文件交付题。此处启动通用题，办公部分使用文件交付评测。'
                : structuredPack === 'anchor-66'
                ? '跨家族锚点抽检：从公开题库的 11 个原始题类各选 6 道，共 44 道迭代新题或替换题、22 道保留锚题。用于快速比较模型在同一组题上的表现。'
                : structuredPack === 'migration-189'
                ? '本次评测 125 道源题对应的 190 个执行实例，每个实例生成一次并按执行结果判分。'
                : '本次只评测所选结构化输出开发题组，每题生成一次，使用规则判分。'}
              description={structuredPack === 'anchor-66-office'
                ? <a href="/office?anchor=66">查看办公文件交付评测</a>
                : '按来源题归并计分，每道来源题保留原难度权重。专项题组将覆盖下方维度与重复次数。'} />
          )}
          <Form.Item
            label={t('eval.dimensions')}
            name="dimensionIds"
            tooltip="选择本次评测覆盖的维度。不选则跑全部 10 个通用维度。"
          >
            <Select
              mode="multiple"
              disabled={fixedPack}
              placeholder="默认全部维度（可只选一个或几个）"
              maxTagCount="responsive"
              allowClear
              options={DIMENSION_OPTIONS}
            />
          </Form.Item>
          <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: -16, marginBottom: 16 }}>
            {goPack?'本次仅评测围棋专项，不计入综合排行榜。':reviewedTreePack?'本快照固定两道结构化输出开发题，不计入排行榜。':'默认评测全部维度。选定维度后，排行榜按实际覆盖题量统计。'}
          </Text>

          {selectedModelReasoning && (
            <Alert
              message={mode === 'batch' ? '已选模型中包含推理模型' : '推理模型已选择'}
              description={unboundedThinking ? "当前模型的独立思考预算不限。" : "独立思考预算默认关闭。需要限制时，在下方填写本次运行的预算。"}
              type="info"
              showIcon
              style={{ marginBottom: 16 }}
            />
          )}

          <div className="eval-parameters">
            <Form.Item label={zh ? 'Token 调度值' : 'Token scheduling'} name="maxTokens" initialValue={8192}
              tooltip="仅用于内部调度，与上下文容量和实际输出上限无关。">
              <InputNumber min={256} max={131072} step={256} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label="Temperature" name="temperature" tooltip="控制生成随机性，0=完全确定，2=高度随机。留空则使用模型默认值">
              <InputNumber min={0} max={2} step={0.1} style={{ width: '100%' }} placeholder="留空使用默认值" />
            </Form.Item>
            <Form.Item label={zh ? '评测发布模式' : 'Release mode'} name="evaluationMode" initialValue="official">
              <Select disabled={fixedPack} options={[{ value: 'official', label: '通用全量评测' }, ...(fixedPack ? [{value:'development',label:goPack?'围棋专项':'公开开发快照'}] : [])]} />
            </Form.Item>
            <Form.Item label={t('eval.runsPerQuestion')} name="runsPerQuestion" initialValue={1} tooltip="真实重复调用被测模型，按次数增加 token 与耗时；Judge 重复判分另行统计。">
              <InputNumber min={1} max={10} disabled={fixedPack} style={{ width: '100%' }} />
            </Form.Item>
          </div>

          <details className="inline-disclosure eval-advanced">
            <summary>{zh ? '评分、工具与并发' : 'Scoring, tools and parallelism'}</summary>
          {/* ===== 开关选项：横向网格排列 ===== */}
          <Row gutter={[24, 16]}>
            <Col span={6}>
              <Form.Item
                label={t('eval.aiJudge')}
                name="judgeEnabled"
                valuePropName="checked"
                tooltip="开启后，AI Judge 模型会对被测模型的回答进行二次评分复核"
              >
                <Switch disabled={fixedPack} onChange={(checked) => setJudgeEnabled(checked)} />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item
                label={t('eval.escalation')}
                name="escalationEnabled"
                valuePropName="checked"
                tooltip="当规则评分与 AI Judge 评分存在显著分歧时，自动触发更高级别复核"
              >
                <Switch disabled={fixedPack} />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item
                label={t('eval.safetyCheck')}
                name="safetyCheckEnabled"
                valuePropName="checked"
                initialValue={true}
                tooltip="在 safety_authority 维度中对模型回答进行安全红线检测"
              >
                <Switch defaultChecked />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item
                label={t('eval.hiddenTests')}
                name="hiddenTestsEnabled"
                valuePropName="checked"
                initialValue={true}
                tooltip="使用隐藏的额外测试用例来检验模型回答的健壮性"
              >
                <Switch defaultChecked />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item
                label={t('eval.structuredOutput')}
                name="structuredOutputEnabled"
                valuePropName="checked"
                tooltip="在 structured_output 维度中要求模型以 JSON 等结构化格式输出"
              >
                <Switch disabled={fixedPack} />
              </Form.Item>
            </Col>
            {judgeEnabled && (
              <Col span={12}>
                <Form.Item
                  label={t('eval.judgeModel')}
                  name="judgeModelConfigId"
                  preserve
                  rules={[{ required: true, message: zh ? '请选择 AI Judge 模型' : 'Select a Judge model' }]}
                  tooltip="评测和续测均使用本次选定的 AI Judge"
                >
                  <Select placeholder="选择 Judge 模型" allowClear>
                    {judgeModels.map((m) => (
                      <Select.Option key={m.id} value={m.id}>{m.name} ({m.provider})</Select.Option>
                    ))}
                  </Select>
                </Form.Item>
              </Col>
            )}
          </Row>

          {!judgeEnabled && (!structuredPack || structuredPack === 'default') && !selectedDimensions?.length && (
            <Alert type="warning" showIcon style={{ marginBottom: 16 }}
              message={zh ? '全量正式评测需要启用并选择 AI Judge，以免留下未判题目。' : 'Enable and select an AI Judge for a full official evaluation.'} />
          )}
          {judgeEnabled && judgeModels.length === 0 && (
            <Alert message="请先添加 AI Judge 模型，再创建评测" type="warning" showIcon style={{ marginBottom: 16 }} />
          )}

          <Divider />

          {/* ===== 并发度 ===== */}
          <Row gutter={16}>
            <Col span={12}><Form.Item label="工具协议" name="toolProtocol" initialValue="native">
              <Select options={[{value:'native',label:'标准原生工具调用（默认）'},{value:'call-say',label:'CALL/SAY兼容协议'}]} />
            </Form.Item></Col>
            <Col span={12}><Form.Item label="协议纠错机会" name="protocolCorrectionRetries" initialValue={1}>
              <Select options={[{value:1,label:'最多一次'},{value:0,label:'不纠错'}]} />
            </Form.Item></Col>
          </Row>
          <Text type="secondary">协议与纠错次数随运行冻结。纠错计入原有轮数、时间和token消耗；不会模拟执行正文中的XML，也不会在接口拒绝时静默切换协议。</Text>
          <Form.Item
            label={t('eval.parallelism')}
            name="parallelism"
            initialValue={4}
            tooltip="同时并发处理的题目数量，上限 4（= 最多 4 题并发 = 最多 4 维度并发）。设为 1 则为串行测试"
          >
            <Slider
              min={1}
              max={4}
              marks={{ 1: '1 (串行)', 2: '2', 3: '3', 4: '4 (上限)' }}
            />
          </Form.Item>
          <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: -8, marginBottom: 16 }}>
            并发数越大评测越快、GPU 利用率越高，但 API 并发压力也越大。本地 Ollama 建议同时设置 OLLAMA_NUM_PARALLEL 环境变量
          </Text>

          {/* ===== 并行模式 ===== */}
          <Form.Item
            label={t('eval.parallelMode')}
            name="parallelMode"
            initialValue="global"
            tooltip="全局并发池：所有 worker 共享轮转交叉队列，不同维度题目交替处理。维度独立并行：每个维度分配合 worker，适合需要所有维度同时推进的场景"
          >
            <Radio.Group>
              <Radio.Button value="global">全局并发池（轮转交叉）</Radio.Button>
              <Radio.Button value="per_dimension">维度独立并行（各维度独立 worker）</Radio.Button>
            </Radio.Group>
          </Form.Item>
          <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: -8, marginBottom: 16 }}>
            全局并发池：worker 交替处理不同维度题目，GPU 利用率最高。维度独立并行：每个维度独占 worker，确保所有维度同时推进。
          </Text>

          </details>
          <details className="inline-disclosure eval-advanced">
            <summary>{t('eval.constraints')}</summary>
          <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 12 }}>
            用于应对推理模型（QwQ/DeepSeek-R1 等）无限思考导致超时/上下文过长的问题。开启后约束以指令注入 prompt（软约束），
            并由引擎硬校验：token 或时间超限立即中断该题并按策略判分，不再无限升级 token 预算。
          </Text>

          {/* ===== 思考约束 ===== */}
          <Row gutter={[24, 16]}>
            <Col span={6}>
              <Form.Item
                label={t('eval.answerFirst')}
                name="answerFirst"
                valuePropName="checked"
                tooltip="要求最终答案位于输出开头。严格格式题会自动只输出答案，不再强制附加解释"
              >
                <Switch />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item
                label={t('eval.visibleRationale')}
                name="visibleRationale"
                initialValue="auto"
                tooltip="自动：严格格式题仅输出答案，其余题可附简短理由。也可强制禁止或要求解释"
              >
                <Select disabled={!answerFirstEnabled}>
                  <Select.Option value="auto">自动适配</Select.Option>
                  <Select.Option value="forbidden">仅答案</Select.Option>
                  <Select.Option value="required">答案后附理由</Select.Option>
                </Select>
              </Form.Item>
            </Col>
            <Col span={6}>
              {unboundedThinking ? <Form.Item label={t('eval.maxReasoningTokens')}><Text>不限</Text></Form.Item> : <Form.Item
                label={t('eval.maxReasoningTokens')}
                name="maxReasoningTokens"
                tooltip="仅在本次运行填写时启用独立思考预算；留空关闭。实际请求和终止原因记录在运行证据中。"
              >
                <InputNumber min={1} step={1000} style={{ width: '100%' }} placeholder="留空关闭独立思考预算" />
              </Form.Item>}
            </Col>
            <Col span={6}>
              <Form.Item
                label={t('eval.hardTimeLimitSec')}
              >
                <InputNumber value={CANDIDATE_QUESTION_TIMEOUT_MS / 60_000} disabled controls={false} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item
                label={t('eval.onLimit')}
                name="onLimit"
                initialValue="fail"
                tooltip="判 0 分（fail）：超限即失败，最快推进队列。降权（degrade）：记录证据但按 0 分处理。标记复核（flag）：置为需人工复核"
              >
                <Select>
                  <Select.Option value="fail">判 0 分</Select.Option>
                  <Select.Option value="degrade">降权</Select.Option>
                  <Select.Option value="flag">标记人工复核</Select.Option>
                </Select>
              </Form.Item>
            </Col>
          </Row>

          </details>
          <Form.Item className="eval-form-actions">
            <span className="eval-submit-summary">{mode === 'batch'
              ? (zh ? `已选 ${selectedBatchModelIds.length} 个模型` : `${selectedBatchModelIds.length} models selected`)
              : models.find(model => model.id === selectedId)?.name}</span>
            <Button type="primary" htmlType="submit" loading={loading} size="large">
              {reviewedTreePack?'保存暂停开发快照':mode === 'batch' ? t('eval.startBatch') : t('eval.start')}
            </Button>
          </Form.Item>
        </Form>
        <aside className="section-surface eval-summary" aria-label={zh ? '本次配置' : 'Run configuration'}>
          <h2>{zh ? '本次配置' : 'Run configuration'}</h2>
          <dl className="run-config-list">
            <div><dt>{zh ? '被测模型' : 'Models'}</dt><dd>{chosenNames.join(' · ') || (zh ? '待选择' : 'Choose a model')}</dd></div>
            <div><dt>{zh ? '题组' : 'Task suite'}</dt><dd>{packLabel ?? '—'}</dd></div>
            <div><dt>{zh ? '并发' : 'Parallel workers'}</dt><dd>{parallelism ?? 4}</dd></div>
            <div><dt>AI Judge</dt><dd>{judgeEnabled ? (zh ? '启用' : 'On') : (zh ? '关闭' : 'Off')}</dd></div>
          </dl>
        </aside>
      </div>
      <Modal className="add-model-dialog" width={600} centered title={t('model.add')} open={addingModel} onCancel={() => setAddingModel(false)} footer={null} destroyOnClose>
        <ModelConfig onAdded={onModelAdded} />
      </Modal>
    </div>
  );
}
