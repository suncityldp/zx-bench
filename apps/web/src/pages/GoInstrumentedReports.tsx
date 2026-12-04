import {useEffect,useState} from 'react';
import {Alert,Button,Card,Descriptions,Modal,Space,Table,Typography} from 'antd';
const {Paragraph,Text}=Typography;
async function api(route:string){const r=await fetch(route),value=await r.json();if(!r.ok||!value.success)throw Error(value.error??'加载失败');return value.data;}
const number=(v:number|null|undefined)=>v==null?'缺测':v.toFixed(2);
export default function GoInstrumentedReports(){
  const [rows,setRows]=useState<any[]>([]),[report,setReport]=useState<any>(),[error,setError]=useState(''),[quarantine,setQuarantine]=useState<string[]>([]),[evidence,setEvidence]=useState(false);
  const refresh=async()=>{try{const result=await api('/api/go/episodes');setRows(result.reports);setQuarantine(result.quarantined);setError('');}catch(e){setError((e as Error).message);}};
  useEffect(()=>{void refresh();},[]);
  return <Card title="连续会话 · 状态与计划记录" extra={<Button onClick={()=>void refresh()}>刷新</Button>}>
    <Space direction="vertical" style={{width:'100%'}}>
      <Paragraph>独立的八轮协议，保留同一会话，后续只提供实际落子增量。主分只评价落子质量；棋盘误差、计划判断和修复收益分别记录。开发样本不计入官方 Elo。</Paragraph>
      {error&&<Alert type="error" message={error}/>} {!!quarantine.length&&<Alert type="warning" message={`证据未通过，已隔离：${quarantine.join('、')}`}/>}
      <Table<any> rowKey="id" size="small" dataSource={rows} pagination={{pageSize:5}} onRow={r=>({onClick:()=>{void api(`/api/go/episodes/${r.id}`).then(setReport).catch(e=>setError(e.message));},style:{cursor:'pointer'}})} columns={[
        {title:'实验',dataIndex:'id'},{title:'模型',dataIndex:'model'},{title:'状态',render:(_,r)=>r.status==='paused'?'未终结，查看已提交进度':r.status==='measured'?'已测量':'未测量'},
        {title:'落子曲线分',render:(_,r)=>r.saturatedTurns?`区分度有限（${number(r.score)}）`:number(r.score)},{title:'已落手',render:(_,r)=>`${r.metrics.acceptedActions}/8`},{title:'已知输出 token',render:(_,r)=>r.metrics.knownOutputTokens}]}/>
      {report&&<>
        {!!report.valueDiagnostics?.saturatedTurns&&<Alert type="warning" message={`${report.valueDiagnostics.saturatedTurns} 轮参考胜率接近 0% 或 100%，胜率主分区分度有限。${report.valueDiagnostics.pointDifferenceTurns} 轮满分仍有至少 2 目估计差。状态与约束修复指标独立查看。`}/>}
        <Descriptions size="small" column={2}><Descriptions.Item label="结果">{report.terminal?.reason??'尚未终结'}</Descriptions.Item><Descriptions.Item label="落子质量主分">{number(report.score)}</Descriptions.Item>
          <Descriptions.Item label="状态误差变化">{report.drift?`${report.drift.firstErrors} → ${report.drift.lastErrors}；斜率 ${number(report.drift.errorsPerRound)} 格/轮`:'不足两次有效增量观察'}</Descriptions.Item>
          <Descriptions.Item label="已知输出 token">{report.metrics.knownOutputTokens}；用量缺失 {report.metrics.missingUsageCount} 次</Descriptions.Item></Descriptions>
        <Table<any> rowKey="turn" size="small" pagination={false} dataSource={report.rounds} columns={[
          {title:'轮',render:(_,r)=>r.turn+1},{title:'我方 / 对手',render:(_,r)=>`${r.move??'待提交'} / ${r.opponentMove??'待提交'}`},
          {title:'棋盘 / 总状态误差',render:(_,r)=>r.profile?`${r.profile.state.boardErrors??'格式错误'} / ${r.profile.state.totalErrors??'格式错误'}${r.turn===0?'（初始棋盘可见）':''}`:'缺测'},
          {title:'声明计划',render:(_,r)=>Array.isArray(r.answer?.plan)?r.answer.plan.join(' → '):'缺测'},
          {title:'胜率口径计划判断',render:(_,r)=>`${r.answer?.planDisposition??'待输出'}；${number(r.profile?.plan.assessmentScore)}`},
          {title:'落子质量',render:(_,r)=>number(r.profile?.actionQuality)},{title:'修复收益',render:(_,r)=><span title={r.profile?.repairGainMissing??''}>{number(r.profile?.repairGain)}</span>}]}/>
        <Text type="secondary">八轮误差趋势仅描述本次会话。预测应手改变不自动判为需要修复；没有正悔棋量或参考预算不一致时，修复收益缺测。</Text>
        <Space><Button onClick={()=>setEvidence(true)}>查看冻结证据</Button><Button onClick={()=>{const {id,valueDiagnostics,...frozen}=report;const blob=new Blob([JSON.stringify(frozen,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`${id}.json`;a.click();URL.revokeObjectURL(url);}}>导出报告</Button></Space>
      </>}
    </Space>
    <Modal title="连续会话证据与独立诊断" open={evidence} onCancel={()=>setEvidence(false)} footer={null} width={900}><pre style={{whiteSpace:'pre-wrap',maxHeight:600,overflow:'auto'}}>{JSON.stringify(report,null,2)}</pre></Modal>
  </Card>;
}
