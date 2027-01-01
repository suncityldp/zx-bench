import { D1_VERSION } from '@zxbench/types';
import {useEffect, useState} from 'react';
import {Alert, Button, Grid, Select, Skeleton, Table, Tabs, Typography} from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import {Link, useSearchParams} from 'react-router-dom';
import type { ColumnsType } from 'antd/es/table';

type OfficeFileReport = {
  modelRequests:{id:string;caseId:string;model:string;batchId:string|null;state:string;score:number|null;fileRun:string|null}[];
  suite:'v1'|'v2'|'formal'|'formal-1.1'|'formal-1.1.1'|'formal-1.2'|'formal-2.0'|'formal-2.1'|'formal-2.1.1'|'formal-2.1.2'|'formal-2.1.3';release?:{version:string;separateCases:{id:string;title:string;reason:string}[]};cases:{id:string;title:string;difficulty?:string;split?:string;
    calibration?:Record<string,number>;frequency?:{taskId:number;occupation:string;statement:string;date:string;n:number;moreThanWeeklyOrHigherPct:number}}[];
    heldCases:{id:string;title:string}[];runs:{id:string;batchId?:string|null;caseId?:string;product?:string;provenance?:string;measurementIssue?:string;delivered?:boolean;timeLimited?:boolean;
    score:{totalScore:number|null;earned?:number;possible?:number}|null}[];modelScores:{
    product:string;imageId:string;difficultyVersion?:string;cohort?:string;batchId?:string|null;requestProfile?:string;repeatedCases?:number;attempts:number;measuredCases:number;requiredCases:number;
    deliveredCases?:number;timeoutCases?:number;deliveryRate?:number|null;deliveredQualityScore?:number|null;
    measuredSubsetScore:number|null;officeScore:number|null;
  }[]};
type Suite = OfficeFileReport['suite'];
const modelName=(name:string)=>({'qwen3_8-flash':'Qwen3.8 Flash','deepseek-v4_1-flash':'DeepSeek V4.1 Flash'}[name]??name);

export default function OfficeFileScores(){
  const [params] = useSearchParams();
  const compact = Grid.useBreakpoint().sm === false;
  const anchorOnly = params.get('anchor') === '66';
  const batch = !anchorOnly && params.get('batch');
  const [officeIds, setOfficeIds] = useState<string[]>([]);
  const [suite,setSuite]=useState<Suite>();
  const [anchorSuite,setAnchorSuite]=useState<Suite>('formal-2.1.3');
  const [report,setReport]=useState<OfficeFileReport>();
  const fileReport = batch && report ? {
    ...report,
    modelScores: report.modelScores.filter(row => row.batchId === batch),
    modelRequests: report.modelRequests?.filter(row => row.batchId === batch),
    runs: report.runs.filter(row => row.batchId === batch),
  } : report;
  const [error,setError]=useState('');
  const [revision, setRevision] = useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    setReport(undefined);
    setError('');
    async function load(){
      let targetSuite: Suite | undefined = batch ? 'formal-2.1.3' : suite;
      if (anchorOnly) {
        const anchor = await fetch('/api/scenarios/anchor-pack/office', {signal:controller.signal});
        const pack = await anchor.json();
        if (!anchor.ok || !pack.success) throw Error(pack.error ?? '抽检办公题集暂不可用');
        setOfficeIds(pack.data.officeIds);
        targetSuite = (pack.data.officeSuite ?? 'formal-2.1.3') as Suite;
        setAnchorSuite(targetSuite);
      }
      const response=await fetch('/api/office/file-results'+(targetSuite?'?suite='+targetSuite:''),{signal:controller.signal});
      const body=await response.json();
      if(!response.ok||!body.success)throw Error(body.error??'文件成绩暂不可用');
      if(!controller.signal.aborted)setReport(body.data);
    }
    load().catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return ()=>controller.abort();
  },[suite,anchorOnly,revision,batch]);
  const visibleCases = fileReport?.cases.filter(task => !anchorOnly || officeIds.includes(task.id)) ?? [];
  const downloadSuite = anchorOnly ? anchorSuite : (suite ?? fileReport?.suite);
  type ModelScore = OfficeFileReport['modelScores'][number];
  const scoreColumns: ColumnsType<ModelScore> = [
    { key: 'difficultyVersion', title: '计分', width: 108, render: (_, row) => row.difficultyVersion === D1_VERSION ? 'D1 连续难度' : '原权重' },
    { key: 'model', title: '模型', dataIndex: 'product', width: 170, render: modelName },
    ...(fileReport?.release ? [{
      key: 'cohort', title: '作答批次', dataIndex: 'cohort',
      render: (value: string, row: ModelScore) => ({ pairedBaseline: '同版基线（含沿用答卷）', calibration: '校准参考', formal: '正式模型调用', submitted: '外部提交' }[value] ?? value) + (row.batchId ? ' · ' + row.batchId : '') + (row.requestProfile ? ' · ' + row.requestProfile.slice(0,8) : ''),
    }] : []),
    { key: 'attempts', title: '运行次数', dataIndex: 'attempts' },
    { key: 'coverage', title: '已测题目', width: 80, render: (_, row) => row.measuredCases + '/' + row.requiredCases },
    { key: 'delivery', title: '文件交付率', width: 158, render: (_, row) => row.deliveryRate == null ? '待定'
      : <div className="office-delivery">
        <b>{(row.deliveryRate * 100).toFixed(1)}%</b>
        <small>{row.deliveredCases ?? 0}/{row.measuredCases}{row.timeoutCases ? ` · 超时 ${row.timeoutCases}` : ''}</small>
        <progress aria-label="文件交付率" value={row.deliveryRate} max={1} />
      </div> },
    { key: 'quality', title: '已交付质量分', render: (_, row) => row.deliveredQualityScore?.toFixed(2) ?? '待定' },
    { key: 'subset', title: '已测均分', render: (_, row) => row.measuredSubsetScore == null ? '待定' : <strong>{row.measuredSubsetScore.toFixed(2)}</strong> },
    { key: 'office', title: '办公分', render: (_, row) => row.officeScore?.toFixed(2) ?? '待定' },
  ];
  const compactOrder = ['model', 'coverage', 'delivery', 'quality', 'subset', 'office', 'cohort', 'attempts'];
  const compactScores = compactOrder.flatMap(key => {
    const column = scoreColumns.find(value => value.key === key);
    return column ? [{ ...column, width: key === 'model' ? 133 : key === 'coverage' ? 76 : column.width }] : [];
  });
  return <section className="section-surface office-score-summary" aria-label="办公文件交付成绩">
    <div className="section-head office-score-head">
      <div><h2>办公文件交付</h2>
        <p className="data-caption">{anchorOnly ? '66 题抽检中的办公任务' : batch ? '批次 ' + batch : '独立百分制 · 文件交付率与交付质量分别列出'}</p></div>
      <div className="office-score-actions">
        {anchorOnly || batch ? <Link to="/office?view=scores" className="workspace-action">{batch ? '查看全部批次' : '查看完整题集'}</Link> :
          <Select<Suite> aria-label="办公题集" value={suite ?? fileReport?.suite} onChange={setSuite}
          options={[{value:'formal-2.1.3',label:'办公文件 2.1.3'},{value:'formal-2.1.2',label:'历史成绩 2.1.2'},{value:'formal-2.1.1',label:'历史成绩 2.1.1'},{value:'formal-2.1',label:'历史成绩 2.1'},{value:'formal-2.0',label:'历史成绩 2.0'},{value:'formal-1.2',label:'历史成绩 1.2'},{value:'formal-1.1.1',label:'历史成绩 1.1.1'},{value:'formal-1.1',label:'1.1 勘误前记录'},{value:'formal',label:'正式办公成绩 1.0'},{value:'v2',label:'扩展题库校准成绩'},{value:'v1',label:'六题历史成绩'}]} />}
        {fileReport && <Button href={'/api/office/file-results?suite=' + downloadSuite} icon={<DownloadOutlined />} download>
          {batch ? '下载本题集全部批次 JSON' : '下载成绩与记录 JSON'}
        </Button>}
      </div>
    </div>
    {error === 'OFFICE_RESOURCES_NOT_INSTALLED' ?
      <Alert showIcon type="info" message="尚未安装办公材料" description={<>前往 <Link to="/office">一键评测</Link> 启动评测或仅准备环境，系统会自动下载材料。</>} /> :
      error && <Alert showIcon type="error" message="无法读取文件交付成绩" description={error}
      action={<Button size="small" onClick={() => setRevision(value => value + 1)}>重试</Button>} />}
    {!error && !fileReport && <Skeleton active paragraph={{ rows: 4 }} />}
    {fileReport && <>
      <div className="office-facts">
        <span>题集 <strong>{fileReport.release?.version ?? (fileReport.suite === 'v1' ? '六题历史集' : '扩展校准集')}</strong></span>
        <span>题目 <strong>{visibleCases.length}</strong></span>
        {!anchorOnly && <span>模型记录 <strong>{fileReport.modelScores.length}</strong></span>}
      </div>
      <Tabs defaultActiveKey={anchorOnly ? 'tasks' : 'models'} items={[
        ...(!anchorOnly ? [{ key: 'models', label: '模型汇总', children: <>
          {compact && <p className="data-caption office-table-hint">左右滑动查看全部指标。</p>}
          <Table rowKey={row=>JSON.stringify([row.product,row.imageId,row.cohort,row.batchId??null,row.requestProfile])} size="middle" scroll={{ x: 900 }} pagination={false} dataSource={fileReport.modelScores}
        locale={{emptyText:'尚无候选模型的文件执行成绩'}} columns={compact ? compactScores : scoreColumns} />
          </>
        }] : []),
        ...(!anchorOnly && fileReport.modelRequests?.length ? [{key:'requests',label:'作答与重试',children:
          <Table rowKey="id" size="small" scroll={{x:910}} pagination={{pageSize:10}} dataSource={fileReport.modelRequests} columns={[
            {title:'批次',dataIndex:'batchId'},{title:'模型',dataIndex:'model'},{title:'题号',dataIndex:'caseId'},
            {title:'尝试编号',dataIndex:'id'},{title:'执行编号',dataIndex:'fileRun'},
            {title:'状态',dataIndex:'state',render:(v:string)=>({provider_error:'服务异常',context_overflow:'上下文超限',
              execution_error:'执行异常',delivered:'已交付',no_deliverable:'未交付',model_time_limit:'超时',
              invalid_measurement:'测量无效',truncated_answer:'答案截断',invalid_tool_call:'工具调用无效',
              adapter_replay:'离线复判',response_received:'已作答',no_final_record:'待确认'}[v]??v)},
            {title:'实测分',dataIndex:'score',render:(v:number|null)=>v==null?'—':v.toFixed(2)},
          ]}/>
        }] : []),
        ...(fileReport.suite !== 'v1' ? [{ key: 'tasks', label: '逐题与执行记录', children: <div className="content-stack">
          {fileReport.release&&<Table rowKey="id" size="small" scroll={{ x: 650 }} pagination={{pageSize:8}} dataSource={visibleCases} columns={[
          {title:'正式任务',dataIndex:'title'},...(fileReport.suite.startsWith('formal-')?[{title:'样本',dataIndex:'split',render:(v:string)=>({historical:'沿用',development:'新增',holdout:'留出'}[v])}]:[]),
          {title:'Qwen3.8 Flash',render:(_,c)=>c.calibration?.['qwen3_8-flash']?.toFixed(2)??'待定'},
          {title:'DeepSeek V4.1 Flash',render:(_,c)=>c.calibration?.['deepseek-v4_1-flash']?.toFixed(2)??'待定'},
        ]}/>}
          <h3>执行记录</h3>
          <Table rowKey="id" size="small" scroll={{ x: 570 }} pagination={{pageSize:8}}
          dataSource={fileReport.runs.filter(r=>r.provenance==='candidate'&&(!anchorOnly||officeIds.includes(r.caseId??'')))} columns={[
            {title:'任务',render:(_,r)=>fileReport.cases.find(c=>c.id===r.caseId)?.title??r.caseId},
            {title:'模型',dataIndex:'product',render:modelName},
            {title:'得分点 / 满分点',render:(_,r)=>r.score?.possible!=null?r.score.earned+' / '+r.score.possible:'待定'},
            {title:'题目得分',render:(_,r)=>r.measurementIssue?<span title={r.measurementIssue}>测量无效</span>:(r.score?.totalScore?.toFixed(2)??'待定')},
          ]}/>
        {fileReport.heldCases.length>0&&<Typography.Paragraph type="secondary">
          评分材料待补：{fileReport.heldCases.map(c=>c.title).join('、')}。
        </Typography.Paragraph>}
        </div> }, { key: 'basis', label: '题库依据', children: <>
          <details className="inline-disclosure">
          <summary>题库与岗位任务频率依据</summary>
          <Typography.Paragraph>数据为美国 O*NET 31.0 调查中，选择“多于每周一次”或更高频率的受访者占比。同一岗位活动可对应多道题。</Typography.Paragraph>
          <Table rowKey="id" size="small" scroll={{ x: 730 }} pagination={{pageSize:6}} dataSource={visibleCases} columns={[
            {title:'业务任务',dataIndex:'title'},{title:'设计难度',dataIndex:'difficulty',render:(v:string)=>({easy:'基础',medium:'中等',hard:'困难',adversarial:'对抗'}[v]??v)},{title:'调查职业与活动',render:(_,c)=>c.frequency&&
              <span title={c.frequency.statement}>{c.frequency.occupation} · {c.frequency.taskId}</span>},
            {title:'调查时间',render:(_,c)=>c.frequency?.date},{title:'样本量',render:(_,c)=>c.frequency?.n},
            {title:'频率占比',render:(_,c)=>c.frequency?.moreThanWeeklyOrHigherPct.toFixed(2)+'%'},
          ]}/>
        </details>
          {fileReport.release&&<details className="inline-disclosure"><summary>单列观察与材料待补的任务</summary>
        <ul>{fileReport.release.separateCases.map(c=><li key={c.id}>{c.id} {c.title} · {c.reason}</li>)}</ul>
      </details>}
        </> }] : []),
      ]} />
    </>}
  </section>;
}
