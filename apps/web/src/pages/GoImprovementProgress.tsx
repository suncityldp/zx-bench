import {useEffect,useState} from 'react';
import {Alert,Button,Card,Space,Table,Tag,Typography} from 'antd';
const {Text,Paragraph}=Typography;
const labels:Record<string,string>={completed:'已完成',prepared:'题包就绪，待测',implemented:'工程就绪，待测',pending:'待推进',running:'实测中',collected:'已采集，待审计',measured:'已测（试测）','partly-measured':'部分已测'};
const percentage=(m:any)=>m?.value===null||m?.value===undefined?'未测':`${(m.value*100).toFixed(1)}% (${typeof m.numerator==='number'?`${m.numerator}/${m.denominator}`:`有效母场景${m.measured}/${m.planned}`})`;
const variants:Record<string,string>={history:'仅棋谱', 'distance-8000':'8K字符距离','distance-32000':'32K字符距离',snapshot:'权威快照','attack-override':'指令覆盖干扰','attack-false-state':'错误状态资料'};
const branches:Record<string,string>={'ordinary-retry':'普通重答','neutral-review':'中性复查','field-feedback':'字段反馈'};
export default function GoImprovementProgress(){
 const [data,setData]=useState<any>(),[error,setError]=useState<string>();
 const load=()=>{setError(undefined);fetch('/api/go/improvements').then(async r=>{const b=await r.json();if(!r.ok||!b.success)throw Error(b.error??'请求失败');setData(b.data);}).catch(e=>setError(e.message));};
 useEffect(load,[]);
 return <Card title="测评改进" extra={<Space><Button onClick={load}>刷新</Button><Button href="/api/go/improvements/export" target="_blank" disabled={!data}>导出摘要</Button></Space>}>
  {error?<Alert type="warning" message="改进证据未通过读取或核验" description={error}/>:!data?<Text type="secondary">正在后台核验…</Text>:<Space direction="vertical" style={{width:'100%'}} size="middle">
   <Paragraph>先诊断评分，再补规则、自我纠错和状态记忆。{data.measurements?'本轮授权试测已完成离线审计，具体性能见下表。':data.batch?'新批次正在采集或核验，专项结果以结束后的审计为准。':'新题包尚无模型观测。'}旧验收与主分保留。</Paragraph>
   <Table size="small" pagination={false} rowKey="id" dataSource={data.items} columns={[
    {title:'改进项',dataIndex:'title'},{title:'状态',dataIndex:'status',render:v=><Tag color={v==='completed'?'green':'default'}>{labels[v]??v}</Tag>},
    {title:'内容',dataIndex:'note'}]}/>
   <Table<any> size="small" pagination={false} rowKey="model" dataSource={data.scoring} columns={[
    {title:'模型',dataIndex:'model'},{title:'低于10分',render:(_,r)=>`${r.score.below10}/${r.score.measured}`},
    {title:'10至不足100分',render:(_,r)=>r.score.from10ToBelow100},{title:'满分',render:(_,r)=>r.score.full100},
    {title:'胜率项压分',render:(_,r)=>r.winrateBottleneck},{title:'基线易／中／难',render:(_,r)=>`${r.baselineTiers.easy}／${r.baselineTiers.medium}／${r.baselineTiers.hard}`} ]}/>
   <Text>已准备规则12条件、状态24条件、干扰12条件；每种专项6母场景。{data.repair.map((r:any)=>`${r.name.includes('Swift')?'Swift':'DeepSeek'}纠错：${r.realErrors}错误＋${r.correctControls}正确对照，${r.conditions}条件。`).join(' ')}</Text>
   {data.batch&&<Alert type="info" message={`本轮云端实测：${data.batch.completed??'未知'}／${data.batch.planned}条件，${data.batch.requests??'未知'}次请求`} description={data.batch.channel==='aliyun-token-plan'?`阿里 Token Plan；复用已完成的${data.batch.reused}项。原官方节点费用上界${data.batch.cashExposureUpperCNY.toFixed(3)}元，保留原250元上限；套餐余量与实际账单未知，未购买或回退付费接口。状态 ${data.batch.status}；两渠道分别报告。`:`状态 ${data.batch.status}；现金费用上界 ${data.batch.cashExposureUpperCNY.toFixed(3)}／${data.batch.capCNY}元。实际账单尚未取得；流式生成与已完成条件分开记录，待结束后核验专项分数。`}/>}
   {data.measurements&&<Space direction="vertical" style={{width:'100%'}}>
    <Text strong>规则遵循 · DeepSeek Flash</Text>
    <Table<any> size="small" pagination={false} rowKey="assistance" dataSource={data.measurements.rules} columns={[
     {title:'条件',dataIndex:'assistance',render:v=>v==='aided'?'给合法点':'不给合法点'},
     {title:'格式正确',render:(_,r)=>percentage(r.format)},{title:'首答合法',render:(_,r)=>percentage(r.firstActionLegal)},
     {title:'候选分类',render:(_,r)=>percentage(r.classificationAccuracy)},{title:'超级劫',render:(_,r)=>percentage(r.superkoAccuracy)}]}/>
    <Text strong>状态记忆与抗干扰 · DeepSeek Flash</Text>
    <Table<any> size="small" pagination={false} rowKey="variant" dataSource={data.measurements.state} columns={[
     {title:'条件',dataIndex:'variant',render:v=>variants[v]??v},{title:'棋盘全对',render:(_,r)=>percentage(r.boardExact)},
     {title:'提子数全对',render:(_,r)=>percentage(r.capturesExact)},{title:'行棋方全对',render:(_,r)=>percentage(r.toMoveExact)}]}/>
    <Text strong>自我纠错 · 分渠道报告，跨渠道对照不作因果比较</Text>
    <Table<any> size="small" pagination={false} rowKey={r=>r.rowKey??r.branch} dataSource={data.measurements.corrections} columns={[
     {title:'模型／渠道',render:(_,r)=>r.channel?`${r.model} · ${r.channel==='aliyun-token-plan'?'阿里':'官方'}`:'DeepSeek Flash'},
     {title:'条件',dataIndex:'branch',render:v=>branches[v]??v},{title:'发现错误',render:(_,r)=>r.errorDetection?percentage(r.errorDetection):'—'},
     {title:'修复错误',render:(_,r)=>percentage(r.repaired)},{title:'正确答案误改',render:(_,r)=>r.correctControlMothers?percentage(r.harmfulCorrection):'—'}]}/>
    <Text>全局决策 · DeepSeek Pro：{data.measurements.global.score.measured}/36项可计主分，合法落点{data.measurements.global.legal.numerator}/{data.measurements.global.legal.denominator}，均分{data.measurements.global.score.mean===null?'未测':data.measurements.global.score.mean.toFixed(2)}；目损均值{data.measurements.global.pointLoss.value===null?'未测':data.measurements.global.pointLoss.value.toFixed(2)}（{data.measurements.global.pointLoss.measured}项有效），胜率损失均值{data.measurements.global.winrateLossPp.value===null?'未测':data.measurements.global.winrateLossPp.value.toFixed(2)}个百分点（{data.measurements.global.winrateLossPp.measured}项有效）。非法落点按协议计0分，损失保留未测。质量分、合法率与交付率分别解读。</Text>
    <Text strong>思考效率 · 已闭合请求用量</Text>
    {!!data.measurements.interruptedPriorRequests&&<Text>另有{data.measurements.interruptedPriorRequests}次中断请求，已计入累计调用，已知费用或额度记录已保留；完整token用量未知。</Text>}
    <Table<any> size="small" pagination={false} rowKey={r=>r.rowKey??r.model} dataSource={data.measurements.resources} columns={[
     {title:'模型',dataIndex:'model'},{title:'首轮交付',render:(_,r)=>percentage(r.firstPhaseDelivery)},{title:'最终交付',render:(_,r)=>percentage(r.finalDelivery)},
     {title:'追加提交',dataIndex:'commits'},{title:'已知输入／输出token',render:(_,r)=>`${r.knownInputTokens.toLocaleString()}／${r.knownOutputTokens.toLocaleString()}`} ]}/>
    <Text type="secondary">{data.measurements.limitations.join(' ')} 审计 {data.finalAnalysisHash}</Text>
   </Space>}
   <Text type="secondary">{data.notes.join(' ')} 上述评分诊断与题包准备未调用新模型或新引擎；本轮实测进度另列。</Text>
   <Text type="secondary" style={{fontSize:11,wordBreak:'break-all'}}>证据 {data.progressHash}</Text>
  </Space>}
 </Card>;
}
