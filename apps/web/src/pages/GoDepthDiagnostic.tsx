import {useEffect,useState} from 'react';import {Alert,Button,Card,Space,Table,Typography} from 'antd';
const {Paragraph,Text}=Typography,number=(v:number|null|undefined)=>v==null?'未测':v.toLocaleString('zh-CN',{maximumFractionDigits:1}),correct=(v:boolean|null|undefined)=>v==null?'未测':v?'正确':'错误';
export default function GoDepthDiagnostic({aligned=false}:{aligned?:boolean}){
 const [data,setData]=useState<any>(),[error,setError]=useState<string>(),endpoint=aligned?'/api/go/depth-aligned':'/api/go/depth-diagnostic';
 const load=()=>{setError(undefined);fetch(endpoint).then(async r=>{const x=await r.json();if(!r.ok||!x.success)throw Error(x.error??'读取失败');setData(x.data);}).catch(e=>setError(e.message));};useEffect(load,[]);const m=data?.measurements;
 return <Card title={aligned?'系统提示修正后的四次开发复测':'单候选一手与三手预测：开发诊断（系统提示存在字段冲突）'} extra={<Space><Button onClick={load}>刷新</Button><Button href={endpoint+'/export'} target="_blank" disabled={!data}>导出摘要</Button></Space>}>
  {error?<Alert type="warning" message="单候选诊断暂未通过核验" description={error}/>:!data?<Text>正在读取实测证据…</Text>:<Space direction="vertical" style={{width:'100%'}}>
   <Alert type={data.status==='service-failed'?'error':'info'} message={data.status==='collecting'?'正在采集4个已授权条件':data.status==='service-failed'?'采集发生故障，未自动重试':'4次诊断的实际采集与审计已闭合'} description={`完成${data.completed}/${data.plannedRequests}，实际发出${data.issuedRequests}次，累计${data.cumulativeRequests}/${data.requestCap}；最多同时2条请求。`}/>
   <Paragraph>{aligned?'本次仅修正系统提示，使系统、用户提示与JSON结构的one_ply/three_ply字段一致；同两个母题的用户提示、生成参数与评分保持。':'这批历史请求的系统提示仍要求move/values，与用户提示及JSON结构冲突，原答案和成绩保留，不能作为提示一致的实验。'}每个局面固定一个候选，分别预测一手已吃原目标数和三手最强反制后的累计目标数。两母题以前已公开并测试，仅用于开发诊断；不是独立确认或总体棋力测量。JSON结构由供应商辅助。</Paragraph>
   {!m?<Text type="secondary">实际退出与证据闭合前不显示最终结果。</Text>:<>
    <Paragraph>实际整批{number(m.actualWallMs/60000)}分钟；请求用时合计{number(m.sumRequestElapsedMs/60000)}分钟，包含并行重叠。一手与三手结果分别计分，缺测保持未测。</Paragraph>
    <Table<any> size="small" rowKey="conditionId" pagination={false} scroll={{x:720}} dataSource={m.results} columns={[{title:'母题',dataIndex:'motherId'},{title:'模型',dataIndex:'model'},{title:'一手预测',render:(_,r)=>correct(r.axes.onePlyExact)},{title:'三手预测',render:(_,r)=>correct(r.axes.threePlyExact)},{title:'一手误差',render:(_,r)=>number(r.axes.onePlyError)},{title:'三手误差',render:(_,r)=>number(r.axes.threePlyError)},{title:'辅助格式',render:(_,r)=>r.axes.formatCompliant==null?'未测':r.axes.formatCompliant?'合规':'不合规'},{title:'秒',dataIndex:'elapsedMs',render:v=>number(v/1000)}]}/>
    <Text type="secondary">只有2个母题，不能据此确定预算或Schema的原因，或证明原十配对区分度目标。审计摘要 {m.summaryHash}</Text>
   </>}
  </Space>}
 </Card>;
}
