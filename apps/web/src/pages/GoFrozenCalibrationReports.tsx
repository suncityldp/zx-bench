import {useEffect,useState} from 'react';
import {Alert,Button,Card,Modal,Space,Table,Typography} from 'antd';
const n=(v:number|null|undefined)=>v==null?'缺测':v.toFixed(2);
async function api(route:string){const r=await fetch(route),v=await r.json();if(!r.ok||!v.success)throw Error(v.error??'加载失败');return v.data;}
export default function GoFrozenCalibrationReports(){
  const [rows,setRows]=useState<any[]>([]),[report,setReport]=useState<any>(),[error,setError]=useState(''),[incomplete,setIncomplete]=useState<string[]>([]);
  const refresh=async()=>{try{const v=await api('/api/go/calibrations');setRows(v.reports);setIncomplete(v.incomplete);setError(v.quarantined.length?`证据隔离：${v.quarantined.join('、')}`:'');}catch(e){setError((e as Error).message);}};
  useEffect(()=>{void refresh();},[]);
  return <Card title="固定题源 · 修复与留出校准" extra={<Button onClick={()=>void refresh()}>刷新</Button>}><Space direction="vertical" style={{width:'100%'}}>
    <Typography.Paragraph>题目在模型输出前固定，不按成绩重选。每组两题共用一个母局面，不算两个独立样本；留出题首次作答后已消耗，不能再次声称未曝光盲测。</Typography.Paragraph>
    {error&&<Alert type="error" message={error}/>} {!!incomplete.length&&<Alert type="info" message={`尚未完成，暂不显示成绩：${incomplete.join('、')}`}/>}
    <Table<any> rowKey="id" size="small" dataSource={rows} pagination={false} onRow={r=>({onClick:()=>{void api(`/api/go/calibrations/${r.id}`).then(setReport).catch(e=>setError(e.message));},style:{cursor:'pointer'}})} columns={[
      {title:'实验',dataIndex:'id'},{title:'条件',render:(_,r)=>r.mode==='blind-pair'?'首次封存 B/C 对照':'历史增量 / 可见棋盘修复'},
      {title:'模型',dataIndex:'model'},{title:'主分（两题）',render:(_,r)=>r.scores.map((s:any)=>n(s.score)).join(' / ')},{title:'新增独立母局面',dataIndex:'independentNewMothers'}]}/>
    <Modal open={!!report} onCancel={()=>setReport(undefined)} title="固定校准结果 · 客观主分" width={1000} footer={report&&<Button onClick={()=>{const {id,...frozen}=report,blob=new Blob([JSON.stringify(frozen)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`${id}.json`;a.click();URL.revokeObjectURL(url);}}>导出</Button>}>
      {report&&<><Table<any> size="small" rowKey="id" pagination={false} dataSource={report.results} columns={[
        {title:'题目',dataIndex:'id'},{title:'主分',render:(_,r)=>n(r.score)},{title:'状态分',render:(_,r)=>n(r.evidence.grade.diagnostics?.stateTracking?.score)},
        {title:'计划判断',render:(_,r)=>n(r.evidence.grade.diagnostics?.planAssessment?.score)},{title:'修复改善',render:(_,r)=>n(r.evidence.grade.diagnostics?.repairGain?.score)},
        {title:'输出 token',render:(_,r)=>r.output.usage?.outputTokens??'未知'}]}/><pre style={{whiteSpace:'pre-wrap',maxHeight:500,overflow:'auto'}}>{JSON.stringify({plan:report.plan,results:report.results.map((r:any)=>({id:r.id,output:r.output,grade:r.evidence.grade}))},null,2)}</pre></>}
    </Modal>
  </Space></Card>;
}
