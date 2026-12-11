import {useEffect,useState} from 'react';
import {Alert,Button,Descriptions,Drawer,Input,Select,Space,Table,Tag,Skeleton} from 'antd';
import type {DifficultyProfileCatalog,SourceDifficultyProfile,DifficultyDisposition} from '@zxbench/types';
const labels:Record<DifficultyDisposition,string>={main_retain:'主卷保留候选',regression_sentinel:'回归哨兵候选',replace_candidate:'替换候选',repair_grader:'先修评分',investigate:'继续调查'};
export default function DifficultyProfiles(){
  const [data,setData]=useState<DifficultyProfileCatalog>();const [query,setQuery]=useState('');
  const [loadError,setLoadError]=useState('');
  const [revision,setRevision]=useState(0);
  const [action,setAction]=useState<DifficultyDisposition>();const [scope,setScope]=useState('selected');
  const [detail,setDetail]=useState<SourceDifficultyProfile>();
  useEffect(() => {
    const controller = new AbortController();
    setLoadError('');
    fetch('/api/difficulty-profiles', { signal: controller.signal })
      .then(async response => {
        const body = await response.json();
        if (!response.ok || !body.success) throw new Error(body.error || `HTTP ${response.status}`);
        if (!controller.signal.aborted) setData(body.data);
      })
      .catch(error => { if (!controller.signal.aborted) setLoadError(error.message); });
    return () => controller.abort();
  }, [revision]);
  const rows=data?.profiles.filter(p=>(scope==='all'||p.review.screen!=='not_selected')&&(!action||p.review.disposition===action)&&(!query||[p.sourceId,p.dimension,p.familyId,p.review.subject].join(' ').toLowerCase().includes(query.toLowerCase())))??[];
  const exportJSON=()=>{if(!data)return;const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download=`difficulty-${data.profileHash.slice(0,12)}.json`;link.click();URL.revokeObjectURL(url);};
  if (loadError) return <Alert type="warning" showIcon message="难度档案暂不可用"
    description={<details><summary>查看错误详情</summary><code>{loadError}</code></details>}
    action={<Button size="small" onClick={() => setRevision(value => value + 1)}>重试</Button>} />;
  if (!data) return <Skeleton active paragraph={{ rows: 4 }} />;
  return <>
    <div className="section-head"><h2>源题筛查与处置提案</h2></div>
    <p className="data-caption">满分率按现有观测配置计算。独立模型家族数、完整成功率和未覆盖的有效分母保留未知。</p>
    {data&&<p>{data.summary.sourceQuestions} 源题 · {data.summary.executionInstances} 执行实例 · {data.summary.knownFamilies} 个已知题族；150 项优先复审、35 项单次明显失分。原难度标签与实测难度分开保存，当前实测难度尚未完成跨家族校准。</p>}
    <Space wrap style={{marginBottom:16}}><Input placeholder="源题 / 维度 / 题族" value={query} onChange={e=>setQuery(e.target.value)}/>
      <Select value={scope} onChange={setScope} options={[{value:'selected',label:'185 项处置提案'},{value:'all',label:'全部 803 源题'}]} style={{width:180}}/>
      <Select allowClear placeholder="处置方向" value={action} onChange={setAction} options={Object.entries(labels).map(([value,label])=>({value,label}))} style={{width:180}}/>
      <Button disabled={!data} onClick={exportJSON}>导出版本与证据档案</Button></Space>
    <Table rowKey="sourceId" scroll={{ x: 760 }} dataSource={rows} size="small" pagination={{pageSize:20,showSizeChanger:false}} columns={[
      {title:'源题',dataIndex:'sourceId',render:(s:string,p:SourceDifficultyProfile)=><Button type="link" onClick={()=>setDetail(p)}>{s}</Button>},
      {title:'维度',dataIndex:'dimension'},{title:'原难度',dataIndex:'authoredDifficulty'},
      {title:'满分率',render:(_:unknown,p:SourceDifficultyProfile)=>`${p.observed.fullScoreCount}/${p.observed.configurations}`},
      {title:'完整成功率',render:()=> '未知'},
      {title:'处置提案',render:(_:unknown,p:SourceDifficultyProfile)=><Tag>{labels[p.review.disposition]}</Tag>},
      {title:'处理理由',render:(_:unknown,p:SourceDifficultyProfile)=>p.review.reason},
    ]}/>
    <Drawer width={760} open={!!detail} onClose={()=>setDetail(undefined)} title={detail?.sourceId}>
      {detail&&<><Descriptions column={1} bordered items={[
        {key:'subject',label:'题目',children:detail.review.subject},{key:'family',label:'已知题族',children:detail.familyId},
        {key:'instances',label:'执行实例',children:detail.instanceIds.join(', ')},{key:'grader',label:'评分器',children:detail.review.graders.join(', ')},
        {key:'evidence',label:'题面摘录',children:detail.review.promptExcerpt},{key:'reason',label:'处理理由',children:detail.review.reason},
        {key:'next',label:'下一步',children:detail.review.nextAction},{key:'basis',label:'审核依据',children:detail.review.basis},
        {key:'state',label:'发行状态',children:'待整族验证；不自动删题或触发模型调用'},
        {key:'statistics',label:'历史分数',children:`均分 ${detail.observed.meanScore.toFixed(2)}；范围 ${detail.observed.minScore}–${detail.observed.maxScore}`},
      ]}/><p>有效测量分母、独立模型家族数、完整成功率：未知。导出保留逐运行分数和证据文件哈希。</p></>}
    </Drawer>
  </>;
}
