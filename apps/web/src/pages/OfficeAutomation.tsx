import { useEffect, useState } from 'react';
import { Alert, Button, Modal, Progress, Select, Skeleton, Space, Spin, Tag } from 'antd';
import { CheckCircleOutlined, CloudDownloadOutlined, PauseOutlined, PlayCircleOutlined, PlusOutlined } from '@ant-design/icons';
import type { OfficeAutomationAction, OfficeAutomationJob, OfficeAutomationPhase, OfficeAutomationState } from '@zxbench/types';
import { useLanguage } from '../i18n';
import ModelConfig, { type ModelItem } from './ModelConfig';

const endpoint = '/api/office/automation';
const phases: Record<OfficeAutomationPhase, [string, string]> = {
  checking: ['检查环境', 'Checking environment'],
  materials: ['下载办公材料', 'Downloading files'],
  images: ['下载 Docker 镜像', 'Downloading Docker images'],
  importing: ['导入 Docker 镜像', 'Importing Docker images'],
  verifying: ['运行预检', 'Running preflight'],
  running: ['评测中', 'Running'],
  pausing: ['正在暂停', 'Pausing'],
  paused: ['已暂停', 'Paused'],
  completed: ['已完成', 'Completed'],
  failed: ['失败', 'Failed'],
  cancelled: ['已取消', 'Cancelled'],
};

const eligible = (model: ModelItem) => model.modelType === 'tested' && model.provider === 'openai';
function modelOptions(models: ModelItem[]) {
  return models.filter(eligible).map(({ id, name, displayName }) => ({
    value: id, label: displayName && displayName !== name ? displayName + ' · ' + name : name,
  }));
}

export default function OfficeAutomation({ onScores }: { onScores: (id: string) => void }) {
  const { lang } = useLanguage();
  const zh = lang === 'zh';
  const tr = (cn: string, en: string) => zh ? cn : en;
  const [models, setModels] = useState<ReturnType<typeof modelOptions>>();
  const [modelsError, setModelsError] = useState(false);
  const [addingModel, setAddingModel] = useState(false);
  const [modelId, setModelId] = useState<string>();
  const [state, setState] = useState<OfficeAutomationState>();
  const [pending, setPending] = useState<OfficeAutomationAction>();
  const [offline, setOffline] = useState(false);
  const [statusError, setStatusError] = useState('');
  const [actionError, setActionError] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setModelsError(false);
    fetch('/api/models', { signal }).then(async response => {
      const body = await response.json();
      if (!response.ok || !body.success) throw Error();
      if (!signal.aborted) setModels(modelOptions(body.data));
    }).catch(() => { if (!signal.aborted) setModelsError(true); });
    return () => controller.abort();
  }, [revision]);

  // The server owns checkpoints. Stop polling while a command is in flight so an
  // older response can never replace its result or unlock a second launch.
  useEffect(() => {
    if (pending) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    async function poll() {
      try {
        const response = await fetch(endpoint, { signal, cache: 'no-store' });
        const body = await response.json();
        if (signal.aborted) return;
        if (!response.ok || !body.success) {
          setStatusError(body.error || '');
          throw Error();
        }
        setState(body.data);
        setStatusError('');
        setOffline(false);
        timer = window.setTimeout(poll, body.data.active ? 1500 : 15000);
      } catch {
        if (signal.aborted) return;
        setOffline(true);
        timer = window.setTimeout(poll, 5000);
      }
    }
    void poll();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [pending, revision]);

  async function send(command: OfficeAutomationAction) {
    if (pending || offline) return;
    setPending(command);
    setActionError('');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-zxbench-office-action': '1' },
        body: JSON.stringify(command),
      });
      const body = await response.json();
      if (response.ok && body.success) setState(body.data);
      else setActionError(body.error || tr('操作失败，请重试。', 'Action failed. Please retry.'));
    } catch {
      // A dropped response may still mean the server accepted a new batch.
      setOffline(true);
      setActionError(tr('未收到操作结果，请核对恢复连接后的批次状态。', 'No response. Check the batch status once reconnected.'));
    } finally {
      setPending(undefined);
    }
  }

  const active = state?.active;
  const selected = models?.find(option => option.value === modelId);
  const disabled = !state || !!pending || offline;
  const lastSetup = state?.recent[0]?.kind === 'prepare' ? state.recent[0] : undefined;
  const runs = state?.recent.filter(job => job.kind === 'run') ?? [];
  const resumable = (job: OfficeAutomationJob) => job.phase === 'paused' || job.phase === 'failed';
  const interrupted = runs.find(job => job.modelId === modelId && resumable(job));
  const retry = <Button size="small" onClick={() => setRevision(n => n + 1)}>{tr('重试', 'Retry')}</Button>;

  function inProgress(job: OfficeAutomationJob) {
    const stopping = job.phase === 'pausing';
    const running = job.phase === 'running' || (stopping && !!job.caseId);
    const downloading = job.phase === 'materials' || job.phase === 'images';
    const { received, total } = job;
    const bytes = downloading && received != null && total != null && total > 0;
    const percent = running ? job.measured / 60 : bytes ? received / total : undefined;
    return <div className="office-progress" role="status">
      <div className="section-head">
        <Space wrap>
          <Spin size="small" />
          <strong>{stopping && job.kind === 'prepare' ? tr('正在取消', 'Cancelling') : tr(...phases[job.phase])}</strong>
          {job.modelName && <span>{job.modelName}</span>}
          {job.caseId && <code>{job.caseId}</code>}
        </Space>
        <Button disabled={disabled || stopping} loading={pending?.action === 'pause'}
          icon={<PauseOutlined />} onClick={() => send({action: 'pause', id: job.id})}>
          {job.kind === 'prepare' ? tr('取消准备', 'Cancel setup')
            : running ? tr('完成当前题后暂停', 'Pause after this task') : tr('暂停评测', 'Pause assessment')}
        </Button>
      </div>
      {job.message && <p>{job.message}</p>}
      {bytes && <p>{(received / 1048576).toFixed(1)} / {(total / 1048576).toFixed(1)} MiB</p>}
      {job.kind === 'run' && <p>{coverage(job)}</p>}
      {percent != null && <Progress percent={Math.min(100, Math.floor(percent * 100))} status="active" />}
    </div>;
  }

  function coverage(job: OfficeAutomationJob) {
    return tr('已测 ' + job.measured + ' / 60 题 · 交付 ' + job.delivered + ' 题',
      job.measured + ' / 60 measured · ' + job.delivered + ' delivered');
  }

  return <div className="content-stack">
    <section className="section-surface office-launch" aria-labelledby="office-launch-title">
      <div className="section-head">
        <h2 id="office-launch-title">{tr('办公文件交付 2.1.3', 'Office Files 2.1.3')}</h2>
        {state && !offline && !active && (state.ready
          ? <Tag color="success" icon={<CheckCircleOutlined />}>{tr('最近预检通过', 'Last preflight passed')}</Tag>
          : <span className="data-caption">{tr('启动时自动检查环境', 'Automatic preflight on start')}</span>)}
      </div>
      {offline && <Alert type="warning" showIcon action={retry} message={statusError || tr('无法获取最新进度，正在重新连接。', 'Status unavailable. Reconnecting.')} />}
      {actionError && <Alert type="error" showIcon message={actionError} closable onClose={() => setActionError('')} />}
      {!state && !offline && <Skeleton active paragraph={{ rows: 2 }} />}
      {active ? inProgress(active) : state && <>
        <p className="data-caption">{state.ready
          ? tr('60 题材料和三个 Docker 镜像已就绪。添加或选择被测模型即可开始。',
            'All 60 tasks and three Docker images are ready. Add or select a model to start.')
          : tr('需要 Python 3.12+ 和运行中的 Docker（Linux AMD64，首次导入需启用 containerd 镜像存储）。系统会自动补齐材料、导入镜像并检查环境。',
            'Requires Python 3.12+ and Docker (Linux AMD64) with the containerd image store for the first import. Setup downloads missing files, imports images and checks the environment.')
        }</p>
        {modelsError && <Alert type="error" showIcon action={retry} message={tr('无法读取模型列表', 'Could not load models')} />}
        <div className="office-model-field">
          <label htmlFor="office-tested-model">{tr('被测模型', 'Model to test')}</label>
          <Button type="link" size="small" disabled={!models && !modelsError} icon={<PlusOutlined />} onClick={() => setAddingModel(true)}>
            {tr('添加模型', 'Add model')}
          </Button>
        </div>
        <div className="office-launch-actions">
          <Select id="office-tested-model" showSearch optionFilterProp="label" size="large"
            loading={!models && !modelsError} disabled={!models?.length || !!pending}
            options={models} value={selected?.value} onChange={setModelId}
            placeholder={models?.length === 0 ? tr('请先添加 OpenAI 兼容的被测模型', 'Add an OpenAI-compatible test model')
              : tr('选择 OpenAI 兼容的被测模型', 'Choose an OpenAI-compatible test model')} />
          <Button type="primary" size="large" icon={<PlayCircleOutlined />} disabled={disabled || !selected}
            loading={pending?.action === 'start'} onClick={() => selected && send({action: 'start', modelId: selected.value})}>
            {interrupted ? tr('新建 60 题评测', 'Start a new batch') : tr('开始 60 题评测', 'Start 60 tasks')}
          </Button>
          <Button size="large" icon={<CloudDownloadOutlined />} disabled={disabled} loading={pending?.action === 'prepare'}
            onClick={() => send({action: 'prepare'})}>{state.ready ? tr('重新检查环境', 'Check again') : tr('仅准备环境', 'Set up only')}</Button>
        </div>
        {interrupted && <Alert type="info" showIcon message={tr('此模型有未完成的批次，可在下方续跑，跳过已测题目。',
          'This model has an unfinished batch. Resume it below to skip measured tasks.')} />}
        <p className="data-caption">{tr('启动评测会调用所选模型，可能产生 API 费用。仅准备环境不会调用模型。',
          'Running uses the selected model and may incur API charges. Setup alone makes no model calls.')}</p>
        {lastSetup && lastSetup.phase !== 'completed' && <Alert type={lastSetup.phase === 'failed' ? 'error' : 'info'} showIcon
          message={tr('上次准备', 'Last setup') + ' · ' + tr(...phases[lastSetup.phase])} description={lastSetup.message} />}
      </>}
      <div className="office-launch-footnote">
        {!state?.ready && <span>{tr('首次下载约 561 MiB。', 'First download approx. 561 MiB.')}</span>}
        <span>{tr('第三方材料适用原许可，', 'Original licenses apply. ')}
          <a href="https://github.com/Tencent/workbuddy-bench/blob/main/LICENSE" target="_blank" rel="noreferrer">WorkBuddy Bench</a>
          {tr(' 不面向欧盟境内使用。', ' is not for use in the EU.')}</span>
      </div>
    </section>

    {state && <section className="section-surface office-recent" aria-labelledby="office-recent-title">
      <div className="section-head">
        <h2 id="office-recent-title">{tr('最近批次', 'Recent batches')}</h2>
        <span className="data-caption">{tr('续跑沿用原模型，跳过已测题目。', 'Resuming uses the original model and skips measured tasks.')}</span>
      </div>
      {runs.length === 0 && <p className="data-caption">{tr('暂无历史批次。每题完成后自动保存进度，刷新或关闭页面不影响后台评测。',
        'No previous batches. Progress is saved after each task. Closing the page does not stop the assessment.')}</p>}
      {runs.map(job => <article key={job.id}>
        <div>
          <Space wrap>
            <strong>{job.modelName || job.modelId}</strong>
            <Tag color={job.phase === 'completed' ? 'success' : job.phase === 'failed' ? 'error' : 'default'}>{tr(...phases[job.phase])}</Tag>
            <span>{coverage(job)}</span>
            {job.score != null && <strong>{tr('得分 ', 'Score ')}{job.score.toFixed(2)}</strong>}
          </Space>
          <p className="data-caption"><time dateTime={job.updatedAt}>{new Date(job.updatedAt).toLocaleString(zh ? 'zh-CN' : 'en-US')}</time> · {job.id}</p>
          {resumable(job) && job.message && <p>{job.message}</p>}
        </div>
        <Space wrap>
          {resumable(job) && <Button disabled={disabled || !!active} icon={<PlayCircleOutlined />}
            loading={pending?.action === 'resume' && pending.id === job.id}
            onClick={() => send({action: 'resume', id: job.id})}>{tr('断点续跑', 'Resume')}</Button>}
          {job.measured > 0 && <Button onClick={() => onScores(job.id)}>{tr('查看成绩', 'View scores')}</Button>}
        </Space>
      </article>)}
    </section>}
    <Modal className="add-model-dialog" width={600} centered title={tr('添加 OpenAI 兼容的被测模型', 'Add an OpenAI-compatible test model')} open={addingModel}
      onCancel={() => setAddingModel(false)} footer={null} destroyOnClose>
      <p className="data-caption">{tr('保存后自动选中模型。测试连接或启动评测时才会调用模型。',
        'Saving selects the model. Only testing the connection or starting an assessment makes model calls.')}</p>
      <ModelConfig officeOnly onAdded={model => {
        setAddingModel(false);
        const [option] = modelOptions([model]);
        if (option) {
          setModels(current => [...(current ?? []), option]);
          setModelId(option.value);
        }
      }} />
    </Modal>
  </div>;
}
