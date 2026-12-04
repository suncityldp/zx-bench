import {useEffect,useState} from 'react';
import {Alert,Button,Card,Space,Table,Typography} from 'antd';
const {Paragraph,Text}=Typography;
const number=(v:number|null|undefined,d=2)=>v==null?'未测':v.toLocaleString('zh-CN',{maximumFractionDigits:d});
export default function GoTacticalCalibration(){
 const [data,setData]=useState<any>(),[error,setError]=useState<string>();
 const load=()=>{setError(undefined);fetch('/api/go/tactical').then(async r=>{const x=await r.json();if(!r.ok||!x.success)throw Error(x.error??'读取失败');setData(x.data);}).catch(e=>setError(e.message));};useEffect(load,[]);
 const a=data?.measurements;
 return <Card title="局部战术：小批难度校准" extra={<Space><Button onClick={load}>刷新</Button><Button href="/api/go/tactical/export" target="_blank" disabled={!data}>导出摘要</Button></Space>}>
  {error?<Alert type="warning" message="战术诊断未通过核验" description={error}/>:!data?<Text>正在读取实测证据…</Text>:<Space direction="vertical" style={{width:'100%'}}>
   <Alert type={data.status==='service-failed'?'error':data.status==='pilot-stopped'?'warning':'info'} message={data.status==='collecting'?'正在采集格式修正后的4题对照':data.status==='pilot-stopped'?'小批结果不满足扩大门槛，已停止后续请求':'小批对照已闭合'} description={`实际完成${data.completed}/8条件，本批新增${data.issuedRequests}请求，累计${data.cumulativeRequests}/${data.requestCap}；新增KataGo调用0。`}/>
   <Paragraph>人工构造的相关开发题，穷举验证指定棋子在1或3手内的吃子或保留数量。本批只测4题×2模型，不自动扩大。着法质量与格式合规分开；无有效JSON着法保持未测。这里的战术分与历史全局目损分独立，不据此宣称总体棋力或原区分度目标达成。</Paragraph>
   <Alert type="warning" message="原格式诊断已人工停止，原成绩保留" description={`上一批${data.previousStudy?.completed??0}条件正常返回，部分正确着法因格式错误得0分，该分差不能证明战术区分度；累计请求包含上一批。`}/>
   {!a?<Text type="secondary">真实退出、原始答案、证明、请求账链和审计闭合前不显示最终分数。</Text>:<>
    <Table<any> rowKey={x=>x.taskId+x.model} size="small" pagination={false} dataSource={a.results} columns={[{title:'任务',dataIndex:'taskId'},{title:'模型',dataIndex:'model'},{title:'着法质量',dataIndex:'actionScore',render:v=>number(v)},{title:'格式合规',dataIndex:'formatCompliant',render:v=>v==null?'未测':v?'合规':'不合规'},{title:'严格合成分',dataIndex:'strictScore',render:v=>number(v)},{title:'用时（秒）',dataIndex:'elapsedMs',render:v=>number(v/1000,1)}]}/>
    <Paragraph>完整先测配对{a.pilotDecision.completePairs}/4；平均条件用时{number(a.pilotDecision.meanLatencyMs/1000,1)}秒。描述性检查：{Object.entries(a.pilotDecision.checks).map(([k,v])=>`${({completePairs:'配对齐全',nonFloor:'低分聚集',nonCeiling:'满分聚集',separation:'模型差异',efficient:'效率'} as Record<string,string>)[k]}${v?'通过':'未通过'}`).join('；')}。不自动扩大。</Paragraph>
    <Text type="secondary">套餐余额与实际账单未知；历史中断的未知用量继续保留。摘要证据 {a.summaryHash}</Text>
   </>}
  </Space>}
 </Card>;
}
