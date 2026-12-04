import {useEffect,useState} from 'react';
import {Alert,Button,Card,Descriptions,Select,Space,Table,Tag,Typography} from 'antd';
const format=(v:number|null,kind:string)=>v===null?'未测':kind==='tokens'?v.toLocaleString('zh-CN'):kind==='brier'?v.toFixed(4):kind==='ratio'?(v*100).toFixed(2)+'%':v.toFixed(2);
const evidenceColor:Record<string,string>={measured:'blue',observation:'gold',unmeasured:'default'};
export default function GoCapabilityProfile(){
 const [data,setData]=useState<any>(),[error,setError]=useState(''),[group,setGroup]=useState('all');
 const load=async()=>{try{const r=await fetch('/api/go/capabilities'),j=await r.json();if(!r.ok||!j.success)throw Error(j.error??'读取失败');setData(j.data);setError('');}catch(e){setError((e as Error).message);}};
 useEffect(()=>{void load();},[]);
 const download=async()=>{try{const r=await fetch('/api/go/capabilities/export');if(!r.ok)throw Error('证据检查未通过，不能导出');const j=await r.json();if(!j.success)throw Error(j.error);const u=URL.createObjectURL(new Blob([JSON.stringify(j.data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=u;a.download='go-model-capabilities-v1.json';a.click();URL.revokeObjectURL(u);}catch(e){setError((e as Error).message);}};
 return <Card title="模型能力" extra={<Space wrap><Button onClick={()=>void load()}>刷新</Button><Button disabled={!data||!!error} onClick={()=>void download()}>导出能力报告</Button></Space>}>
  <Space direction="vertical" style={{width:'100%'}}>
   <Typography.Paragraph>8个核心维度与2个扩展维度分别描述模型的状态维护、推演、决策、可靠性与适应能力。评分、接受率、置信度误差和资源用量分别解读；缺测显示“未测”，不合成智能总分。</Typography.Paragraph>
   {error&&<Alert type="error" message="维度证据读取失败" description={error}/>}
   {!!data?.evidenceIssues?.length&&<Alert type="warning" message="部分专项证据不可用，相关指标保持未测" description={data.evidenceIssues.join('、')}/>}
   {data&&<><Typography.Paragraph type="secondary">{data.modelScope.swift}；{data.modelScope.deepseek}。结果限于本次部署与样本，不提供正式Elo或一般任务迁移结论。</Typography.Paragraph>
    <Select aria-label="筛选性能维度" value={group} onChange={setGroup} style={{width:200}} options={[{value:'all',label:'全部10个维度'},{value:'core',label:'8个核心维度'},{value:'extended',label:'2个扩展维度'}]}/>
    <Table<any> rowKey="id" size="small" pagination={false} scroll={{x:920}} dataSource={data.dimensions.filter((r:any)=>group==='all'||r.group===group)} columns={[
     {title:'性能维度',dataIndex:'title',width:180,render:(v,r)=><><div>{v}</div><Typography.Text type="secondary">{r.group==='core'?'核心':'扩展'}</Typography.Text></>},
     {title:'证据状态',width:180,render:(_,r)=><Tag color={evidenceColor[r.status]} style={{whiteSpace:'normal'}}>{r.statusLabel}</Tag>},
     {title:'实测表现及含义',dataIndex:'finding'},
     {title:'结论边界',dataIndex:'limits',width:320}
    ]} expandable={{expandedRowRender:(r:any)=><Space direction="vertical" style={{width:'100%'}}>
     <Typography.Paragraph>{r.definition}</Typography.Paragraph>
     <Table<any> rowKey="id" size="small" pagination={false} scroll={{x:820}} dataSource={r.metrics} columns={[
      {title:'指标',dataIndex:'label'},{title:'单位',dataIndex:'unit'},
      {title:'Swift 1.5',render:(_,m)=>format(m.swift,m.format)},
      {title:'DeepSeek Flash',render:(_,m)=>format(m.deepseek,m.format)},
      {title:'样本／辅助条件',render:(_,m)=><>{m.sample}{m.note&&<div><Typography.Text type="secondary">{m.note}</Typography.Text></div>}</>}
     ]}/>
     <Descriptions size="small" column={1} items={[{key:'next',label:'尚需证据',children:r.nextEvidence}]}/>
    </Space>}}/>
    <Typography.Paragraph type="secondary">{data.limits.join(' ')} 分析哈希 {data.analysisHash}；维度报告哈希 {data.profileHash}。</Typography.Paragraph>
   </>}
  </Space>
 </Card>;
}
