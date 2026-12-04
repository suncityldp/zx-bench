import {useEffect,useState} from 'react';
import {Alert,Button,Card,Space,Table,Typography} from 'antd';
const {Text,Paragraph}=Typography;
const value=(n:number|null|undefined,digits=2)=>n==null?'未测':n.toLocaleString('zh-CN',{maximumFractionDigits:digits});
const percent=(n:number|null|undefined)=>n==null?'未测':`${value(n*100,1)}%`;
const modelName=(id:string)=>id==='qwen3.8-flash'?'Qwen Flash':'Qwen Max';
const states:Record<string,string>={'source-screening':'正在筛选补充题','waiting-for-v2-reference-exit':'等待前轮源筛选退出','source-frozen':'题包已核验','source-quota-unfilled':'候选筛完，合格题不足','waiting-for-frozen-source':'等待题包核验',prepared:'准备完成',collecting:'正在同题采集',grading:'正在评分','audit-pending':'等待退出核验','analysis-pending':'等待独立分析',audited:'对照分析完成',failed:'流程中止，证据已保留',unmeasured:'未测'};
export default function GoMediumComparison(){
 const [data,setData]=useState<any>(),[error,setError]=useState<string>();
 const load=()=>{setError(undefined);fetch('/api/go/medium').then(async r=>{const body=await r.json();if(!r.ok||!body.success)throw Error(body.error??'读取失败');setData(body.data);}).catch(e=>setError(e.message));};
 useEffect(load,[]);
 const a=data?.measurements,rows=a?.strata??[];
 return <Card title="中等难度补充与模型区分度" extra={<Space wrap><Button onClick={load}>刷新</Button><Button href="/api/go/medium/export" target="_blank" disabled={!data}>导出摘要</Button></Space>}>
  {error?<Alert type="warning" message="补充题证据未通过核验" description={error}/>:!data?<Text type="secondary">正在读取进度…</Text>:<Space direction="vertical" size="middle" style={{width:'100%'}}>
   <Alert type={data.status==='failed'||data.status==='source-quota-unfilled'?'warning':'info'} message={states[data.status]??'待核验'} description={`筛选记录：${data.sourceScreen.qualified}/${data.sourceScreen.target}题，人类来源${data.sourceScreen.counts.human}题／自博弈${data.sourceScreen.counts.selfplay}题；已排除${data.sourceScreen.rejected}个候选。模型条件${data.completed}/${data.planned}，新增${data.newRequests}次请求，累计${data.cumulativeRequests}/${data.requestCap}次。`}/>
   <Paragraph>保留原36题及30道难题。补充题先以参考搜索核验中间得分和稳定性，目标14题；新题的“中等”采用得分校准定义，与原目损难度1易／5中／30难分开统计。模型区分度由实际同题结果检验。</Paragraph>
   {data.supplementLegacyTiers&&<Paragraph>新增题按旧目损分档为{data.supplementLegacyTiers.easy}易／{data.supplementLegacyTiers.medium}中／{data.supplementLegacyTiers.hard}难。稳定中间分数动作提供参考校准机会；当前不能据此认为旧难度分档已补足或模型作答难度已下降。</Paragraph>}
   {!a?<Text type="secondary">模型分数和区分度尚未测得，待采集、双搜索评分、真实退出审计及独立分析通过后显示。</Text>:<>
    <Alert type={a.observedCriteriaMet?'success':'warning'} message={a.observedCriteriaMet?'本补充题达到预先声明的描述性目标':'本补充题未全部达到预先声明的描述性目标'} description="检查至少10个完整配对、两模型低于10分比例各降低10个百分点、各满分率不超过75%、配对差至少10分的比例提高10个百分点。新旧题非同期，结果不支持因果结论。"/>
    <Table<any> rowKey="model" size="small" pagination={false} scroll={{x:900}} dataSource={rows} columns={[
     {title:'模型',dataIndex:'model',render:modelName},{title:'可评分／缺测',render:(_,r)=>`${r.score.measured}/14 · ${r.score.missing}缺测`},
     {title:'低于10分：新题／原题',render:(_,r)=>`${percent(r.score.below10Rate)}／${percent(r.historicalOriginal36.below10Rate)}`},
     {title:'新题中位数／四分位距',render:(_,r)=>`${value(r.score.median)}／${value(r.score.iqr)}`},{title:'满分数',render:(_,r)=>r.score.full100},
     {title:'平均目损／胜率损失',render:(_,r)=>`${value(r.meanPointLoss)}目／${value(r.meanWinrateLossPp)}百分点`} ]}/>
    <Paragraph>{a.pairedMeasured}/14完整配对；Max−Flash均差{value(a.meanMaxMinusFlash)}，平均绝对差{value(a.meanAbsoluteGap)}，平局{a.tied}。缺测排除于有效分母，非法回答按协议计0分。主分仍是原损失映射分。</Paragraph>
    <Table<any> rowKey="model" size="small" pagination={false} scroll={{x:820}} dataSource={rows} columns={[
     {title:'模型',dataIndex:'model',render:modelName},{title:'新增实际请求',render:(_,r)=>r.resources.issuedRequests},{title:'供应商输入／输出token',render:(_,r)=>`${value(r.resources.providerInput,0)}／${value(r.resources.providerOutput,0)}`},
     {title:'估算输出token',render:(_,r)=>value(r.resources.estimatedOutput,0)},{title:'完整用量未知',render:(_,r)=>r.resources.unknownProviderUsage},{title:'平均分钟',dataIndex:'meanMinutes',render:n=>value(n,1)} ]}/>
    <Text type="secondary" style={{wordBreak:'break-all'}}>独立分析证据 {a.analysisHash}</Text>
   </>}
   <Text type="secondary">{data.notes?.join(' ')} 原250元上限保留，套餐余额与实际账单未知。</Text>
  </Space>}
 </Card>;
}
