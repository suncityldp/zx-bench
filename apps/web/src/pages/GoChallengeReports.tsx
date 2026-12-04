import {useEffect,useState,type ComponentType} from 'react';
import {Alert,Button,Card,Col,Collapse,Descriptions,Modal,Row,Space,Table,Typography,message} from 'antd';
const {Paragraph,Text}=Typography;
type Summary={conditions:number;mothers:number;measured:number;resourceLimited:number;environmentMissing:number;protocolErrors:number;unattempted?:number;bestMoveAccuracy:number|null;branchValueAccuracy:number|null;fullScoreConditions:number};
type Report={id:string;taskMode:string;model:string;receiptHash:string;summary:Summary};
type Condition={id:string;motherId:string;horizonPlies:number;metric:string;targets:string[];board:string[];status:string;errorCode:string|null;prompt:string;
  output:{content:string;usage?:{outputTokens:number}}|null;scoring:{move:string;moveScore:number;branchScore:number|null;value?:number|null;optimalValue?:number;fullScore:boolean;branches:{move:string;predicted:number;expected:number;correct:boolean}[]}|null};
type Detail=Report&{conditions:Condition[];disclosure:string};
const pct=(v:number|null|undefined)=>v===null||v===undefined?'未测量':`${v.toFixed(1)}%`;
const status=(v:string)=>({measured:'已测',resource_limit:'输出或时间上限',environment_missing:'服务缺测',protocol_error:'格式错误'}[v]??v);
async function request<T>(url:string):Promise<T>{const r=await fetch(url),b=await r.json();if(!r.ok||!b.success)throw Error('分支挑战报告暂时无法核验');return b.data;}
export default function GoChallengeReports({Board}:{Board:ComponentType<{board:string[];targets?:string[]}>}){
  const [reports,setReports]=useState<Report[]>([]),[incomplete,setIncomplete]=useState<{id:string;completed:number;planned:number;status:string;attempted?:number;unattempted?:number}[]>([]),
    [crossChecks,setCrossChecks]=useState<{id:string;conditionId:string;model:string;status:string;moveScore:number|null;branchScore:number|null;branches:{move:string;predicted:number;expected:number;correct:boolean}[]}[]>([]),
    [quarantined,setQuarantined]=useState<string[]>([]),[error,setError]=useState<string>(),[detail,setDetail]=useState<Detail>();
  const refresh=()=>request<{reports:Report[];incomplete:typeof incomplete;crossChecks:typeof crossChecks;quarantined:string[]}>('/api/go/challenges')
    .then(v=>{setReports(v.reports);setIncomplete(v.incomplete);setCrossChecks(v.crossChecks);setQuarantined(v.quarantined);setError(undefined);}).catch(e=>setError(e.message));
  useEffect(()=>{void refresh();},[]);
  return <Card title="分支推演挑战 · 最佳着法与变化估值" extra={<Button onClick={refresh}>刷新挑战报告</Button>}>
    <Paragraph>六候选选点题只要求选择最优第一手，后续对手可以选择任意合法点；精确分支值研究另要求报告每条变化的目标数量，两种任务分别展示。</Paragraph>
    <Paragraph type="secondary">12 个条件来自 8 个棋盘、1 个程序化来源家族；包含 3 手和 5 手目标。首个合法点与立即取子策略均低于最优值。六候选任务预算 32K/600秒，精确分支值研究预算 16K/300秒。当前为开发挑战，不进入正式排名。</Paragraph>
    {error&&<Alert type="warning" message={error}/>} {!!quarantined.length&&<Alert type="warning" message={`${quarantined.length} 份报告核验失败，已隐藏`}/>}
    {incomplete.map(r=><Alert key={r.id} style={{marginBottom:12}} type={r.status==='interrupted'?'warning':'info'} message={r.status==='interrupted'?
      `批次已停止：${r.completed} 题均耗尽输出，第 ${r.attempted} 次请求中断，${r.unattempted} 题未执行。没有可评分答案，推理成绩仍未知。`:
      `挑战批次尚未完成：已保存 ${r.completed} / ${r.planned} 个回答，完成并核验后展示分数`}/>)}
    {crossChecks.map(c=><Collapse key={c.id} style={{marginBottom:12}} items={[{key:c.id,label:`单题交叉检查 · ${c.model} · ${status(c.status)} · ${c.status==='measured'?`选点 ${pct(c.moveScore)} / 分支 ${pct(c.branchScore)}`:'尚无可评分答案'}`,
      children:<><Paragraph type="secondary">{c.conditionId}。此检查只覆盖一题，模型服务与格式辅助条件不同，不用于模型排名。</Paragraph><Table size="small" rowKey="move" pagination={false} dataSource={c.branches} columns={[
        {title:'候选点',dataIndex:'move'},{title:'模型预测',dataIndex:'predicted'},{title:'精确对抗值',dataIndex:'expected'},{title:'判断',render:(_,b)=>b.correct?'正确':'错误'}]}/></>}]} />)}
    <Table<Report> size="small" rowKey="id" dataSource={reports} pagination={false} locale={{emptyText:'暂无完整并核验的挑战批次'}} columns={[
      {title:'模型 / 任务',render:(_,r)=><><div>{r.model}</div><Text type="secondary">{r.taskMode==='six_choice'?'六候选选点':'精确分支值'}</Text></>},{title:'有效 / 计划',render:(_,r)=>`${r.summary.measured} / ${r.summary.conditions}`},
      {title:'最佳着法正确率',render:(_,r)=>pct(r.summary.bestMoveAccuracy)},{title:'分支值正确率',render:(_,r)=>pct(r.summary.branchValueAccuracy)},
      {title:'整题满分',render:(_,r)=>`${r.summary.fullScoreConditions} / ${r.summary.conditions}`},
      {title:'明细',render:(_,r)=><Button onClick={async()=>{try{setDetail(await request<Detail>(`/api/go/challenges/${encodeURIComponent(r.id)}`));}catch(e){message.error((e as Error).message);}}}>查看错答与证据</Button>}]}/>
    <Modal open={!!detail} width={1000} title="分支推演明细 · 原始回答与精确对抗结果" footer={null} onCancel={()=>setDetail(undefined)}>
      {detail&&<><Paragraph>{detail.disclosure}</Paragraph><Descriptions column={3}><Descriptions.Item label="有效回答">{detail.summary.measured}</Descriptions.Item>
        <Descriptions.Item label="资源上限">{detail.summary.resourceLimited}</Descriptions.Item><Descriptions.Item label="服务缺测 / 未执行">{detail.summary.environmentMissing} / {detail.summary.unattempted??0}</Descriptions.Item></Descriptions>
        <Table<Condition> size="small" rowKey="id" dataSource={detail.conditions} pagination={false} columns={[
          {title:'局面',render:(_,r)=><Space direction="vertical" size={0}><Text>{r.id}</Text><Text type="secondary">{r.horizonPlies} 手 · {r.metric==='preserve_original'?'保留':'吃取'} {r.targets.join('、')}</Text></Space>},
          {title:'状态',render:(_,r)=>status(r.status)},{title:'选点',render:(_,r)=>r.status==='measured'?`${r.scoring?.move} · ${pct(r.scoring?.moveScore)}`:status(r.status)},
          {title:'保证目标值 / 最优值',render:(_,r)=>r.status==='measured'?`${r.scoring?.value??'未知'} / ${r.scoring?.optimalValue??'未知'}`:'未测量'},
          {title:'分支',render:(_,r)=>detail.taskMode==='six_choice'?'未要求':r.status==='measured'?pct(r.scoring?.branchScore):status(r.status)},{title:'输出 token',render:(_,r)=>r.output?.usage?.outputTokens??'未知'}]}
          expandable={{expandedRowRender:r=><><Row gutter={20}><Col xs={24} md={9}><Board board={r.board} targets={r.targets}/></Col><Col xs={24} md={15}><Table size="small" rowKey="move" pagination={false} dataSource={r.scoring?.branches??[]} columns={[
            {title:'候选着法',dataIndex:'move'},{title:'模型预测',dataIndex:'predicted'},{title:'精确对抗值',dataIndex:'expected'},{title:'判断',render:(_,b)=>b.correct?'正确':'错误'}]}/></Col></Row>
            <Collapse items={[{key:'raw',label:'原始回答与公开提示',children:<><pre style={{whiteSpace:'pre-wrap',maxHeight:220,overflow:'auto'}}>{r.output?.content||r.errorCode||'未产生最终回答'}</pre><pre style={{whiteSpace:'pre-wrap',maxHeight:200,overflow:'auto'}}>{r.prompt}</pre></>}]}/></>}}/>
        <Paragraph style={{marginTop:12}} type="secondary">选点正确率衡量是否达到精确最优值，合法但次优的着法记为选点错误；实际保证目标值另列。正确率按有效回答计算；资源终止和服务缺测单独列出。满分题数的分母包含全部计划题目。</Paragraph><Text copyable>{detail.receiptHash}</Text></>}
    </Modal>
  </Card>;
}
