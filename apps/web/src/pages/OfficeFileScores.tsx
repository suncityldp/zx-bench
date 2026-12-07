import {useEffect, useState} from 'react';
import {Alert, Card, Select, Spin, Table, Typography} from 'antd';
import {useSearchParams} from 'react-router-dom';

type OfficeFileReport = {suite:'v1'|'v2'|'formal'|'formal-1.1'|'formal-1.1.1'|'formal-1.2';release?:{version:string;separateCases:{id:string;title:string;reason:string}[]};cases:{id:string;title:string;difficulty?:string;split?:string;
    calibration?:Record<string,number>;frequency?:{taskId:number;occupation:string;statement:string;date:string;n:number;moreThanWeeklyOrHigherPct:number}}[];
    heldCases:{id:string;title:string}[];runs:{id:string;caseId?:string;product?:string;provenance?:string;measurementIssue?:string;delivered?:boolean;timeLimited?:boolean;
    score:{totalScore:number|null;earned?:number;possible?:number}|null}[];modelScores:{
    product:string;imageId:string;cohort?:string;attempts:number;measuredCases:number;requiredCases:number;
    deliveredCases?:number;timeoutCases?:number;deliveryRate?:number|null;deliveredQualityScore?:number|null;
    measuredSubsetScore:number|null;officeScore:number|null;
  }[]};
type Suite = OfficeFileReport['suite'];
const modelName=(name:string)=>({'qwen3_8-flash':'Qwen3.8 Flash','deepseek-v4_1-flash':'DeepSeek V4.1 Flash'}[name]??name);

export default function OfficeFileScores(){
  const [params] = useSearchParams();
  const anchorOnly = params.get('anchor') === '66';
  const [officeIds, setOfficeIds] = useState<string[]>([]);
  const [suite,setSuite]=useState<Suite>('formal-1.2');
  const [fileReport,setReport]=useState<OfficeFileReport>();
  const [error,setError]=useState('');
  useEffect(()=>{
    const controller=new AbortController();
    setReport(undefined);
    setError('');
    async function load(){
      if (anchorOnly) {
        const anchor = await fetch('/api/scenarios/anchor-pack/office', {signal:controller.signal});
        const pack = await anchor.json();
        if (!anchor.ok || !pack.success) throw Error(pack.error ?? '抽检办公题集暂不可用');
        setOfficeIds(pack.data.officeIds);
      }
      const response=await fetch('/api/office/file-results?suite='+(anchorOnly?'formal-1.2':suite),{signal:controller.signal});
      const body=await response.json();
      if(!response.ok||!body.success)throw Error(body.error??'文件成绩暂不可用');
      if(!controller.signal.aborted)setReport(body.data);
    }
    load().catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return ()=>controller.abort();
  },[suite,anchorOnly]);
  const visibleCases = fileReport?.cases.filter(task => !anchorOnly || officeIds.includes(task.id)) ?? [];
  return <Card title="办公文件交付 · 独立百分制" extra={anchorOnly ? <a href="/office">查看完整办公题集</a> : <Select<Suite> aria-label="办公题集" value={suite} onChange={setSuite}
    options={[{value:'formal-1.2',label:'办公文件 1.2'},{value:'formal-1.1.1',label:'历史成绩 1.1.1'},{value:'formal-1.1',label:'1.1 勘误前记录'},{value:'formal',label:'正式办公成绩 1.0'},{value:'v2',label:'扩展题库校准成绩'},{value:'v1',label:'六题历史成绩'}]}/>}>
    {error&&<Alert type="info" message={error}/>}
    {!error&&!fileReport&&<Spin/>}
    {fileReport&&<>
      {anchorOnly ? (
        <Typography.Paragraph>新版 66 题抽检的 {visibleCases.length} 道办公文件交付题</Typography.Paragraph>
      ) : <Typography.Paragraph>{fileReport.release?.version??(fileReport.suite==='v1'?'六题历史集':'扩展校准集')}，共 {fileReport.cases.length} 题。办公分单列，原总分沿用既有权重。</Typography.Paragraph>}
      {!anchorOnly && <Table rowKey={row=>JSON.stringify([row.product,row.imageId,row.cohort])} size="small" pagination={false} dataSource={fileReport.modelScores}
        locale={{emptyText:'尚无候选模型的文件执行成绩'}} columns={[
        {title:'模型',dataIndex:'product',render:modelName},...(fileReport.release?[{title:'作答批次',dataIndex:'cohort',render:(v:string)=>({pairedBaseline:'同版基线（含沿用答卷）',calibration:'校准参考',formal:'正式模型调用',submitted:'外部提交'}[v])}]:[]),{title:'运行次数',dataIndex:'attempts'},
        {title:'已测题目',render:(_,row)=>row.measuredCases+'/'+row.requiredCases},
        {title:'文件交付率',render:(_,row)=>row.deliveryRate==null?'待定':`${(row.deliveryRate*100).toFixed(1)}% (${row.deliveredCases??0}/${row.measuredCases}${row.timeoutCases?`，超时${row.timeoutCases}`:''})`},
        {title:'已交付质量分',render:(_,row)=>row.deliveredQualityScore?.toFixed(2)??'待定'},
        {title:'已测均分',render:(_,row)=>row.measuredSubsetScore?.toFixed(2)??'待定'},
        {title:'办公分',render:(_,row)=>row.officeScore===null?'待定':row.officeScore.toFixed(2)},
      ]}/>}
      {fileReport.suite!=='v1'&&<>
        {fileReport.release&&<Table rowKey="id" size="small" pagination={{pageSize:8}} dataSource={visibleCases} columns={[
          {title:'正式任务',dataIndex:'title'},...(fileReport.suite.startsWith('formal-')?[{title:'样本',dataIndex:'split',render:(v:string)=>({historical:'沿用',development:'新增',holdout:'留出'}[v])}]:[]),
          {title:'Qwen3.8 Flash',render:(_,c)=>c.calibration?.['qwen3_8-flash']?.toFixed(2)??'待定'},
          {title:'DeepSeek V4.1 Flash',render:(_,c)=>c.calibration?.['deepseek-v4_1-flash']?.toFixed(2)??'待定'},
        ]}/>}
        <details>
          <summary>题库与岗位任务频率依据</summary>
          <Typography.Paragraph>数据为美国 O*NET 31.0 调查中，选择“多于每周一次”或更高频率的受访者占比。同一岗位活动可对应多道题。</Typography.Paragraph>
          <Table rowKey="id" size="small" pagination={{pageSize:6}} dataSource={visibleCases} columns={[
            {title:'业务任务',dataIndex:'title'},{title:'难度',dataIndex:'difficulty',render:(v:string)=>({easy:'基础',medium:'中等',hard:'困难'}[v]??v)},{title:'调查职业与活动',render:(_,c)=>c.frequency&&
              <span title={c.frequency.statement}>{c.frequency.occupation} · {c.frequency.taskId}</span>},
            {title:'调查时间',render:(_,c)=>c.frequency?.date},{title:'样本量',render:(_,c)=>c.frequency?.n},
            {title:'频率占比',render:(_,c)=>c.frequency?.moreThanWeeklyOrHigherPct.toFixed(2)+'%'},
          ]}/>
        </details>
        <Table rowKey="id" size="small" pagination={{pageSize:8}}
          dataSource={fileReport.runs.filter(r=>r.provenance==='candidate'&&(!anchorOnly||officeIds.includes(r.caseId??'')))} columns={[
            {title:'任务',render:(_,r)=>fileReport.cases.find(c=>c.id===r.caseId)?.title??r.caseId},
            {title:'模型',dataIndex:'product',render:modelName},
            {title:'得分点 / 满分点',render:(_,r)=>r.score?.possible!=null?r.score.earned+' / '+r.score.possible:'待定'},
            {title:'题目得分',render:(_,r)=>r.measurementIssue?<span title={r.measurementIssue}>测量无效</span>:(r.score?.totalScore?.toFixed(2)??'待定')},
          ]}/>
        {fileReport.heldCases.length>0&&<Typography.Paragraph type="secondary">
          评分材料待补：{fileReport.heldCases.map(c=>c.title).join('、')}。
        </Typography.Paragraph>}
      </>}
      {fileReport.release&&<details><summary>单列观察与材料待补的任务</summary>
        <ul>{fileReport.release.separateCases.map(c=><li key={c.id}>{c.id} {c.title} · {c.reason}</li>)}</ul>
      </details>}
      <a href={'/api/office/file-results?suite='+suite}>完整成绩与执行记录 JSON</a>
    </>}
  </Card>;
}
