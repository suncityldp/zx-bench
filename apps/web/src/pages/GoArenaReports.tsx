import {useEffect,useRef,useState,type ComponentType} from 'react';
import {Alert,Button,Card,Col,Descriptions,Modal,Row,Slider,Space,Table,Tag,Typography,message} from 'antd';
const {Paragraph,Text}=Typography;
type GameSummary={game:number;black:string;white:string;status:string;reason:string;winner:string|null;plies:number;elapsedMs:number;modelRequests:number;modelResponses:number};
type Pair={id:string;reportHash:string;promptVersion:string;protocol?:string;mode?:string;games:GameSummary[]};
type Link={id:string;modelId:string;diagnostic:{id:string;status:string;score:number|null}[];measuredGames:number;missingGames:number;wins:number;naturalAreaEnds:number;interpretation:string};
type Job={id:string;mode:string;lastRecordedStatus:string;errorCode?:string|null;updatedAt:string;heartbeatAgeMs:number;heartbeatStale:boolean;games:{game:number;terminalFilePresent:boolean;plies:number;responses:number;accepted:number;rejected:number;empty:number;knownOutputTokens:number;unknownUsageResponses:number;contextResets:number;reasoningRestarts:number;contextCompactions:number;pending:{ply:number;attempt:number;color:string;intentAt:string}|null;conditions:{modelName:string|null;contextWindowTokens:number|null;maxOutputTokens:number|null;requestTimeoutMs:number|null;minAnswerHeadroom:number|null;idleTimeoutMs:number|null;unboundedRequest:boolean;reasoningBudgetTokens:number|null;recoveryPolicy:string|null}[];generation:{reasoningChars:number;answerChars:number;lastGeneratedAt:string|null;ageMs:number|null}|null;softWallExceeded:boolean;hardWallMs:number|null}[]};
type Game={id:string;game:number;verified:boolean;reportHash:string;promptVersion:string;status:string;reason:string;winner:string|null;score:{black:number;white:number}|null;
 players:{B:string;W:string};frames:{ply:number;actor:string;move:string|null;board:string[]}[];outputs:{ply:number;attempt:number;accepted:boolean;color:string;move:string;output:{content:string;finishReason:string;usage?:{outputTokens:number}}}[];terminalError:string|null;elapsedMs:number};
const names=(id:string)=>['arena-greedy','gobench-greedy'].includes(id)?'规则取子策略':['arena-seeded','gobench-seeded'].includes(id)?'随机合法策略':id.startsWith('gobench-gtp-')?`KataGo · GTP · ${id.match(/-playouts(\d+)$/)?.[1]??'1'} ${id.includes('-playouts')?'playouts':'visit'}`:/^(arena|gobench)-katago-/.test(id)?`KataGo · ${id.split('-').slice(-1)[0]} 次搜索`:id;
const reason=(game:{reason:string;terminalError?:string|null;elapsedMs:number})=>game.reason==='TWO_PASSES'?'双方停着，面积计分':game.reason==='RESIGN'?'认输':game.reason==='RETRY_GUARD'?'重试保护，缺测':game.reason==='RUNNER_WALL_LIMIT'?'整局运行保护，缺测':game.reason==='MOVE_TIME_LIMIT'?'每手棋钟超时，判负':game.reason==='GAME_TIME_LIMIT'?'整局运行保护，缺测':game.reason==='ENVIRONMENT_ERROR'&&game.terminalError==='REQUEST_ABORTED'?'请求取消，缺测':game.reason==='ILLEGAL_MOVE'?'首答非法，判负':game.reason==='INVALID_OUTPUT'?'回答格式错误，判负':game.reason==='OUTPUT_LIMIT'?'单步输出上限，判负':game.reason==='CUMULATIVE_OUTPUT_LIMIT'?'资源保护终止':game.reason==='PLY_LIMIT'?'手数上限，缺测':game.reason==='ENVIRONMENT_ERROR'?'运行异常，缺测':game.reason;
const winner=(g:{status:string;winner:string|null})=>g.status!=='measured'?'未测量':g.winner==='B'?'黑胜':g.winner==='W'?'白胜':g.winner==='draw'?'和棋':'无胜负';
async function request<T>(url:string):Promise<T>{const r=await fetch(url),body=await r.json();if(!r.ok||!body.success)throw Error('整局证据暂时无法核验');return body.data;}
export default function GoArenaReports({Board}:{Board:ComponentType<{board:string[]}>}){
 const [pairs,setPairs]=useState<Pair[]>([]),[links,setLinks]=useState<Link[]>([]),[quarantined,setQuarantined]=useState<string[]>([]),[error,setError]=useState<string>(),[game,setGame]=useState<Game>(),[frame,setFrame]=useState(0),sequence=useRef(0);
 const [jobs,setJobs]=useState<Job[]>([]),[jobsError,setJobsError]=useState<string>();
 const refresh=()=>request<{pairs:Pair[];quarantined:string[];links:Link[]}>('/api/go/arena').then(v=>{setPairs(v.pairs);setLinks(v.links);setQuarantined(v.quarantined);setError(undefined);}).catch(e=>setError(e.message));
 useEffect(()=>{void refresh();},[]);
 useEffect(()=>{let stopped=false,busy=false;const poll=async()=>{if(busy)return;busy=true;try{
   const v=await request<{jobs:Job[];quarantined:string[]}>('/api/go/arena/jobs');if(!stopped){setJobs(v.jobs);setJobsError(v.quarantined.length?`${v.quarantined.length} 份任务进度未通过检查，已隐藏`:undefined);}
  }catch{if(!stopped)setJobsError('任务进度暂时无法读取');}finally{busy=false;}};
  void poll();const timer=setInterval(()=>{void poll();},10000);return()=>{stopped=true;clearInterval(timer);};},[]);
 const inspect=async(id:string,n:number)=>{const current=++sequence.current;try{const next=await request<Game>(`/api/go/arena/${encodeURIComponent(id)}/games/${n}`);if(current===sequence.current){setGame(next);setFrame(next.frames.length-1);}}catch(e){message.error((e as Error).message);}};
 const rows=[...pairs].sort((a,b)=>Number(b.protocol==='gobench-aligned')-Number(a.protocol==='gobench-aligned')).flatMap(p=>p.games.map(g=>({...g,id:p.id,key:`${p.id}-${g.game}`,promptVersion:p.promptVersion,protocol:p.protocol,mode:p.mode})));
 return <Card title="完整对局 · 已核验报告" extra={<Button onClick={refresh}>刷新整局报告</Button>}>
  <Paragraph type="secondary">整局优先采用 GoBench 协议：贴 7 目、允许自提、提供合法动作、多轮对话并记录重试。历史诊断和限时条件分别保存；运行保护或服务故障记缺测。当前对手池尚未校准，没有正式 Elo。</Paragraph>
  {jobsError&&<Alert style={{marginBottom:12}} type="warning" message={jobsError}/>}
  {jobs.filter(j=>!pairs.some(p=>p.id===j.id)).map(job=><Card key={job.id} size="small" style={{marginBottom:12}} title="运行进度 · 尚未终局核验" extra={<Tag color={job.heartbeatStale?'orange':job.lastRecordedStatus==='running'?'blue':undefined}>{job.heartbeatStale?'心跳已过期':job.lastRecordedStatus==='waiting'?'等待当前批次结束':job.lastRecordedStatus==='running'?'等待对局完成':job.lastRecordedStatus==='completed'?'任务已结束，请刷新整局报告':job.lastRecordedStatus==='failed'?job.errorCode==='GO_USER_RESOURCE_CHANGE'?'已结束 · 更换资源配置':'任务执行失败':'准备中'}</Tag>}>
   <Space wrap><Text>{job.id}</Text><Tag>{job.mode==='local-fast'?'关闭思考对照':job.mode==='local-gtp'?'原生思考 · 固定 GTP 对手':job.mode==='local-ceiling'?'原生思考':'项目配置条件'}</Tag><Text type="secondary">最后心跳 {new Date(job.updatedAt).toLocaleTimeString()} · 距今 {Math.floor(job.heartbeatAgeMs/1000)} 秒</Text></Space>
   {job.games.map(g=><div key={g.game} style={{marginTop:8}}><Text>第 {g.game} 局：已接受 {g.plies} 手；模型回答 {g.responses} 次（接受 {g.accepted}、未接受 {g.rejected}、空输出 {g.empty}）；已记录输出 {g.knownOutputTokens.toLocaleString()} Token{g.unknownUsageResponses?`，另有 ${g.unknownUsageResponses} 次未报告用量`:''}。</Text>
    <div><Text type="secondary">{g.terminalFilePresent?'该局文件已保存，等待换色结果核验':g.pending?`已记录第 ${g.pending.ply} 手第 ${g.pending.attempt} 次请求意图，尚无完成记录（约 ${Math.max(0,Math.floor((Date.now()-Date.parse(g.pending.intentAt))/60000))} 分钟）`:'等待下一条对局记录'}；容量重置 {g.contextResets} 次；耗尽后重启 {g.reasoningRestarts} 次、局面压缩 {g.contextCompactions} 次。</Text></div>
    {g.softWallExceeded&&job.lastRecordedStatus==='running'&&<Alert type="info" message="已超过两小时参考时长，继续运行"/>}
    {g.generation&&<div><Text type="secondary">{g.generation.lastGeneratedAt?`已生成思考 ${g.generation.reasoningChars.toLocaleString()} 字符、回答 ${g.generation.answerChars.toLocaleString()} 字符；最近生成距今 ${Math.floor((g.generation.ageMs??0)/1000)} 秒`:'等待首段生成'}（字符数不等于 Token 用量）</Text></div>}
    {g.conditions.map((c,i)=><div key={i}><Text type="secondary">{c.modelName} · 上下文 {c.contextWindowTokens?.toLocaleString()??'未记录'} · 请求输出上限 {c.maxOutputTokens?.toLocaleString()??'未记录'} · {c.unboundedRequest?`无固定请求截止；无生成进展 ${Math.floor((c.idleTimeoutMs??0)/60000)} 分钟才中止；最低生成余量 ${c.minAnswerHeadroom?.toLocaleString()}`:`请求保护 ${c.requestTimeoutMs?c.requestTimeoutMs/60000:'未记录'} 分钟`}{c.reasoningBudgetTokens?`；思考预算 ${c.reasoningBudgetTokens.toLocaleString()}，最终回答另留 2,000；耗尽后同局面重启/压缩，最多三轮`:null}{c.unboundedRequest?g.hardWallMs?`；整局硬保护 ${g.hardWallMs/60000} 分钟`:'；无整局硬截止':''}</Text></div>)}
   </div>)}
   <Paragraph type="secondary" style={{marginBottom:0,marginTop:8}}>每 10 秒读取本地记录。心跳与请求意图不证明模型已完成回答；进度不生成胜者或 Elo。心跳过期时请检查运行环境。</Paragraph>
  </Card>)}
  {links.map(link=><Alert key={link.id} style={{marginBottom:12}} type="info" showIcon message={`${link.modelId} · 局部诊断与整局个例`} description={<><div>局部目标：{link.diagnostic.map(d=>`${d.score??'缺测'} 分`).join(' / ')}；整局有效结果 {link.measuredGames} 局、胜 {link.wins} 局、缺测 {link.missingGames} 局；自然面积终局 {link.naturalAreaEnds} 局。</div><div>{link.interpretation} 不同任务条件不合并为总分。</div></>}/>)}
  {error&&<Alert type="warning" message={error}/>}{!!quarantined.length&&<Alert type="warning" message={`${quarantined.length} 份报告未通过核验，已隐藏`}/>}
  <Table size="small" rowKey="key" dataSource={rows} pagination={{pageSize:6}} scroll={{x:850}} locale={{emptyText:'暂无已完成并核验的换色报告'}} columns={[
   {title:'试验',render:(_,r)=><Space direction="vertical" size={0}><Text>{r.id}</Text><Tag color={r.protocol==='gobench-aligned'?'green':undefined}>{r.protocol==='gobench-aligned'?'GoBench 协议':r.promptVersion==='v2'?'明确获胜目标':'原提示条件'}</Tag>{r.mode?.endsWith('local-fast')&&<Tag>关闭思考对照</Tag>}{r.mode?.endsWith('local-ceiling')&&<Tag>原生思考 · 长请求保护</Tag>}</Space>},
   {title:'黑 / 白',render:(_,r)=><><div>{names(r.black)}</div><div>{names(r.white)}</div></>},
   {title:'结果',render:(_,r)=><Tag color={r.status==='measured'?'blue':'default'}>{winner(r)}</Tag>},
   {title:'手数',dataIndex:'plies'},{title:'模型回答 / 请求',render:(_,r)=>`${r.modelResponses} / ${r.modelRequests}`},
   {title:'终止原因',render:(_,r)=>reason(r)},{title:'棋谱',render:(_,r)=><Button onClick={()=>inspect(r.id,r.game)}>查看第 {r.game} 局</Button>} ]}/>
  <Modal open={!!game} width={850} title="完整对局棋谱 · 已离线核验" footer={null} onCancel={()=>{sequence.current++;setGame(undefined);}}>
   {game&&<><Space wrap><Tag>{winner(game)}</Tag><Text>{reason(game)}</Text><Button href={`/api/go/arena/${encodeURIComponent(game.id)}/export`} target="_blank">导出换色证据</Button></Space>
    <Row gutter={24}><Col xs={24} md={12}><Board board={game.frames[frame].board}/><Slider aria-label="整局棋谱手数" min={0} max={game.frames.length-1} value={frame} onChange={setFrame}/><Text>第 {game.frames[frame].ply} 手 · {game.frames[frame].actor} {game.frames[frame].move??''}</Text></Col>
     <Col xs={24} md={12}><Descriptions column={1}><Descriptions.Item label="黑方">{names(game.players.B)}</Descriptions.Item><Descriptions.Item label="白方">{names(game.players.W)}</Descriptions.Item><Descriptions.Item label="面积分">{game.score?`黑 ${game.score.black} / 白 ${game.score.white}`:'尚无终局面积分'}</Descriptions.Item><Descriptions.Item label="最后一次回答">{game.outputs[game.outputs.length-1]?.output.content||"未产生最终动作"}</Descriptions.Item><Descriptions.Item label="最后一次输出量">{game.outputs[game.outputs.length-1]?.output.usage?.outputTokens??"未报告"} token</Descriptions.Item><Descriptions.Item label="耗时">{(game.elapsedMs/60000).toFixed(1)} 分钟</Descriptions.Item></Descriptions>
      <Paragraph type="secondary">停着合法，不自动清除死子。连续两次停着才按面积结算；缺测不会生成胜者。</Paragraph>
      <Text copyable>{game.reportHash}</Text><div style={{maxHeight:180,overflow:'auto',marginTop:12}}>
       {game.outputs.filter(o=>o.ply===game.frames[frame].ply).map(o=><div key={`${o.ply}-${o.attempt}`}><Tag color={o.accepted?'green':'orange'}>第 {o.attempt} 次 · {o.accepted?'接受':'未接受'}</Tag><pre style={{whiteSpace:'pre-wrap'}}>{o.output.content||'空回答'}</pre></div>)}
       {!game.outputs.some(o=>o.ply===game.frames[frame].ply)&&<Text type="secondary">此手没有已完成的回答记录</Text>}
      </div>
     </Col></Row></>}
  </Modal>
 </Card>;
}
