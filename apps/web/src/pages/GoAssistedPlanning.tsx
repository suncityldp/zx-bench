import {useEffect,useState} from 'react';import {Alert,Button,Card,Space,Table,Tag,Typography} from 'antd';
const num=(v:number|null|undefined)=>v==null?'未测':v.toFixed(2);
export default function GoAssistedPlanning(){
 const [data,setData]=useState<any>(),[error,setError]=useState<string>();const load=()=>fetch('/api/go/assisted-planning').then(r=>r.json()).then(r=>{if(!r.success)throw Error(r.error);setData(r.data);setError(undefined);}).catch(e=>setError(e.message));useEffect(()=>{void load();},[]);
 return <Card title="规则辅助三手规划 · 98,000思考预算" extra={<Space><Button onClick={load}>刷新</Button><a href="/api/go/assisted-planning/export">导出证据</a></Space>}>
 {error?<Alert type="warning" message={error}/>:!data?<Typography.Text>读取实际进度…</Typography.Text>:<Space direction="vertical" style={{width:'100%'}}>
 <Space wrap><Tag>{data.status}</Tag><Tag>已闭合 {data.completed}/{data.plannedRequests}</Tag><Tag>已发 {data.issuedRequests}</Tag><Tag>累计 {data.cumulativeRequests}/{data.requestCap}</Tag><Tag>总输出上限 {data.budget.maxTotalTokens.toLocaleString()}</Tag></Space>
 <Typography.Paragraph>程序提供六个候选的第一手规则状态，模型自由选着并预测三手后的原目标数。8个已暴露母题、同一构造族；预算是可用上限，模型可以提前结束。预算和辅助条件不同于旧实验，不能用于总体棋力或严格因果排名。</Typography.Paragraph>
 <Alert type="info" message={`旧低预算批次已停止：${data.priorBudgetBatch.closed}份保存答案，${data.priorBudgetBatch.unknownProviderUsage}次中断用量未知；不重发、不混入新预算成绩。8个新配对不能满足预声明10完整配对门槛。`}/>
 <Table size="small" pagination={false} rowKey="conditionId" scroll={{x:750}} dataSource={data.conditions} columns={[{title:'母题',dataIndex:'motherId'},{title:'模型',dataIndex:'model'},{title:'选着分',render:(_:unknown,r:any)=>num(r.axes?.moveScore)},{title:'候选精确率%',render:(_:unknown,r:any)=>num(r.axes?.exactValueRate)},{title:'MAE',render:(_:unknown,r:any)=>num(r.axes?.valueMAE)},{title:'秒',render:(_:unknown,r:any)=>r.elapsedMs==null?'未测':(r.elapsedMs/1000).toFixed(1)}]}/>
 <Typography.Text type="secondary">供应商用量与估计分列。阿里KV精度未暴露，未请求精度变更；历史未知用量、套餐余额和实际账单未知保留。无购买、付费回退、自动重试或补提交。原目标仍未认证达成。</Typography.Text>
 </Space>}
 </Card>;
}
