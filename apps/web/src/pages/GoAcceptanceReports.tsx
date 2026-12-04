import {useEffect,useState} from 'react';import {Alert,Button,Card,Collapse,Space,Table,Typography} from 'antd';
const n=(x:unknown)=>typeof x==='number'?x.toFixed(2):'缺测';
const minutes=(x:unknown)=>typeof x==='number'?(x/60000).toFixed(2):'缺测';
export default function GoAcceptanceReports(){const [data,setData]=useState<any>(),[error,setError]=useState('');
 const load=async()=>{try{const r=await fetch('/api/go/acceptance/reports'),j=await r.json();if(!r.ok||!j.success)throw Error(j.error??'读取失败');setData(j.data);setError('');}catch(e){setError((e as Error).message);}};
 useEffect(()=>{void load();const t=setInterval(()=>void load(),30000);return()=>clearInterval(t);},[]);
 const download=(r:any)=>{const u=URL.createObjectURL(new Blob([JSON.stringify(r,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=u;a.download=r.id+'-summary.json';a.click();URL.revokeObjectURL(u);};
 return <Card title="验收分项报告" extra={<Button onClick={()=>void load()}>刷新</Button>}><Space direction="vertical" style={{width:'100%'}}>
 {error&&<Alert type="error" message={error}/>}{data?.invalid?.length>0&&<Alert type="error" message="部分汇总未通过证据检查，已隔离"/>}
 {data?.diagnostics?.map((r:any)=><Card key={r.id} size="small" title={r.label} extra={<Button onClick={()=>download(r)}>导出独立诊断</Button>}>
  <Typography.Paragraph>合法落子 {r.move}，评分 {n(r.score)}/100。保留此前 {r.originalThinkingTokens} 个思考 token 后，仅追加一次关闭思考的答案请求：{(r.elapsedMs/1000).toFixed(2)} 秒，输入 {r.inputTokens}／输出 {r.outputTokens} token，用量费用上界 {r.costUpperCNY.toFixed(4)} 元。</Typography.Paragraph>
  <Typography.Paragraph type="secondary">{r.limits.join(' ')} 诊断哈希：{r.reportHash}</Typography.Paragraph>
 </Card>)}
 {data?.failed?.length>0&&<Typography.Paragraph type="secondary">未完成批次已保留失败记录：{data.failed.join('、')}。补齐后的批次单独展示。</Typography.Paragraph>}
 {data?.reports?.length===0&&<Typography.Paragraph>报告将在完整收集及离线核验结束后出现。回答收集结束不代表评分已经完成。</Typography.Paragraph>}
 <Collapse items={data?.reports?.map((r:any)=>({key:r.id,label:r.label,children:<Space direction="vertical" style={{width:'100%'}}>
  <Typography.Text>分析哈希：{r.analysisHash}</Typography.Text><Button onClick={()=>download(r)}>导出分项汇总</Button>
  {r.recoveryIncluded&&<Alert type="info" message="本版包含1次已授权答案提交恢复：36个条件共37次请求，原单次协议35/36记录保留；恢复成本及原100K空输出均计入资源。"/>}
  <Table<any> scroll={{x:'max-content'}} rowKey="model" pagination={false} size="small" dataSource={r.coverage} columns={[{title:'模型',dataIndex:'model'},{title:'母场景',dataIndex:'mothers'},{title:'条件',dataIndex:'conditions'},{title:'已观测',dataIndex:'observed'},{title:'有效主分',dataIndex:'primaryMeasured'},{title:'结构不可区分',dataIndex:'structuralUnmeasured'},{title:'资源／服务缺测',dataIndex:'resourceOrProviderMissing'}]}/>
  <Table<any> scroll={{x:'max-content'}} rowKey="id" pagination={false} size="small" dataSource={r.rows} columns={[{title:'模型',dataIndex:'model'},{title:'分项',dataIndex:'scope'},{title:'完整有效母场景',render:(_,x)=>`${x.measuredMothers}/${x.mothers}`},{title:'有效条件',render:(_,x)=>`${x.measuredConditions}/${x.conditions}`},{title:'母场景均分',render:(_,x)=>n(x.mean)},{title:'满分母场景',dataIndex:'ceilingMothers'},{title:'零分母场景',dataIndex:'floorMothers'}]}/>
  <Table<any> scroll={{x:'max-content'}} rowKey="id" pagination={false} size="small" dataSource={r.comparisons} columns={[{title:'模型',dataIndex:'model'},{title:'配对条件',dataIndex:'scope'},{title:'有效母场景对',dataIndex:'measuredPairs'},{title:'排除母场景',dataIndex:'excludedMothers'},{title:'后条件减前条件',render:(_,x)=>n(x.meanDelta)}]}/>
  <Table<any> scroll={{x:'max-content'}} rowKey="id" pagination={false} size="small" dataSource={r.modelDifferences} columns={[{title:'两模型配对分项',dataIndex:'scope'},{title:'完整有效母场景',render:(_,x)=>`${x.measuredMothers}/${x.mothers}`},{title:'DeepSeek 减 Swift',render:(_,x)=>n(x.meanDelta)}]}/>
  <Table<any> scroll={{x:'max-content'}} rowKey="model" pagination={false} size="small" dataSource={r.confidence} columns={[{title:'模型',dataIndex:'model'},{title:'置信度有效母场景',dataIndex:'measuredMothers'},{title:'已测条件',dataIndex:'conditions'},{title:'母场景平均 Brier',render:(_,x)=>typeof x.meanMotherBrier==='number'?x.meanMotherBrier.toFixed(4):'缺测'}]}/>
  {r.resourceRows?.length>0&&<><Table<any> scroll={{x:'max-content'}} rowKey="id" pagination={false} size="small" dataSource={r.resourceRows} columns={[
   {title:'模型',dataIndex:'model'},{title:'范围',dataIndex:'scope'},{title:'已调用／计划条件',render:(_,x)=>`${x.called}/${x.planned}`},
   {title:'已观测／已调用',render:(_,x)=>`${x.observed}/${x.called}`},{title:'请求／额外尝试',render:(_,x)=>`${x.attempts}/${x.additionalAttempts}`},
   {title:'已知用量请求',render:(_,x)=>`${x.knownUsageAttempts}/${x.attempts}`},{title:'已知总／输出 token',render:(_,x)=>`${x.knownTotalTokens}/${x.knownOutputTokens}`},
   {title:'平均／P90 耗时（分钟）',render:(_,x)=>`${minutes(x.meanElapsedMs)}/${minutes(x.p90ElapsedMs)}`},
   {title:'最长耗时（分钟）',render:(_,x)=>minutes(x.maxElapsedMs)},{title:'重启／压缩／答案提交',render:(_,x)=>`${x.observedRestarts}/${x.observedCompactions}/${x.observedOutputCommits??0}`},
   {title:'已知用量／账本预留上界（元）',render:(_,x)=>`${n(x.knownUsageCostUpperCNY)}/${n(x.ledgerExposureUpperCNY)}`}]} />
   <Typography.Paragraph type="secondary">耗时包含同条件全部尝试和收集开销，不是纯思考时间；未调用条件不计入平均耗时。已知 token 包含本报告复用的实际回答及恢复尝试，未知用量单列；字符数不能换算成 token。费用为已知用量及账本预留的上界，实际账单未知，本地硬件与电费未测量。不同提供方的 tokenizer 与资源政策有差异。</Typography.Paragraph></>}
  <Typography.Paragraph type="secondary">{r.limits.join(' ')} 置信度 Brier 按母场景汇总；变体数不代表独立样本数。导出包含源报告哈希，完整私有证据留在本地归档。</Typography.Paragraph>
 </Space>}))}/></Space></Card>;
}
