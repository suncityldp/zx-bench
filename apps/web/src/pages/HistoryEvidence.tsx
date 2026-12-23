import { useEffect, useState } from 'react'
import { Alert, Input, Pagination, Segmented, Spin, Tag } from 'antd'
import type { HistoryRun } from './historyModels'

type Item = { retry?:string[]; id:string; dimension:string; receipt:string; raw?:number; final?:number; judge?:number; reason?:string; error?:boolean; pending?:boolean; source?:string }
type Evidence = {run:string; questions:Item[]; results:Item[]}
export const points = (n?:number|null) => n == null ? '—' : n.toFixed(2)
const dimensions:Record<string,string> = {
  agent_workflow:'智能体工作流', cli_deep_tasks:'CLI 深度任务', program:'编程', instruction_following:'指令遵循',
  data_extraction:'数据提取', hallucination_resistance:'抗幻觉', reasoning_math:'数学推理',
  structured_output:'结构化输出', safety_authority:'安全与权限', tool_cli_workflow:'工具与 CLI', office:'办公'
}

export default function HistoryEvidence({run,zh}:{run:HistoryRun;zh:boolean}) {
  const review=run.review
  const [data,setData]=useState<Evidence>()
  const [error,setError]=useState(false)
  const [filter,setFilter]=useState(review?.after?'final':review?.applied?'changes':'raw')
  const [search,setSearch]=useState('')
  const [page,setPage]=useState(1)
  useEffect(()=>{
    const request=new AbortController()
    if(!run.detail)return
    fetch('/history-v1/'+run.detail,{signal:request.signal,cache:'no-cache'}).then(async res=>{
      const result=await res.json()
      if(!res.ok || result.run!==run.id || !Array.isArray(result.questions) || !Array.isArray(result.results))throw Error()
      if(!request.signal.aborted)setData(result)
    }).catch(()=>{if(!request.signal.aborted)setError(true)})
    return ()=>request.abort()
  },[run.id,run.detail,review?.after?.composite.averageScore,review?.applied,review?.corrections])
  const raw=filter==='raw'
  const rows=(raw?data?.questions:data?.results)?.filter(x=>(
    filter!=='changes'||x.judge!=null||x.reason
  ) && (filter!=='retry'||x.retry?.length) && [x.id,...(x.retry??[]),x.receipt,x.dimension,x.reason].some(k=>k?.toLowerCase().includes(search.toLowerCase())))??[]
  const after=review?.after
  return <div className="hist-evidence">
    <h3>{run.name}</h3><code>{run.id}</code>
    {review&&!after&&<p>{zh?`进行中 · 已补判 ${review.applied} 题 · 复核记录 ${review.corrections} 条 · 总分待汇总`:`In progress · ${review.applied} judge results · ${review.corrections} reviews`}</p>}
    {after && review && <>
      <div className="hist-metrics">{[
        [zh?'补判前综合':'Before',review.before],['AI Judge',review.post],[zh?'复核后综合':'Reviewed',after.composite.averageScore],
        [zh?'通用':'General',after.general],[zh?'办公':'Office',after.office],
      ].map(([label,value])=><div key={label}><span>{label}</span><strong>{points(Number(value))}</strong></div>)}</div>
      <p>{review.judge} · {zh?`补判 ${review.applied} 题 · 人工及规则复核 ${review.corrections} 题 · 未判 ${after.unmeasured} 题`:`${review.applied} judged · ${review.corrections} reviewed · ${after.unmeasured} unresolved`}</p>
      <div>{Object.entries(after.dimensions).map(([k,v])=><Tag key={k}>{zh?dimensions[k]||k:k} {points(v)}</Tag>)}</div>
    </>}
    {error?<Alert type="error" message={zh?'逐题归档读取失败':'History data unavailable'}/>:!data?<Spin/>:<>
      <div className="hist-bar">
        {review && <Segmented value={filter} onChange={v=>{setFilter(String(v));setPage(1)}} options={[
          ...(after?[{label:zh?'合并成绩':'Merged',value:'final'}]:[]),{label:zh?'补判与复核':'Reviews',value:'changes'},...(data.results.some(x=>x.retry?.length)?[{label:zh?'单题补测':'Retries',value:'retry'}]:[]),{label:zh?'本次原始记录':'Original',value:'raw'}]}/>}
        <Input allowClear placeholder={zh?'查题号、维度或回执':'Question, dimension or receipt'} value={search} onChange={e=>{setSearch(e.target.value);setPage(1)}}/>
      </div>
      <p>{zh?'原库分保留当时的评分记录，可能含未判占位。补测及复核按回执关联。':'Stored scores may include placeholders. Reviews are matched by receipt.'}</p>
      <div className="hist-scroll"><table><thead><tr>{(zh?['题号 / 回执','原库分',...(raw?[]:['AI Judge','复核后']),'来源 / 说明']:['Question','Stored',...(raw?[]:['Judge','Final']),'Notes']).map(x=><th key={x}>{x}</th>)}</tr></thead>
      <tbody>{rows.slice((page-1)*20,page*20).map(x=><tr key={x.receipt}>
        <td>{x.id}<small>{x.receipt}</small></td><td>{points(x.raw)}</td>
        {!raw&&<><td>{points(x.judge)}</td><td><b>{points(x.final)}</b></td></>}
        <td>{zh?dimensions[x.dimension]||x.dimension:x.dimension} {raw?(x.error||x.pending?zh?'原卷待核':'Flagged':''):x.source===run.id?zh?'本轮':'Current':x.source?zh?'关联历史':'Linked':''}
        {!!x.retry?.length && <small>{zh?'补测回执':'Retries'} {x.retry.join(', ')}</small>}
        {x.reason && <small>{x.reason}</small>}</td>
      </tr>)}</tbody></table></div>
      <Pagination current={page} pageSize={20} total={rows.length} onChange={setPage} showSizeChanger={false} showTotal={n=>zh?n+' 条':String(n)}/>
    </>}
  </div>
}
