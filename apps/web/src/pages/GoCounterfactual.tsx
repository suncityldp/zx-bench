import GoLineWitness from './GoLineWitness';
import GoTargetTopology from './GoTargetTopology';
import {useEffect,useState} from 'react';
import {Alert,Button,Card,Space,Table,Typography} from 'antd';
import GoDepthDiagnostic from './GoDepthDiagnostic';
import GoTransitionDiagnostic from './GoTransitionDiagnostic';
import GoPatchDiagnostic from './GoPatchDiagnostic';
import GoAssistedPlanning from './GoAssistedPlanning';
import GoAdditionalCapture from './GoAdditionalCapture';
const {Paragraph,Text}=Typography;
const number=(v:number|null|undefined,d=1)=>v==null?'未测':v.toLocaleString('zh-CN',{maximumFractionDigits:d});
export default function GoCounterfactual(){
 return <Space direction="vertical" style={{width:'100%'}}><GoLineWitness/><GoTargetTopology/><GoAdditionalCapture/><GoAssistedPlanning/><GoPatchDiagnostic/><GoTransitionDiagnostic/><GoDepthDiagnostic aligned/><GoDepthDiagnostic/><CounterfactualStudy schema/><CounterfactualStudy/></Space>;
}
function CounterfactualStudy({schema=false}:{schema?:boolean}){
 const [data,setData]=useState<any>(),[error,setError]=useState<string>();
 const endpoint=schema?'/api/go/counterfactual-schema':'/api/go/counterfactual';
 const load=()=>{setError(undefined);fetch(endpoint).then(async r=>{const x=await r.json();if(!r.ok||!x.success)throw Error(x.error??'读取失败');setData(x.data);}).catch(e=>setError(e.message));};useEffect(load,[endpoint]);
 const m=data?.measurements;
 return <Card title={schema?'候选着后果预测：JSON Schema辅助协议':'候选着后果预测：开发校准与冻结确认'} extra={<Space><Button onClick={load}>刷新</Button><Button href={endpoint+'/export'} target="_blank" disabled={!data}>导出摘要</Button></Space>}>
  {error?<Alert type="warning" message="后果预测结果暂未通过核验" description={error}/>:!data?<Text>正在读取实测证据…</Text>:<Space direction="vertical" style={{width:'100%'}}>
   <Alert type={data.status==='service-failed'?'error':data.status.includes('pilot-stopped')?'warning':'info'} message={data.status==='collecting'?(schema?'正在采集：首对有效JSON后继续余9对':'正在采集：先4道开发题，门槛通过后10道确认题'):data.status==='format-pilot-stopped'?'首对格式门槛未通过，余18次未发':data.status==='pilot-stopped'?'开发门槛未通过，确认请求未发出':data.status==='service-failed'?'采集发生故障，未自动重试':'本轮采集与审计已闭合'} description={`完成${data.completed}/${data.plannedRequests}条件，实际发出${data.issuedRequests}次，累计${data.cumulativeRequests}/${data.requestCap}；最多同时2条请求。`}/>
   {schema&&<Paragraph>本轮以供应商JSON Schema辅助格式，未提供正确目标数或合法着法枚举。首对门槛只检查完整有效JSON，不按模型得分选题。V17失败门槛与缺测保留，格式辅助结果单独报告。</Paragraph>}
   <Paragraph>预测多个候选第一手在对手最强反制、己方最佳续着后的目标提子数。后果预测准确率、选着质量与格式分列。单一合法随机快照构造来源；10个确认母题与候选着不能当作更多独立样本，也不能换算总体棋力。</Paragraph>
   {!m?<Text type="secondary">真实退出和证据闭合前不显示最终分数。</Text>:<>
    <Paragraph>{schema?'首对格式门槛':'开发门槛'}：{Object.entries(m.pilotDecision.checks).map(([k,v])=>`${({allFourPairsMeasured:'4配对完整',nonFloor:'低分聚集',nonCeiling:'满分聚集',bothCompleted:'两条请求完整闭合',bothValidJSON:'两条有效JSON'} as Record<string,string>)[k]}${v?'通过':'未通过'}`).join('；')}。实际整批用时{number(m.actualWallMs/60000)}分钟；各请求用时合计{number(m.sumRequestElapsedMs/60000)}分钟，包含并行重叠。</Paragraph>
    <Table<any> rowKey="conditionId" size="small" pagination={false} scroll={{x:920}} dataSource={m.results} columns={[{title:'任务',dataIndex:'taskId'},{title:'阶段',dataIndex:'split',render:v=>v==='development'?'开发':'确认'},{title:'模型',dataIndex:'model'},{title:'后果预测准确率（%）',render:(_,x)=>number(x.axes.exactValueRate)},{title:'目标数平均绝对误差',render:(_,x)=>number(x.axes.valueMAE,2)},{title:'选着质量',render:(_,x)=>number(x.axes.moveScore)},{title:'格式',render:(_,x)=>x.axes.formatCompliant==null?'未测':x.axes.formatCompliant?'合规':'不合规'},{title:'秒',dataIndex:'elapsedMs',render:v=>number(v/1000)}]}/>
    <Text type="secondary">缺测保留未测；供应商输入/输出与估计分列，旧未知用量保留。原全局区分度目标未据此标为达成。摘要证据 {m.summaryHash}</Text>
   </>}
  </Space>}
 </Card>;
}
