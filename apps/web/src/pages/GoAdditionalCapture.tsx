import {useEffect,useState} from 'react';import {Alert,Button,Card,Space,Table,Tag,Typography} from 'antd';
const num=(v:number|null|undefined)=>v==null?'未测':v.toFixed(2);
export default function GoAdditionalCapture(){
 const [data,setData]=useState<any>(),[error,setError]=useState<string>();const load=()=>fetch('/api/go/additional-capture').then(r=>r.json()).then(r=>{if(!r.success)throw Error(r.error);setData(r.data);setError(undefined);}).catch(e=>setError(e.message));useEffect(()=>{void load();},[]);
 return <Card title="后两手新增提子 · 四次开发小试" extra={<Space><Button onClick={load}>刷新</Button><a href="/api/go/additional-capture/export">导出证据</a></Space>}>
 {error?<Alert type="warning" message={error}/>:!data?<Typography.Text>读取实际进度…</Typography.Text>:<Space direction="vertical" style={{width:'100%'}}>
 <Space wrap><Tag>{data.status}</Tag><Tag>闭合 {data.completed}/4</Tag><Tag>已发 {data.issuedRequests}</Tag><Tag>累计 {data.cumulativeRequests}/296</Tag><Tag>思考上限 {data.budget.maxReasoningTokens.toLocaleString()}</Tag><Tag>总输出上限 {data.budget.maxTotalTokens.toLocaleString()}</Tag></Space>
 <Typography.Paragraph>模型预测第一手之后还能保证多吃多少原目标；程序只加上第一手已吃数量，再按原三手标准评分。两旧暴露母题按Max旧错误事后选取，只作开发诊断。预算是可用上限，自然结束即收尾。</Typography.Paragraph>
 {data.analysis?<><Alert type={data.analysis.pilotAchieved?'success':'warning'} message={data.analysis.pilotAchieved?'本次准确率与用时的小试门槛通过':'本次小试未通过全部预声明门槛'} description="仅两配对，原十配对目标仍未认证；不自动扩批。"/><Table size="small" pagination={false} rowKey="model" scroll={{x:650}} dataSource={data.analysis.groups} columns={[{title:'模型',dataIndex:'model'},{title:'精确率%',render:(_:unknown,r:any)=>num(r.meanExactRate)},{title:'同两旧题%',render:(_:unknown,r:any)=>num(r.oldMeanExactRate)},{title:'变化pp',render:(_:unknown,r:any)=>num(r.increasePP)},{title:'平均秒',render:(_:unknown,r:any)=>num(r.meanSeconds)},{title:'用时减少%',render:(_:unknown,r:any)=>num(r.secondsReductionFraction==null?null:r.secondsReductionFraction*100)}]}/></>:<Typography.Text>真实退出、审计和独立分析完成前，最终分数与提速保持未测。</Typography.Text>}
 <Table size="small" pagination={false} rowKey="conditionId" scroll={{x:650}} dataSource={data.conditions} columns={[{title:'母题',dataIndex:'motherId'},{title:'模型',dataIndex:'model'},{title:'选着分',render:(_:unknown,r:any)=>num(r.axes?.moveScore)},{title:'候选精确率%',render:(_:unknown,r:any)=>num(r.axes?.exactValueRate)},{title:'秒',render:(_:unknown,r:any)=>num(r.elapsedMs==null?null:r.elapsedMs/1000)}]}/>
 <Typography.Text type="secondary">原始答案与精确偏移转换分别保存，不修复、不重试、不补提交。供应商用量与估计分列，历史未知与余额发票未知保持。阿里KV精度未暴露，无精度变更。</Typography.Text>
 </Space>}
 </Card>;
}
