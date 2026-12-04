import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Table } from 'antd';
import { parseFrozenPanelBoundsView } from './frozenPanelBoundsView';

export default function FrozenPanelBoundsPanel() {
  const [report, setReport] = useState<ReturnType<typeof parseFrozenPanelBoundsView> | null>(null);
  const [error, setError] = useState(''), [filename, setFilename] = useState('');
  const sequence = useRef(0);
  const status = (value: string | null) => value === 'satisfied' ? '观察边界满足阈值（非正式验收）' : value === 'failed' ? '观察边界未满足阈值' : value === 'unresolved' ? '尚不能判定' : '仅诊断，不作验收';
  async function loadCurrent(signal?:AbortSignal) {
    const id=++sequence.current;setReport(null);setError('');setFilename('');
    try {
      const response=await fetch('/api/development-pilot-datasets/current/views/bounds',{signal});
      if(!response.ok)throw Error('本版整卷边界暂不可读');
      const parsed=parseFrozenPanelBoundsView(await response.json());
      if(id===sequence.current){setReport(parsed);setFilename('本版已绑定 bounds.json');}
    }catch(error){if(!signal?.aborted&&id===sequence.current)setError(error instanceof Error?error.message:'读取失败');}
  }
  useEffect(()=>{const controller=new AbortController();void loadCurrent(controller.signal);return()=>controller.abort();},[]);
  return <Card title="整卷验收的观察边界" style={{ marginBottom: 24 }}>
    <p>自动读取本运行包绑定的整卷边界，也可选择其他冻结文件。这里只显示已有汇总，不调用模型或重新计算评分与验收。</p>
    <Button style={{marginBottom:12,marginRight:12}} onClick={()=>void loadCurrent()}>读取本版整卷边界</Button>
    <span>或选择其他冻结报告：</span>
    <input type="file" accept=".json,application/json" aria-label="读取整卷边界报告" onChange={async event => {
      const file = event.target.files?.[0], id = ++sequence.current;
      setReport(null); setError(''); setFilename('');
      if (!file) return;
      try {
        if (file.size > 20 * 1024 * 1024) throw Error('报告超过20MB，请选择精简的 bounds.json');
        const parsed = parseFrozenPanelBoundsView(JSON.parse(await file.text()));
        if (id === sequence.current) { setReport(parsed); setFilename(file.name); }
      } catch (e) { if (id === sequence.current) setError(e instanceof Error ? e.message : '读取失败'); }
    }} />
    {error && <Alert type="error" showIcon message={error} style={{ marginTop: 12 }} />}
    {report && <>
      <p>{filename} · {report.targets.sources}来源／{report.targets.families}完整母组／{report.targets.nonbasic}非基础单位 · {report.profiles.join('、')}</p>
      <Alert type="warning" showIcon message="尚未认证正式验收通过"
        description="下列是原验收口径的观察边界。未知和未测均不计作模型失败；原成功混合目标与实质错误证据分开。部分得分层次另见上方云端比较。文件来源仍以原交付收据为准；这些边界不代替正式采用、整卷覆盖或独立确认。" />
      <Table size="small" pagination={false} rowKey="label" dataSource={[
        { label: '已知结果', value: report.coverage.known },
        { label: '已运行但未知', value: report.coverage.savedUnknown ?? '旧报告未拆分' },
        { label: '未测／未绑定', value: report.coverage.unmeasured ?? '旧报告未拆分' },
        { label: '尚未解决合计', value: report.coverage.unresolved },
        { label: '计划配置格', value: report.coverage.planned },
      ]} columns={[{ title: '覆盖口径', dataIndex: 'label' }, { title: '配置格数', dataIndex: 'value' }]} />
      <Table size="small" pagination={false} rowKey="label" dataSource={[
        { label: '完整母组全满', ...report.full, threshold: `至多${report.targets.maxAllFullFamilies}` },
        { label: '原非基础成功混合（布尔口径）', ...report.strictMixed, threshold: `原目标至少${report.targets.minMixedNonbasic}，不单独证明实质差异` },
        { label: '其中有实质错误证据支持的混合', ...report.supportedMixed, threshold: '质量轴，无额外题数门槛' },
      ]} columns={[{ title: '指标与单位', dataIndex: 'label' }, { title: '已知下界—可能上界', render: (_, x) => `${x.lower}—${x.upper}／${x.denominator}` },
        { title: '文件声明阈值', dataIndex: 'threshold' }, { title: '观察状态', render: (_, x) => status(x.status) }]} scroll={{ x: 900 }} />
      <p>上下界之间的范围反映缺失信息，不是置信区间。一个来源只计一次，母组不能拆成题目或配置格来增加样本量。错误原因及数值传播限制仍以原要求级证据为准。</p>
      {report.sources.length > 0 && <Table size="small" rowKey="id" dataSource={report.sources} pagination={{ pageSize: 8 }} scroll={{ x: 1000 }} columns={[
        { title: '来源', dataIndex: 'id' }, { title: '原母组', dataIndex: 'family' }, { title: '已知通过', dataIndex: 'knownTrue' },
        { title: '已知未通过', dataIndex: 'knownFalse' }, { title: '未知／未测', dataIndex: 'unknown' },
        { title: '严格成功混合', render: (_, x) => x.strictMixed ? '已有' : '尚未观察到' },
        { title: '有错误证据支持的混合', render: (_, x) => x.supportedMixed ? '已有' : '尚未观察到' },
      ]} />}
      <details><summary>原报告范围说明</summary><p>{report.scope}</p></details>
      <Button style={{ marginTop: 12 }} onClick={() => { ++sequence.current; setReport(null); setFilename(''); }}>清除整卷报告</Button>
    </>}
  </Card>;
}
