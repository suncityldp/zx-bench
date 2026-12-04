import {useEffect,useState} from 'react';
import {Alert,Button,Card,Space,Table,Typography} from 'antd';
const {Text,Paragraph}=Typography;
const modelName=(id:string)=>id==='qwen3.8-flash'?'Qwen Flash':'Qwen Max';
const value=(n:number|null|undefined,digits=2)=>n==null?'未测':n.toLocaleString('zh-CN',{maximumFractionDigits:digits});
const states:Record<string,string>={prepared:'准备完成',collecting:'正在采集','collection-completed':'采集完成，待评分',grading:'正在评分','audit-pending':'等待退出核验',audited:'审计完成',failed:'采集或审计中止',unmeasured:'未测'};
export default function GoQwenComparison(){
 const [data,setData]=useState<any>(),[error,setError]=useState<string>();
 const load=()=>{setError(undefined);fetch('/api/go/qwen').then(async response=>{const body=await response.json();if(!response.ok||!body.success)throw Error(body.error??'读取失败');setData(body.data);}).catch(e=>setError(e.message));};
 useEffect(load,[]);
 const rows=data?.measurements?.strata??[];
 return <Card title="Qwen同题对照" extra={<Space wrap><Button onClick={load}>刷新</Button><Button href="/api/go/qwen/export" target="_blank" disabled={!data}>导出摘要</Button></Space>}>
  {error?<Alert type="warning" message="Qwen证据未通过核验" description={error}/>:!data?<Text type="secondary">正在读取进度…</Text>:<Space direction="vertical" size="middle" style={{width:'100%'}}>
   <Alert type={data.status==='failed'?'warning':'info'} message={`${states[data.status]??'待核验'} · ${data.completed}/${data.planned}项`} description={`Flash与Max各36项；累计${data.cumulativeRequests??'未知'}次实际请求，最多210次／250元。套餐余额与实际账单未知。${data.failure?'故障已留证，未自动重试。':''}`}/>
   {!data.measurements?<Paragraph>最终分数将在采集、双搜索评分和退出审计全部通过后显示。已发生的中断或截断保留为缺测，不算负局。</Paragraph>:<>
    <Text strong>全局决策与规则遵循</Text>
    <Table<any> size="small" scroll={{x:670}} pagination={false} rowKey="model" dataSource={rows} columns={[
     {title:'模型',dataIndex:'model',render:modelName},{title:'收到答案',render:(_,r)=>`${r.delivered}/${r.conditions}`},
     {title:'合法／非法',render:(_,r)=>`${r.legal}／${r.illegal}`},{title:'缺测',dataIndex:'missing'},
     {title:'有效质量均分',dataIndex:'meanScore',render:n=>value(n)},{title:'可评分项',render:(_,r)=>`${r.measured}/${r.conditions}`} ]}/>
    <Paragraph>质量分为0–100的损失映射分，依据512／2048搜索核验；不是答对率。非法落点按协议计0分，中断、输出截断及稳定性未通过的质量分保留未测。这里只测同题全局决策与合法性，不代表完整规则专项或总体智能。</Paragraph>
    <Text strong>思考效率与资源</Text>
    <Table<any> size="small" scroll={{x:940}} pagination={false} rowKey="model" dataSource={rows} columns={[
     {title:'模型',dataIndex:'model',render:modelName},{title:'实际请求／补提交',render:(_,r)=>`${r.actualRequests}／${r.commits}`},
     {title:'供应商输入／输出token',render:(_,r)=>`${value(r.providerInput,0)}／${value(r.providerOutput,0)}`},
     {title:'估算输出token',dataIndex:'estimatedOutput',render:n=>value(n,0)},
     {title:'实测用量未知请求',dataIndex:'unknownProviderUsageRequests'},
     {title:'平均／最长分钟',render:(_,r)=>`${value(r.meanLatencyMs/60000,1)}／${value(r.maximumLatencyMs/60000,1)}`} ]}/>
    <Paragraph>输出token已包含思考用量，不重复相加。字符估算不等于供应商账单；估算输入为0也不能解释为真实零输入。原DeepSeek另有两次中断，完整用量未知。时间包含服务和采集开销。</Paragraph>
    <Text type="secondary" style={{wordBreak:'break-all'}}>审计证据 {data.measurements.summaryHash}</Text>
   </>}
   <Text type="secondary">{data.notes?.join(' ')}</Text>
  </Space>}
 </Card>;
}
