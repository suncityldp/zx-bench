import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Checkbox, Table, Tag } from 'antd';
import { parseCloudDiscriminationView } from './cloudDiscriminationView';

export default function CloudDiscriminationPanel() {
  const [report, setReport] = useState<ReturnType<typeof parseCloudDiscriminationView> | null>(null);
  const [error, setError] = useState('');
  const [partialOnly, setPartialOnly] = useState(true);
  const sequence = useRef(0);
  const percent = (full: number, known: number) => known ? `${(full / known * 100).toFixed(1)}%` : '未知';
  async function loadCurrent(signal?:AbortSignal) {
    const id=++sequence.current;setReport(null);setError('');
    try {
      const response=await fetch('/api/development-pilot-datasets/current/views/cloud',{signal});
      if(!response.ok)throw Error('本版保存结果暂不可读');
      const parsed=parseCloudDiscriminationView(await response.json());
      if(id===sequence.current)setReport(parsed);
    }catch(error){if(!signal?.aborted&&id===sequence.current)setError(error instanceof Error?error.message:'读取失败');}
  }
  useEffect(()=>{const controller=new AbortController();void loadCurrent(controller.signal);return()=>controller.abort();},[]);
  const rows = report?.rows.filter(r => !partialOnly || r.qwen !== null && r.deepseek !== null && r.qwen < 100 && r.deepseek < 100) ?? [];
  return <Card title="原题云端结果与得分层次" style={{ marginBottom: 24 }}>
    <p>优先看两个云端都非满分的题，同分也接受。一端满分的题单列，共同满分说明这一版仍然饱和。全量判定与整题数值子集分别显示，具体错误沿用原记录。</p>
    <Button style={{marginBottom:12,marginRight:12}} onClick={()=>void loadCurrent()}>读取本版保存结果</Button>
    <span>或选择其他冻结报告：</span>
    <input type="file" accept=".json,application/json" aria-label="读取云端区分度报告" onChange={async event => {
      const file = event.target.files?.[0], id = ++sequence.current;
      setReport(null); setError('');
      if (!file) return;
      try {
        if (file.size > 5 * 1024 * 1024) throw Error('请选择5MB以内的精简云端报告');
        const parsed = parseCloudDiscriminationView(JSON.parse(await file.text()));
        if (id === sequence.current) setReport(parsed);
      } catch (e) { if (id === sequence.current) setError(e instanceof Error ? e.message : '读取失败'); }
    }} />
    {error && <Alert type="error" showIcon message={error} style={{ marginTop: 12 }} />}
    {report && <>
      <p>{report.at} · 原{report.population}个非基础单位 · 读取保存结果，不调用模型或重评分。</p>
      {report.cloud70Acceptance?<>
        <h3>当前70%验收进度</h3>
        <p><strong style={{fontSize:28}}>{report.cloud70Acceptance.accepted}／{report.cloud70Acceptance.target}</strong> 个有效单元，分母{report.population}；{report.cloud70Acceptance.remaining?`还差${report.cloud70Acceptance.remaining}个`:'数量目标已达到'}。</p>
        <p>双非满分{report.cloud70Acceptance.bothNonfull}个（同分也接受），有实质错误的一满一非满补充{report.cloud70Acceptance.substantiveOneFull}个。旧“有成功也有失败”保留为历史，不再作为当前70%的门槛。</p>
        <details><summary>当前验收判定依据</summary><p>{report.cloud70Acceptance.evidencePath}</p></details>
      </>:<p>这份旧报告未附当前70%验收判定，不用双非满分数或旧混合成功数代替。</p>}
      {report.selectedUnitOutcomes?<>
        <h3>原{report.population}题的累计两云判定</h3>
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(170px,1fr))',gap:12,marginBottom:16}}>
          <Card size="small" title="两云均非满分判定"><strong style={{fontSize:28}}>{report.selectedUnitOutcomes.bothNonfull}</strong></Card>
          <Card size="small" title="一端满分、一端非满分"><strong style={{fontSize:28}}>{report.selectedUnitOutcomes.oneFull}</strong></Card>
          <Card size="small" title="两云均满分判定"><strong style={{fontSize:28}}>{report.selectedUnitOutcomes.bothFull}</strong></Card>
          <Card size="small" title="判定未知或未测"><strong style={{fontSize:28}}>{report.selectedUnitOutcomes.unknown}</strong></Card>
        </div>
        <p>已有两云判定{report.selectedUnitOutcomes.knownPairs}题，包含原义务的组件合取。{report.numericResults?.pair.bothNonfullAccepted!=null&&<>双非满中{report.numericResults.pair.bothNonfullAccepted}题有完整整题数值，另{report.selectedUnitOutcomes.bothNonfull-report.numericResults.pair.bothNonfullAccepted}题保留组件合取判定。</>} 判定数不等于整版验收完成数，也不合成新的整题分数。</p>
      </>:<p>这份旧报告没有全量两云判定汇总；下方数值子集不能替代全部原题进度。</p>}
      {report.numericResults&&<>
        <h3>有完整整题数值的子集</h3>
        <p>已有完整两云数值成绩：{report.numericResults.pair.known}／{report.population}。这是数值成绩的可用数量，不是迭代完成题数。</p>
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(170px,1fr))',gap:12,marginBottom:16}}>
          <Card size="small" title="数值子集：两云均非满分">
            <strong style={{fontSize:28}}>{report.numericResults.pair.bothNonfullAccepted??'未汇总'}</strong>
            <p>优先保留；同分{report.numericResults.pair.equalNonfullAccepted??'未汇总'}题，异分{report.numericResults.pair.bothNonfullGap}题。</p>
          </Card>
          <Card size="small" title="一端满分、一端非满分">
            <strong style={{fontSize:28}}>{report.numericResults.pair.bothNonfullAccepted===null?'未汇总':report.numericResults.pair.known-report.numericResults.pair.full-report.numericResults.pair.bothNonfullAccepted}</strong>
            <p>结合具体错误接受，优先级低于两云非满分。</p>
          </Card>
          <Card size="small" title="两云均满分">
            <strong style={{fontSize:28}}>{report.numericResults.pair.full}</strong>
            <p>当前云端饱和，原成绩保留。</p>
          </Card>
        </div>
        <Table size="small" rowKey="profile" pagination={false} dataSource={report.numericResults.clouds} columns={[
          {title:'云端配置',dataIndex:'profile'},
          {title:'满分题／已有数值成绩',render:(_,c)=>`${c.full}／${c.known}`},
          {title:'该云端满分率',render:(_,c)=>percent(c.full,c.known)},
          {title:'未测或无适用数值分',dataIndex:'unavailable'},
        ]}/>
        <p>非满分记录包含零分；计算、证明、格式和实质错误沿用原分类。组件合取及未知结果不补成100或0，不进入这个数值分母。</p>
      </>}
      {report.expertComponents.length>0&&<>
        <h3>已保存的专家组件成绩</h3>
        <p>{report.expertComponents.length}组完整数值配对中，{report.expertComponents.filter(x=>x.acceptedNonfullPair).length}组两端均非满分，其中{report.expertComponents.filter(x=>x.equalNonfull).length}组同分。组件成绩单列，不合成整题成绩，也不加入原题数值分母。</p>
        <Table size="small" rowKey="sourceId" pagination={false} dataSource={report.expertComponents} columns={[
          {title:'原题位置',dataIndex:'ordinal'},
          {title:'Qwen',render:(_,r)=>r.qwen.toFixed(2)},
          {title:'DeepSeek',render:(_,r)=>r.deepseek.toFixed(2)},
          {title:'结果',render:(_,r)=>r.acceptedNonfullPair?<Tag color="blue">{r.equalNonfull?'两端非满分，同分接纳':'两端非满分'}</Tag>:r.qwen===100&&r.deepseek===100?'共同满分':'保留原结果'},
        ]} expandable={{expandedRowRender:r=><p>{r.sourceId} · {r.sourceVersion}</p>}}/>
      </>}
      {report.partialExpertComponents.length>0&&<>
        <h3>部分已测的组件</h3>
        <p>已确定的正确、错误和未确定项分别保留。总分未知时显示得分范围，不补成一个分数，不计入上面的完整配对。</p>
        {report.partialExpertComponents.map(r=><Card key={r.sourceId} size="small" title={`原第${r.ordinal}题`} style={{marginBottom:12}}>
          <Table size="small" rowKey="profile" pagination={false} dataSource={[
            {profile:'Qwen',...r.qwen},{profile:'DeepSeek',...r.deepseek},
          ]} columns={[
            {title:'云端配置',dataIndex:'profile'},
            {title:'总分',render:(_,p)=>p.score===null?'未知':p.score.toFixed(2)},
            {title:'已知得分范围',render:(_,p)=>`${p.lower.toFixed(2)}—${p.upper.toFixed(2)}`},
            {title:'正确／错误／未知',render:(_,p)=>`${p.correct}／${p.wrong}／${p.unknown}`},
          ]}/>
          {r.guaranteedGap&&<p>{r.guaranteedGap.higher==='deepseek'?'DeepSeek':'Qwen'}的已知最低分高于另一端最高可能分，至少相差{r.guaranteedGap.minimum.toFixed(2)}分；仍不构造完整总分配对。</p>}
          <p>{r.knownConclusionDifference}</p><p>{r.attributionSummary}</p>
          <details><summary>结果依据</summary><p>{r.evidencePath}</p></details>
        </Card>)}
      </>}
      <details><summary>原单位完成状态（含组件合取）</summary>
      <Table size="small" rowKey="profile" pagination={false} dataSource={report.clouds} columns={[
        { title: '云端配置', dataIndex: 'profile' }, { title: '完整完成／已知状态', render: (_, c) => `${c.full}／${c.known}` },
        { title: '完整完成比例', render: (_, c) => percent(c.full, c.known) }, { title: '未知／未测', dataIndex: 'unknown' },
      ]} />
      <p>共同完整完成：{report.joint.full}／{report.joint.known}个两云均已知单位（{percent(report.joint.full, report.joint.known)}）。含组件合取；整题数值分另列。版本和预算混合，只描述保存记录。</p>
      </details>
      {report.operationalDeliveries.length > 0 && <>
        <h3>限时交付表现</h3>
        {report.deadlineCompletionDifferences > 0 && <Alert type="info" showIcon
          message={`已观察到${report.deadlineCompletionDifferences}条限时完成能力差异`}
          description="同一任务和时限下，一端已交付，另一端耗尽时限未交付。这是实际完成表现差异；未交付答案的正确性仍未知，原业务分和70/10统计保持不变。记录可能共享题目或答卷，不计作新增独立题。" />}
        <p>按时交付是任务能力的一部分。耗尽规定时间仍没有交付，记为本次限时完成失败；接口提前中断等其他未交付情况不据此归为能力失败。此项不换算成业务零分，不受下面的“两个都非满分”筛选影响。</p>
        <Table size="small" rowKey={r => `${r.slot}-${r.profile}`} pagination={false}
          dataSource={report.operationalDeliveries.flatMap(d => d.profiles.map(p => ({ ...p, slot: d.slot, evidencePath: d.evidencePath })))} columns={[
            { title: '原题位置／云端配置', render: (_, r) => `${r.slot} · ${r.profile}` },
            { title: '限时交付', render: (_, r) => r.delivered ? <Tag color="green">已交付</Tag> : r.deadlineFailed ? <Tag color="red">限时交付失败</Tag> : '未交付，原因见证据' },
            { title: '实际耗时／预算', render: (_, r) => `${(r.elapsedMs / 60000).toFixed(2)}／${(r.allowanceMs / 60000).toFixed(0)}分钟` },
            { title: '原业务分', render: (_, r) => r.businessScore === null ? '正确性未知' : r.businessScore.toFixed(2) },
          ]} expandable={{ expandedRowRender: r => <p>交付证据：{r.evidencePath}</p> }} />
      </>}
      {report.rows.some(r => r.savedOutcomeDifference) && <>
        <h3>已保存的重要结果差异</h3>
        <p>这些证据不受下方分数筛选影响。不同材料、同分异结果和数值未知分别保留，不合成新增独立题或总体排名。</p>
        <Table size="small" rowKey="id" pagination={{ pageSize: 4 }}
          dataSource={report.rows.filter(r => r.savedOutcomeDifference)} columns={[
            { title: '原题位置／计划维度', render: (_, r) => `${r.slot} · ${r.dimension}` },
            { title: 'Qwen／DeepSeek', render: (_, r) => `${r.qwen === null ? '未知' : r.qwen.toFixed(2)}／${r.deepseek === null ? '未知' : r.deepseek.toFixed(2)}` },
            { title: '已有结果证据', render: (_, r) => r.savedOutcomeDifference?.summary },
          ]} expandable={{ expandedRowRender: r => <>
            <p>Qwen：{r.savedOutcomeDifference?.qwenResult}</p>
            <p>DeepSeek：{r.savedOutcomeDifference?.deepseekResult}</p>
            <p>{r.savedOutcomeDifference?.caveat}</p>
            <p>结果证据：{r.savedOutcomeDifference?.evidencePath}</p>
          </> }} />
      </>}
      <Checkbox checked={partialOnly} onChange={event => setPartialOnly(event.target.checked)}>只看两个云端都非满分的记录</Checkbox>
      <p>下表是已有归因索引中的{report.rows.length}条记录，当前显示{rows.length}条；包含不同测量层及共享答卷，不是独立题数，也不代表全库分布。非满分记录包含零分；取消筛选可查看含满分或未知的记录。分差是否来自重要能力，仍以原归因为准。</p>
      <Table size="small" rowKey="id" dataSource={rows} pagination={{ pageSize: 6 }} scroll={{ x: 1000 }} columns={[
        { title: '原题位置／计划维度', render: (_, r) => `${r.slot} · ${r.dimension}` },
        { title: 'Qwen', render: (_, r) => r.qwen === null ? '未知' : r.qwen.toFixed(2) },
        { title: 'DeepSeek', render: (_, r) => r.deepseek === null ? '未知' : r.deepseek.toFixed(2) },
        { title: '原有分差认定', render: (_, r) => r.meaningfulFunctionalGap === true ? <Tag color="blue">已有明确记录</Tag> : r.meaningfulFunctionalGap === false ? '未认定实质数值分差' : '见原归因，不据分差推定' },
        { title: '已保存的重要结果差异', render: (_, r) => r.savedOutcomeDifference ? <Tag color="cyan">{r.qwen !== null && r.qwen === r.deepseek ? '同分，结果不同' : '已有结果差异'}</Tag> : '未补录此类证据' },
        { title: '测量层', render: (_, r) => `${r.level}${r.sharedResponse ? ' · 共享答卷' : ''}` },
      ]} expandable={{ expandedRowRender: r => <><p>{r.interpretation}</p>{r.savedOutcomeDifference && <><p>{r.savedOutcomeDifference.summary}</p><p>Qwen：{r.savedOutcomeDifference.qwenResult}；DeepSeek：{r.savedOutcomeDifference.deepseekResult}</p><p>{r.savedOutcomeDifference.caveat}</p><p>结果证据：{r.savedOutcomeDifference.evidencePath}</p></>}<p>来源：{r.source}</p><p>归因或成绩依据：{r.evidencePath}</p></> }} />
      <Alert type="info" showIcon message="部分分层与原验收口径分开" description={report.scope} />
      <details><summary>当前数据来源</summary><p>{report.bank}</p></details>
      <Button style={{ marginTop: 12 }} onClick={() => { ++sequence.current; setReport(null); setError(''); }}>清除云端报告</Button>
    </>}
  </Card>;
}
