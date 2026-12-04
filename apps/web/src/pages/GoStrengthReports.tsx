import {useEffect,useState} from 'react';
import {Alert,Button,Card,Modal,Space,Table,Typography} from 'antd';
const n=(v:number|null|undefined)=>v==null?'缺测':v.toFixed(2);
const rules=(r:any)=>r.rulesetId==='gobench-tromp-taylor-v1'?'GoBench · TT · 贴7目':`面积规则 · 贴${r.komi??7.5}目`;
async function api(route:string){const r=await fetch(route),v=await r.json();if(!r.ok||!v.success)throw Error(v.error??'加载失败');return v.data;}
export default function GoStrengthReports(){
  const [data,setData]=useState<any>({sources:[],reports:[],incomplete:[],failed:[],quarantined:[]}),[report,setReport]=useState<any>(),[error,setError]=useState('');
  const refresh=async()=>{try{setData(await api('/api/go/strength'));setError('');}catch(e){setError((e as Error).message);}};
  useEffect(()=>{void refresh();},[]);
  return <Card title="棋力挑战 · 均衡局面" extra={<Button onClick={()=>void refresh()}>刷新</Button>}><Space direction="vertical" style={{width:'100%'}}>
    <Typography.Paragraph>从 KataGo 自弈及随机合法行棋历史取题，512／2048 visits 复核；排除胜率饱和及简单吃子即可高分的局面。新主分取胜率质量分与目数质量分的较低者。题目在模型作答前冻结，旧成绩保留。同一构造方法的不同对局有相关性，不能视为独立来源。GoBench 规则组采用 Tromp-Taylor、贴7目，与贴7.5目组分别报告；单步诊断分不是完整对局 Elo。</Typography.Paragraph>
    {error&&<Alert type="error" message={error}/>} {!!data.quarantined.length&&<Alert type="error" message={`证据隔离：${data.quarantined.join('、')}`}/>}
    {!!data.incomplete.length&&<Alert type="info" message={`生成或校准尚未完成：${data.incomplete.join('、')}`}/>}
    {!!data.failed.length&&<Alert type="warning" message={`未形成成绩，失败证据已保留：${data.failed.map((f:any)=>`${f.id}（${f.reason}）`).join('、')}`}/>}
    <Table<any> size="small" rowKey="id" dataSource={data.sources} pagination={false} columns={[
      {title:'冻结题源',dataIndex:'id'},{title:'规则',render:(_,r)=>rules(r)},{title:'构造方法',render:(_,r)=>r.constructionFamily==='tromp-taylor-stable-trajectory-v3'?'TT 稳定行棋／完整轨迹':r.constructionFamily==='tromp-taylor-seeded-trajectory-v2'?'TT 完整轨迹':r.constructionFamily==='tromp-taylor-controlled-selfplay-v1'?'TT 自弈／应手变化':r.constructionFamily==='seeded-uniform-legal-history-v1'?'随机合法行棋':r.constructionFamily==='mixed-search-controlled-counterplay-v1'?'混合搜索／应手变化':'受控开局自弈'},
      {title:'合格题数',dataIndex:'tasks'},{title:'不同生成轨迹',dataIndex:'gameHistories'},
      {title:'行棋方覆盖',render:(_,r)=>r.colorCoverage?.map((c:string)=>c==='B'?'黑':'白').join(' / ')??'—'},
      {title:'参考搜索',render:(_,r)=>r.searchVisits.join(' / ')},{title:'简单策略最高允许分',dataIndex:'baselineScoreCeiling'},
      {title:'本轮实际搜索 / 查询',render:(_,r)=>r.cacheStats?`${r.cacheStats.physicalCalls} / ${r.cacheStats.requests}`:'—'}]}/>
    <Table<any> size="small" rowKey="id" dataSource={data.reports} pagination={false} onRow={r=>({onClick:()=>{void api(`/api/go/strength/${r.id}`).then(setReport).catch(e=>setError(e.message));},style:{cursor:'pointer'}})} columns={[
      {title:'校准批次',dataIndex:'id'},{title:'模型',dataIndex:'model'},{title:'规则',render:(_,r)=>rules(r)},{title:'平均主分',render:(_,r)=>n(r.score)},
      {title:'题源使用',render:(_,r)=>r.blindBeforeThisRun===false?'开发对照 · 已曝光题源':'首次固定校准'},
      {title:'每轮输出上限 / 调用',render:(_,r)=>`${r.maxOutputTokens??'未知'} / ${r.calls??'未知'}`},
      {title:'重启 / 局面压缩',render:(_,r)=>`${r.restarts??0} / ${r.compactions??0}`},
      {title:'各题主分',render:(_,r)=>r.scores.map((s:any)=>n(s.score)).join(' / ')},{title:'不同生成轨迹',dataIndex:'gameHistories'}]}/>
    <Modal open={!!report} onCancel={()=>setReport(undefined)} title="棋力挑战结果" width={1000} footer={report&&<Button onClick={()=>{const {id,...frozen}=report,url=URL.createObjectURL(new Blob([JSON.stringify(frozen)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download=`${id}.json`;a.click();URL.revokeObjectURL(url);}}>导出完整证据</Button>}>
      {report&&<><Table<any> size="small" rowKey="id" pagination={false} dataSource={report.results} columns={[
        {title:'题目',dataIndex:'id'},{title:'主分',render:(_,r)=>n(r.grade.score)},{title:'胜率损失（百分点）',render:(_,r)=>n(r.grade.winrateLossPp)},
        {title:'目数损失',render:(_,r)=>n(r.grade.pointLoss)},{title:'状态',render:(_,r)=>r.grade.reason},
        {title:'输出 token',render:(_,r)=>r.output?.usage?.outputTokens??'未知'}]}/>
        {!!report.attempts?.length&&<Typography.Paragraph>资源对照保留原始缺测，每轮思考分别留证。已完成 {report.calls} 次调用；重启 {report.restarts} 次，局面压缩 {report.compactions} 次。该结果属于已曝光题源的开发对照。</Typography.Paragraph>}
        <pre style={{whiteSpace:'pre-wrap',maxHeight:400,overflow:'auto'}}>{JSON.stringify({plan:report.plan,results:report.results.map((r:any)=>({id:r.id,output:r.output,grade:r.grade})),attempts:report.attempts},null,2)}</pre></>}
    </Modal>
  </Space></Card>;
}
