import {useEffect,useState} from 'react';
import {Alert,Button,Card,Modal,Space,Table,Typography} from 'antd';
const n=(v:any)=>v==null?'缺测':Number(v).toFixed(2);
async function api(route:string){const r=await fetch(route),v=await r.json();if(!r.ok||!v.success)throw Error(v.error??'读取失败');return v.data;}
export default function GoRenewalReports(){const [data,setData]=useState<any>({sources:[],reports:[],active:[],failed:[],quarantined:[]}),[report,setReport]=useState<any>(),[error,setError]=useState('');
 const refresh=async()=>{try{setData(await api('/api/go/renewal'));setError('');}catch(e){setError((e as Error).message);}};useEffect(()=>{void refresh();},[]);
 return <Card title="前瞻替换题包 · 精确目标与计划对照" extra={<Button onClick={()=>void refresh()}>刷新</Button>}><Space direction="vertical" style={{width:'100%'}}>
  <Typography.Paragraph>新版按原30题规模重新建立可核验诊断：状态、有限目标取舍、对抗决策、给定计划修复、受损后续决策各6个母场景，共42个条件。主依据为精确规则与三手内原目标棋子数量，全部合法对手应手由证书覆盖。它不测整盘胜负或长期规划；旧引擎题包的13个隔离记录仍保留。</Typography.Paragraph>
  <Typography.Paragraph>计划修复采用相同目标和原计划下的匹配、扰动、策略保持对照。续着质量、状态报告、计划判断和改善分别展示，不混成一个总分。给定计划来自参考构造，不是模型自身先前错误。验证题来自单独的受损前缀构造方法，不由不同随机种子宣称统计独立。</Typography.Paragraph>
  {error&&<Alert type="error" message={error}/>} {!!data.quarantined.length&&<Alert type="error" message={`证据隔离：${data.quarantined.join('、')}`}/>}
  {!!data.failed.length&&<Alert type="warning" message={`未完成构造保留：${data.failed.map((e:any)=>`${e.id}（${e.reason}）`).join('、')}`}/>}
  <Table<any> size="small" rowKey="id" pagination={false} dataSource={data.sources} columns={[{title:'题包',dataIndex:'id'},{title:'已核验母场景',dataIndex:'qualified'},{title:'条件',dataIndex:'conditions'},{title:'验证母场景',dataIndex:'validationMothers'},{title:'来源分组',dataIndex:'sourceFamilies'}]}/>
  {data.active.map((e:any)=><Alert key={e.id} type="info" message={`${e.id}：${e.progress?.id??'准备中'}`} description={e.progress?.progress?`思考字符 ${e.progress.progress.reasoningChars}，答案字符 ${e.progress.progress.answerChars}；最近生成 ${e.progress.progress.lastGeneratedAt??'尚未开始'}。字符数不是token用量。`:undefined}/>)}
  <Table<any> size="small" rowKey="id" pagination={false} dataSource={data.reports} onRow={r=>({onClick:()=>{void api('/api/go/renewal/'+r.id).then(setReport).catch(e=>setError(e.message));},style:{cursor:'pointer'}})} columns={[{title:'校准报告',dataIndex:'id'},{title:'模型',dataIndex:'model'},{title:'实际请求',dataIndex:'calls'},{title:'各条件分数',render:(_,r)=>r.results.map((x:any)=>n(x.grade.score)).join(' / ')}]}/>
  <Modal open={!!report} onCancel={()=>setReport(undefined)} title="精确目标校准证据" width={1100} footer={report&&<Button onClick={()=>{const {id,...r}=report,url=URL.createObjectURL(new Blob([JSON.stringify(r)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download=id+'.json';a.click();URL.revokeObjectURL(url);}}>导出全部证据</Button>}>
   {report&&<><Table<any> size="small" rowKey="id" pagination={false} dataSource={report.results} columns={[{title:'条件',dataIndex:'condition'},{title:'续着／目标主分',render:(_,r)=>n(r.grade.score)},{title:'状态报告',render:(_,r)=>n(r.grade.diagnostics?.stateTracking.score)},{title:'计划判断',render:(_,r)=>n(r.grade.diagnostics?.planAssessment.score)},{title:'改善',render:(_,r)=>n(r.grade.diagnostics?.repairGain.score)},{title:'状态',render:(_,r)=>r.grade.reason},{title:'尝试',render:(_,r)=>r.attempts.length},{title:'输出token',render:(_,r)=>r.output?.usage?.outputTokens??'未知'}]}/>
   <pre style={{whiteSpace:'pre-wrap',maxHeight:400,overflow:'auto'}}>{JSON.stringify({plan:report.plan,results:report.results},null,2)}</pre></>}
  </Modal>
 </Space></Card>;
}
