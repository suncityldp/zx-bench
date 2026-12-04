import { useEffect,useState,useRef } from 'react';
import { Alert,Button,Card,Col,Collapse,Descriptions,Input,InputNumber,Modal,Row,Select,Slider,Space,Spin,Switch,Table,Tag,Tabs,Typography,message } from 'antd';
import { PlayCircleOutlined,DownloadOutlined,ReloadOutlined,CopyOutlined } from '@ant-design/icons';
import GoArenaReports from './GoArenaReports';
import GoIter17Report from './GoIter17Report';
import GoChallengeReports from './GoChallengeReports';
import GoInstrumentedReports from './GoInstrumentedReports';
import GoFrozenCalibrationReports from './GoFrozenCalibrationReports';
import GoStrengthReports from './GoStrengthReports';
import GoRenewalReports from './GoRenewalReports';
import GoAcceptanceProgress from './GoAcceptanceProgress';
import GoAcceptanceReports from './GoAcceptanceReports';
import GoCapabilityProfile from './GoCapabilityProfile';
import GoImprovementProgress from './GoImprovementProgress';
import GoQwenComparison from './GoQwenComparison';
import GoMediumComparison from './GoMediumComparison';
import GoTacticalCalibration from './GoTacticalCalibration';
import GoCounterfactual from './GoCounterfactual';
import type { GoAppCatalog,GoAppTask,GoAppRun,GoAppMode,GoAppTaskResult } from '@zxbench/types';
const {Text,Paragraph,Title}=Typography;
const groups={state_rules:'状态与规则',tactics_counterplay:'战术与反击',local_global:'局部与全局',adaptation:'多轮调整',recovery:'劣势恢复'};
const kinds={state_tracking:'状态重建',move_selection:'单步选点',short_episode:'8 轮交互',finite_goal:'有限目标对抗',variation_prediction:'3 手变化预测',threat_identification:'反击与威胁识别',plan_repair:'计划修复检查点'};
const scoreScopes={state_tracking:'状态重建得分',move_selection:'当前选点得分',short_episode:'8 轮交互得分',finite_goal:'指定目标得分',variation_prediction:'变化与目标状态得分',threat_identification:'反击与目标状态得分',plan_repair:'当前续着质量'};
function scoreScopeText(task:GoAppTask){
  if(task.repair)return '给定先前计划及实际两手历史，分别评价状态重建、计划有效性判断、续着质量与改善。主分只评价当前续着；无收益差异时缺测。给定计划检查点不等于同一会话自我纠错或长期状态漂移。';
  if(task.sequence)return '逐手按真实局面和剩余手数核验公开目标的最优结果；接受等价最优着法。可区分的着法项占90%，最终原有目标棋子的提走状态占10%。无区分度的着法单独标注缺测。本题只评价3手局部目标。';
  if(task.kind==='state_tracking')return `评分涵盖棋盘、累计提子、行棋方和所问点的合法性。${task.contract.observation==='full_board'?'当前棋盘已随题给出，棋盘项主要反映读盘与输出。':'完整落子历史随题给出，本项衡量单次请求的历史重建。'}持续状态记忆与战略决策需要结合交互和对局结果。`;
  if(task.kind==='finite_goal')return `评分范围为接下来 ${task.objective?.horizonPlies??'指定'} 手内指定原有棋子的${task.objective?.metric==='capture_original'?'吃取':'保留'}数量，对手按该目标选择最强合法应手。整局表现可查看完整对局报告。`;
  if(task.kind==='short_episode')return '评分汇总 8 次候选决策，并按冻结规则处理资源耗尽。完整对局报告提供独立的胜负结果。';
  return '评分依据参考引擎的胜率差与固定曲线。接近满分时，可结合目数辅助诊断和原始评分证据判断着法差异。';
}
const sources={exact_rules:'精确规则',finite_goal_proof:'有限目标证明',finite_sequence_proof:'逐手对抗证明',finite_repair_proof:'计划修复证明',engine_estimate:'引擎估计'};
const statuses={pending:'等待',running:'运行中',paused:'已暂停',completed:'已结束',cancelled:'已取消',interrupted:'已中断'};
const modes:Record<GoAppMode,string>={legal_first:'合法首点对照',greedy_capture:'贪心取子对照',seeded_legal:'固定随机合法对照',reference_control:'参考策略天花板对照',saved_outputs:'导入模型回答',local_model:'已配置本地模型'};
const reasons:Record<string,string>={EIGHT_TURNS_COMPLETE:'完成 8 轮交互',SCORED:'已评分',EXACT_STATE:'精确状态评分',REFERENCE_UNMEASURED:'参考估值不稳定，缺测',MODEL_OUTPUT_BUDGET:'输出额度耗尽，记零分',INVALID_RAW_JSON:'回答不符合 JSON 协议',ILLEGAL_MOVE:'非法落子',BOUNDARY_PAUSE:'已保存至交互边界',PROVIDER_ERROR:'模型服务异常，缺测',CANDIDATE_PROVIDER_ERROR:'模型服务异常，缺测',CANDIDATE_PROVIDER_FAILED:'模型服务异常，缺测',GO_MODEL_HTTP_401:'模型服务认证失败，缺测',GO_MODEL_CALL_TIMEOUT:'模型请求超过时限',GO_MODEL_REQUEST_FAILED:'模型请求失败，缺测',TASK_ACTION_FORBIDDEN:'该动作不被任务允许',FINITE_GOAL_NO_DISCRIMINATION:'目标结果无法区分动作，缺测',NO_PERMITTED_ACTION:'无允许的合法动作',PROTOCOL_INVALID:'回答格式错误'};
const reasonText=(code:string)=>reasons[code]??(['MODEL_OUTPUT_LIMIT','MODEL_TOKEN_LIMIT'].includes(code)?'输出额度耗尽，记零分':code.startsWith('ILLEGAL_')?'非法落子':['MEASURED','scored'].includes(code)?'已评分':code==='GO_MODEL_HTTP_400'?'服务拒绝请求，请检查模型加载状态':'详见评分证据');
Object.assign(reasons,{SEQUENCE_PROTOCOL_INVALID:'变化回答格式错误',SEQUENCE_NO_DISCRIMINATION:'所有着法项均无区分度，缺测'});
Object.assign(reasons,{REPAIR_PROTOCOL_INVALID:'修复回答格式错误',REPAIR_NO_DISCRIMINATION:'当前续着无收益差异，战略项缺测'});
const errors:Record<string,string>={GO_QUARANTINED_TASK:'隔离题不能进入评测，请调整选择。',GO_CATALOG_CHANGED:'题包已更新，请刷新后重新创建。',GO_RUN_ALREADY_ACTIVE:'已有围棋实验在运行，请等待或取消。',GO_LOCAL_ENDPOINT_REQUIRED:'请选本地模型。云端回答可以离线导入。',GO_SAVED_COVERAGE:'导入答案必须恰好覆盖所选题目。',GO_SAVED_OUTPUT:'单步题需要一个回答字符串，8轮题需要恰好8个回答字符串。',GO_RUN_NOT_RESUMABLE:'此运行没有可恢复的轨迹。',GO_RUN_WALL_LIMIT:'累计时间已用完，请创建新运行。',GO_UNCERTAIN_ACTION_NO_RETRY:'中断发生在请求边界，无法确认结果，已停止重试。',GO_MODEL_CHANGED:'模型配置已变化，请创建新运行。'};
Object.assign(reasons,{GO_MODEL_CONTEXT_EXHAUSTED:'上下文无可用输出空间，环境缺测',GO_MODEL_CONTEXT_OUTPUT_LIMIT:'触及上下文输出边界，环境缺测',GO_LOCAL_CONTEXT_UNAVAILABLE:'无法确认本地模型上下文容量，环境缺测'});
Object.assign(errors,{GO_LOCAL_CONTEXT_UNAVAILABLE:'无法确认本地上下文容量。请检查 Unsloth 加载状态，其他本地服务可在模型额外参数设置 go_context_window_tokens。'});
async function api<T>(url:string,options?:RequestInit):Promise<T>{const response=await fetch(url,options),body=await response.json();if(!response.ok||!body.success)throw Error(errors[body.error]??body.error??'请求失败');return body.data;}
const post=(body?:unknown):RequestInit=>({method:'POST',headers:{'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
function Board({board,targets=[]}:{board:string[];targets?:string[]}){const letters='ABCDEFGHJ',step=37,origin=38;
  return <svg viewBox="0 0 372 372" role="img" aria-label="9乘9围棋棋盘，A1位于左下角" style={{width:'100%',maxWidth:400,background:'#d9ac70',borderRadius:8}}>
    {Array.from({length:9},(_,i)=><g key={i}><line x1={origin} y1={origin+i*step} x2={origin+8*step} y2={origin+i*step} stroke="#614423"/><line x1={origin+i*step} y1={origin} x2={origin+i*step} y2={origin+8*step} stroke="#614423"/><text x={origin+i*step} y="360" fontSize="13" textAnchor="middle" fill="#342819">{letters[i]}</text><text x="16" y={origin+i*step+4} fontSize="13" textAnchor="middle" fill="#342819">{9-i}</text></g>)}
    {[[2,2],[2,6],[6,2],[6,6],[4,4]].map(([x,y])=><circle key={`${x}${y}`} cx={origin+x*step} cy={origin+y*step} r="3" fill="#614423"/>)}
    {board.flatMap((row,y)=>[...row].map((color,x)=>color==='.'?null:<g key={`${x}-${y}`}><title>{`${letters[x]}${9-y} ${color==='B'?'黑':'白'}`}</title><circle cx={origin+x*step} cy={origin+y*step} r="15" fill={color==='B'?'#181818':'#faf8f4'} stroke={color==='B'?'#070707':'#777'} strokeWidth="1.5"/></g>))}
    {targets.map(move=><circle key={move} cx={origin+letters.indexOf(move[0])*step} cy={origin+(9-Number(move[1]))*step} r="18" fill="none" stroke="#d43639" strokeWidth="2.5"/>)}
  </svg>;
}
interface Frame {ply:number;actor:string;move:string|null;board:string[];stateHash:string}
interface ValueDiagnostics {saturatedTurns:number;fullScorePointDifferenceTurns:number}
export default function GoExperiments(){
  const [catalog,setCatalog]=useState<GoAppCatalog>(),[taskIds,setTaskIds]=useState<string[]>([]),[variants,setVariants]=useState(false),[mode,setMode]=useState<GoAppMode>('greedy_capture'),[modelId,setModelId]=useState<string>(),
    [minutes,setMinutes]=useState(15),[answers,setAnswers]=useState('{}'),[creating,setCreating]=useState(false),[runs,setRuns]=useState<GoAppRun[]>([]),[run,setRun]=useState<GoAppRun>(),[task,setTask]=useState<GoAppTask>(),
    [result,setResult]=useState<GoAppTaskResult>(),[frames,setFrames]=useState<Frame[]>([]),[frameIndex,setFrameIndex]=useState(0),[evidence,setEvidence]=useState<unknown>(),[prompt,setPrompt]=useState<string>(),[compareIds,setCompareIds]=useState<string[]>([]),[comparison,setComparison]=useState<any>(),[loadError,setLoadError]=useState<string>();
  const inspectSequence=useRef(0),[diagnostics,setDiagnostics]=useState<ValueDiagnostics>(),[sourceLabel,setSourceLabel]=useState(''),[budgetProfile,setBudgetProfile]=useState('budget16000');
  const refreshRuns=()=>api<GoAppRun[]>('/api/go/runs').then(setRuns).catch(e=>message.error(e.message));
  const loadCatalog=()=>{setLoadError(undefined);return api<GoAppCatalog>('/api/go/catalog').then(data=>{setCatalog(data);setTaskIds(data.defaultTaskIds);setTask(data.tasks.find(t=>t.id===data.defaultTaskIds[0]));}).catch(e=>setLoadError(e.message));};
  useEffect(()=>{void loadCatalog();void refreshRuns();},[]);
  useEffect(()=>{if(!run||!['pending','running'].includes(run.status))return;const timer=setInterval(()=>{api<GoAppRun>(`/api/go/runs/${run.id}`).then(next=>{setRun(next);if(!['pending','running'].includes(next.status))void refreshRuns();}).catch(e=>message.error(e.message));},2000);return()=>clearInterval(timer);},[run?.id,run?.status]);
  const selectedTasks=catalog?.tasks.filter(t=>taskIds.includes(t.id))??[],calls=selectedTasks.reduce((n,t)=>n+(t.kind==='short_episode'?8:1),0),
    showTask=(next:GoAppTask)=>{inspectSequence.current++;setTask(next);setResult(undefined);setFrames([]);setEvidence(undefined);setDiagnostics(undefined);};
  const chooseRun=(next:GoAppRun)=>{inspectSequence.current++;setRun(next);setResult(undefined);setFrames([]);setEvidence(undefined);setDiagnostics(undefined);};
  const create=async()=>{if(!catalog)return;setCreating(true);try{
    const next=await api<GoAppRun>('/api/go/runs',post({taskIds,mode,catalogHash:catalog.catalogHash,maxCandidateCalls:calls,wallTimeoutMs:minutes*60000,
      ...(mode==='local_model'?{modelId}:{}),...(mode==='saved_outputs'?{savedOutputs:JSON.parse(answers),...(sourceLabel.trim()?{sourceLabel:sourceLabel.trim()}:{})}:{})}));chooseRun(next);void refreshRuns();message.success('围棋实验已创建');
  }catch(e){message.error((e as Error).message);}finally{setCreating(false);}};
  const inspect=async(value:GoAppTaskResult)=>{const sequence=++inspectSequence.current,next=catalog?.tasks.find(t=>t.id===value.id);if(next)setTask(next);setResult(value);setFrames([]);setEvidence(undefined);setDiagnostics(undefined);
    if(!run)return;const base=`/api/go/runs/${run.id}/tasks/${encodeURIComponent(value.id)}`,loaded=await Promise.allSettled([api<{frames:Frame[]}>(base+'/replay'),api<ValueDiagnostics>(base+'/diagnostics')]);
    if(sequence!==inspectSequence.current)return;const replay=loaded[0];if(replay.status==='fulfilled'){setFrames(replay.value.frames);setFrameIndex(replay.value.frames.length-1);}if(loaded[1].status==='fulfilled')setDiagnostics(loaded[1].value);};
  const action=async(type:'cancel'|'resume')=>{if(!run)return;try{setRun(await api<GoAppRun>(`/api/go/runs/${run.id}/${type}`,post()));}catch(e){message.error((e as Error).message);}};
  if(!catalog)return <Space direction="vertical" size="large" style={{width:'100%'}}><GoCounterfactual/><GoTacticalCalibration/><GoAcceptanceProgress/><GoCapabilityProfile/><GoImprovementProgress/><GoQwenComparison/><GoMediumComparison/><GoAcceptanceReports/><GoIter17Report/><GoArenaReports Board={Board}/><GoStrengthReports/><GoRenewalReports/><GoInstrumentedReports/><GoFrozenCalibrationReports/>
    {loadError?<Alert type="error" showIcon message="实验题包暂时无法加载" description={loadError} action={<Button onClick={loadCatalog}>重试</Button>}/>:<Spin tip="正在后台核验围棋实验题包与评分证据，已保存报告可先查看…"><div style={{height:120}}/></Spin>}</Space>;
  const selectBudget=(condition:string)=>{const next=catalog.tasks.filter(t=>t.eligible&&t.condition===condition);setTaskIds(next.map(t=>t.id));setBudgetProfile(condition);setVariants(false);if(next[0])showTask(next[0]);};
  const rows=catalog.tasks.filter(t=>variants||t.condition===budgetProfile),board=frames.length?frames[frameIndex]?.board:result?.board??task?.board??Array(9).fill('.........');
  const activeResult=run?.results.find(r=>r.id===run.currentTaskId),currentTask=catalog.tasks.find(t=>t.id===run?.currentTaskId);
  return <Space direction="vertical" size="large" style={{width:'100%'}}>
    <div><Title level={3} style={{marginBottom:4}}>动态战略推理 · 围棋实验</Title><Text type="secondary">9×9 棋盘 · GoBench 完整对局与推理诊断 · 不同协议分别保存</Text></div>
    <GoIter17Report/><GoArenaReports Board={Board}/>
    <Alert type="info" showIcon message="开发实验，不进入综合榜单" description="规则题按精确状态评分，有限目标只评价声明的1–3手目标数量，其他选点与交互按引擎估计评分。短交互不等于已验证的长程规划；劣势恢复不等于模型自我纠错。"/>
    <Row gutter={[16,16]}><Col xs={24} lg={16}><Card title="创建推理诊断实验" extra={<Tag color="blue">本地运行与答案导入</Tag>}>
      <Space wrap size="middle" style={{marginBottom:16}}><Select aria-label="实验对照或模型" style={{width:245}} value={mode} onChange={setMode} options={Object.entries(modes).map(([value,label])=>({value,label}))}/>
        {mode==='local_model'&&<Select aria-label="已配置本地模型" style={{width:290}} placeholder="选择已配置本地模型" value={modelId} onChange={setModelId} options={catalog.models.map(m=>({value:m.id,label:`${m.displayName}${m.modelType==='judge'?'（AI Judge 配置）':''}${m.automaticAvailable?'':' · 云端，导入回答'}`,disabled:!m.automaticAvailable}))}/>}
        <span>累计时限 <InputNumber aria-label="累计时限分钟" min={1} max={30} value={minutes} onChange={v=>setMinutes(v??15)}/> 分钟</span>
      </Space>
      {mode==='reference_control'&&<Alert style={{marginBottom:12}} type="warning" showIcon message="参考天花板用于验收评分与轨迹，不能作为模型成绩。"/>}
      {mode==='local_model'&&<Paragraph type="secondary">每个动作最多一次请求，无自动重试。认证失败或请求结果不明时停止；模型配置中的密钥不会写入实验报告。</Paragraph>}
      <Paragraph type="secondary">已连接项目中 {catalog.models.length} 个模型配置，含 {catalog.models.filter(m=>m.modelType==='judge').length} 个 AI Judge。<a href="/settings">查看现有模型</a>。云端可通过交互试答后导入；此入口自动调用本地服务。</Paragraph>
      {mode==='saved_outputs'&&<><Paragraph>粘贴以题目编号为键的 JSON：单步题的值是原始回答字符串，交互题的值是 8 个回答字符串组成的数组。导入只重判已有回答。</Paragraph><Input aria-label="导入模型或来源名称" maxLength={80} placeholder="模型或来源名称（可选）" value={sourceLabel} onChange={e=>setSourceLabel(e.target.value)} style={{marginBottom:8}}/><Input.TextArea aria-label="模型原始回答JSON" rows={5} value={answers} onChange={e=>setAnswers(e.target.value)} style={{fontFamily:'monospace',marginBottom:12}}/><Button size="small" onClick={()=>setAnswers(JSON.stringify(Object.fromEntries(selectedTasks.map(t=>[t.id,t.kind==='short_episode'?Array(8).fill(''):''])),null,2))}>填入所选题目编号</Button></>}
      <Space wrap style={{margin:'12px 0'}}><Button onClick={()=>selectBudget('budget16000')}>本地默认 16K · 21 个母场景</Button><Button onClick={()=>{selectBudget('budget16000');setTaskIds(catalog.tasks.filter(t=>catalog.defaultTaskIds.includes(t.id)&&t.scoringSource!=='engine_estimate').map(t=>t.id));}}>仅规则与有限目标</Button><Button onClick={()=>selectBudget('budget32000')}>困难条件 32K</Button><Button onClick={()=>{selectBudget('budget100000');setMinutes(30);}}>压力测试 100K</Button><Button onClick={()=>setTaskIds([])}>清空</Button><Switch checked={variants} onChange={setVariants} checkedChildren="含变体" unCheckedChildren="当前预算"/></Space>
      <Paragraph type="secondary">本地默认每步 16000 token，困难条件每步 32000 token；两者 8 轮累计均不超过 64000 token。每轮独立请求，结合剩余额度与上下文保护限制输出；输入空间采用保守估算。100K 压力条件保留旧累计上限 800000 token，不作为默认。场景时限 10 分钟，不同预算独立记录。</Paragraph>
      <Paragraph type="secondary">原题源 30 个母场景中 17 个可用、13 个隔离；新增有限目标 4 个母场景属于 1 个相关家族。旋转、换色和表示变体不会增加独立样本数。</Paragraph>
      <Space style={{marginBottom:12}}><Button onClick={()=>selectBudget('sequence32000')}>变化预测与威胁识别 · 32K</Button><Text type="secondary">4 个协议条件复用 2 个现有母场景，属于开发机制验证。</Text></Space>
      {!!catalog.coverage.sequenceDevelopmentMothers&&<><Space style={{marginBottom:12}}><Button onClick={()=>selectBudget('sequence-multistage32000')}>多关键分支变化与威胁 · 32K</Button><Text type="secondary">{catalog.coverage.sequenceDevelopmentMothers} 个开发局面，任务类型按题目展示。</Text></Space>
        <Paragraph type="secondary">最优变化至少两手有区分度，目标贪心对照未通过满分门槛。来自同一个合法随机对局生成来源；另有 {catalog.coverage.sequenceHoldoutMothers} 个预先冻结留出局面，未开放选题、未调用模型。尚未完成跨模型校准。</Paragraph></>}
      {!!catalog.coverage.repairMothers&&<><Space style={{marginBottom:12}}><Button onClick={()=>selectBudget('repair32000')}>计划修复检查点 · 32K</Button><Text type="secondary">{catalog.coverage.repairMothers} 个已有局面，配对实际反击与棋盘可见性。</Text></Space>
        <Paragraph type="secondary">包括原计划仍有效、旧落点变为非法，以及合法旧续着已次优三种情况。状态、计划判断和修复分别报告；没有可挽回空间时战略修复记缺测。先前计划随题提供，不作为真实持续记忆成绩。</Paragraph></>}
      {!!catalog.coverage.renewalMothers&&<><Space wrap style={{marginBottom:12}}><Button onClick={()=>{setBudgetProfile('renewal');setVariants(false);setTaskIds([]);}}>前瞻替换诊断 · 逐题选择</Button><Text type="secondary">{catalog.coverage.renewalDevelopmentMothers} 个开发母场景／36条件；全包{catalog.coverage.renewalMothers}母场景／{catalog.coverage.renewalConditions}条件。</Text></Space>
        <Paragraph type="secondary">每批最多选30条件。规则题冻结为2K／60秒，目标与计划题100K／600秒；此通用入口一次请求，不启用独立校准的原生续思考恢复。资源失败保留缺测，新版不同目标不合并均分。{catalog.coverage.renewalValidationMothers}个验证母场景不在日常选择列表中。</Paragraph></>}
      <Table<GoAppTask> size="small" rowKey="id" dataSource={rows} pagination={{pageSize:8,showSizeChanger:false}} scroll={{x:680}} onRow={row=>({onClick:()=>showTask(row)})}
        rowSelection={{selectedRowKeys:taskIds,onChange:keys=>setTaskIds(keys.map(String)),getCheckboxProps:t=>({disabled:!t.eligible})}}
        columns={[{title:'题目',dataIndex:'id',render:(id:string,t)=><Space direction="vertical" size={0}><Text>{id}</Text><Text type="secondary">{groups[t.group]} · {t.condition}</Text></Space>},
          {title:'任务',render:(_,t)=>kinds[t.kind]},{title:'评分依据',render:(_,t)=><Tag color={t.scoringSource==='engine_estimate'?'gold':'green'}>{sources[t.scoringSource]}</Tag>},
          {title:'状态',render:(_,t)=><Tag color={t.eligible?'blue':'default'} title={t.reason??undefined}>{t.eligible?'可用':'隔离'}</Tag>}]}/>
      <Space wrap><Button type="primary" icon={<PlayCircleOutlined/>} loading={creating} disabled={!taskIds.length||taskIds.length>30||calls>128||(mode==='local_model'&&!modelId)} onClick={create}>开始实验</Button><Text type="secondary">{taskIds.length} 个条件 · 最多 {calls} 次候选请求 · 自动请求本地服务，云端答案可导入</Text></Space>
    </Card></Col><Col xs={24} lg={8}><Card title={result?'结果与回放':'当前题目'}>
      <Board board={board} targets={task?.objective?.targets}/>
      {frames.length>1&&<><Slider aria-label="棋谱回放手数" min={0} max={frames.length-1} value={frameIndex} onChange={setFrameIndex}/><Paragraph>第 {frames[frameIndex].ply} 手 · {frames[frameIndex].actor} {frames[frameIndex].move??'起始摆子'}</Paragraph></>}
      {task&&<Descriptions column={1} size="small"><Descriptions.Item label="题目">{task.id}</Descriptions.Item><Descriptions.Item label="评分">{sources[task.scoringSource]}</Descriptions.Item><Descriptions.Item label="状态输入">{task.repair?(task.repair.observation==='delta_history'?'初始局面与实际两手历史':'当前棋盘可见与实际两手历史'):task.contract.observation==='history_only'?'真实历史重建':'完整当前棋盘与历史'}</Descriptions.Item>
        {task.objective&&<Descriptions.Item label="有限目标">{task.objective.horizonPlies} 手内{task.objective.metric==='capture_original'?'吃取':'保留'} {task.objective.targets.join('、')} 的原有棋子</Descriptions.Item>}
        {task.sequence?.plannedMove&&<Descriptions.Item label="已给定计划">{task.sequence.plannedMove}，评价对手反击与随后应对</Descriptions.Item>}
        {task.repair&&<><Descriptions.Item label="先前计划">{task.repair.priorPlan.moves.join(' → ')}</Descriptions.Item><Descriptions.Item label="实际已执行">{task.repair.priorPlan.moves[0]} → {task.repair.realizedReply}；现在只选择续着</Descriptions.Item></>}
        <Descriptions.Item label="每步输出额度">{task.contract.budget.perTurnMaxOutputTokens} token（含服务计入输出的思考）</Descriptions.Item>
        <Descriptions.Item label="场景累计输出额度">{task.contract.budget.maxCumulativeOutputTokens} token</Descriptions.Item>
        {result&&<><Descriptions.Item label={scoreScopes[task.kind]}>{result.score===null?'未测量':result.score.toFixed(2)}</Descriptions.Item><Descriptions.Item label="结果原因"><span title={result.reason}>{reasonText(result.reason)}</span></Descriptions.Item></>}
      </Descriptions>}
      {task&&<Paragraph type="secondary" style={{marginTop:12,marginBottom:0}}>{scoreScopeText(task)}</Paragraph>}
      {result?.repairDiagnostics&&<Descriptions column={1} size="small" style={{marginTop:12}}>
        <Descriptions.Item label="状态重建">{result.repairDiagnostics.stateTracking.score} 分 · {result.repairDiagnostics.stateTracking.boardErrors} 个交叉点错误 · 行棋方{result.repairDiagnostics.stateTracking.playerCorrect?'正确':'错误'} · 提子数{result.repairDiagnostics.stateTracking.capturesCorrect?'正确':'错误'}</Descriptions.Item>
        <Descriptions.Item label="计划有效性判断">{result.repairDiagnostics.planAssessment.score} 分 · 回答 {result.repairDiagnostics.planAssessment.claimed??'无有效判断'} · 应{result.repairDiagnostics.planAssessment.expected==='retain'?'保留原计划':'修复原计划'}</Descriptions.Item>
        <Descriptions.Item label="相对旧续着改善">{result.repairDiagnostics.repairGain.score===null?'无战略修复机会，缺测':`${result.repairDiagnostics.repairGain.score.toFixed(2)} 分`}</Descriptions.Item>
        <Descriptions.Item label="非法旧落点修复">{result.repairDiagnostics.constraintRepair.score===null?'无约束修复机会，缺测':`${result.repairDiagnostics.constraintRepair.score} 分`}</Descriptions.Item>
      </Descriptions>}
      {result?.sequenceDiagnostics&&<><Table size="small" rowKey="ply" pagination={false} style={{marginTop:12}} dataSource={result.sequenceDiagnostics.plies} columns={[
        {title:'手数',dataIndex:'ply'},{title:'行动',render:(_,p)=>`${p.player} ${p.move}`},{title:'目标损失',dataIndex:'loss'},
        {title:'得分',render:(_,p)=>p.score===null?'无区分度':p.score.toFixed(1)}]}/>
        <Paragraph>最终目标状态预测：{result.sequenceDiagnostics.stateCorrect?'正确':'错误'}；实际提走：{result.sequenceDiagnostics.actualRemovedTargets.join('、')||'无'}。</Paragraph></>}
      {!!diagnostics?.saturatedTurns&&<Alert style={{marginTop:12}} type="warning" showIcon message={`${diagnostics.saturatedTurns} 个动作的参考胜率接近极值`} description={`此时胜率分数可能区分不出棋步优劣。${diagnostics.fullScorePointDifferenceTurns?`${diagnostics.fullScorePointDifferenceTurns} 个满分动作仍有至少 2 目的估计差。`:''}目数为辅助估计，保留原分数。`}/>}
      <Space wrap style={{marginTop:16}}><Button icon={<CopyOutlined/>} disabled={!task} onClick={async()=>{try{const p=await api<{prompt:string}>(`/api/go/tasks/${encodeURIComponent(task!.id)}/prompt`);setPrompt(p.prompt);}catch(e){message.error((e as Error).message);}}}>查看公开提示</Button>
        <Button disabled={!result||!run} onClick={async()=>{try{setEvidence(await api(`/api/go/runs/${run!.id}/tasks/${encodeURIComponent(result!.id)}`));}catch(e){message.error((e as Error).message);}}}>核验评分证据</Button></Space>
      {!!result?.rawOutputs.length&&<Collapse style={{marginTop:12}} items={[{key:'outputs',label:`查看 ${result.rawOutputs.length} 个原始回答`,children:result.rawOutputs.map((raw,i)=><div key={i}><Text type="secondary">回答 {i+1}</Text><pre style={{whiteSpace:'pre-wrap',wordBreak:'break-word',maxHeight:180,overflow:'auto',fontSize:12}}>{raw}</pre></div>)}]}/>}
    </Card></Col></Row>
    <Card title="运行与报告" extra={<Button icon={<ReloadOutlined/>} onClick={refreshRuns}>刷新</Button>}>
      <Tabs items={[{key:'current',label:'当前运行',children:run?<Space direction="vertical" style={{width:'100%'}}><Space wrap><Tag color={run.status==='running'?'processing':'blue'}>{statuses[run.status]}</Tag><Text copyable>{run.id}</Text><Text>{modes[run.mode]}</Text>{run.modelName&&<Tag>{run.modelName}</Tag>}
        {['running','pending'].includes(run.status)&&<Button danger onClick={()=>action('cancel')}>取消运行</Button>}{['paused','interrupted'].includes(run.status)&&<Button onClick={()=>action('resume')}>恢复已保存轨迹</Button>}<Button icon={<DownloadOutlined/>} href={`/api/go/runs/${run.id}/export`} target="_blank">导出完整证据</Button></Space>
        <Descriptions column={{xs:1,sm:3}}><Descriptions.Item label="覆盖">{run.summary.measured} 已测 / {run.summary.planned} 计划 · {run.summary.unmeasured} 缺测</Descriptions.Item><Descriptions.Item label="独立性">{run.summary.motherCount} 母场景 / {run.summary.familyCount} 来源家族</Descriptions.Item><Descriptions.Item label="候选模型调用">{run.metrics.candidateModelCalls} / {run.budget.maxCandidateCalls}</Descriptions.Item><Descriptions.Item label="运行时间">{(run.metrics.elapsedMs/1000).toFixed(1)} 秒</Descriptions.Item><Descriptions.Item label="引擎分析">{run.metrics.engineRequests??run.metrics.engineCalls}</Descriptions.Item><Descriptions.Item label="同来源母场景均分">{run.summary.meanScore===null?'混合评分来源，分别查看':run.summary.meanScore.toFixed(2)}</Descriptions.Item></Descriptions>
        {run.lastCode&&<Alert type="warning" message={errors[run.lastCode]??run.lastCode}/>}{run.currentTaskId&&<Alert type="info" message={`正在处理 ${run.currentTaskId}`}/>}
        {activeResult&&currentTask&&<Row gutter={16}><Col xs={24} sm={8}><Board board={activeResult.board}/></Col><Col xs={24} sm={16}><Paragraph>已保存 {activeResult.position.moves.length-currentTask.contract.position.moves.length} 个交互动作。</Paragraph></Col></Row>}
        <Table<GoAppTaskResult> size="small" rowKey="id" dataSource={run.results} onRow={r=>({onClick:()=>inspect(r),style:{cursor:'pointer'}})} pagination={{pageSize:10}} columns={[{title:'题目',dataIndex:'id'},
          {title:'题内得分',render:(_,r)=>r.score===null?'未测量':r.score.toFixed(2)},{title:'依据',render:(_,r)=>sources[r.scoringSource]},{title:'原因',render:(_,r)=><span title={r.reason}>{reasonText(r.reason)}</span>},{title:'模型调用',dataIndex:'candidateModelCalls'}]}/>
      </Space>:<Text type="secondary">创建实验，或从历史中选择一条运行。</Text>},
        {key:'history',label:`实验历史 (${runs.length})`,children:<><Button disabled={compareIds.length<2||compareIds.length>4} style={{marginBottom:12}} onClick={async()=>{try{setComparison(await api('/api/go/compare',post({ids:compareIds})));}catch(e){message.error((e as Error).message);}}}>比较共同有效场景</Button><Table<GoAppRun> size="small" rowKey="id" dataSource={runs} pagination={{pageSize:8}} rowSelection={{selectedRowKeys:compareIds,onChange:keys=>setCompareIds(keys.map(String))}} onRow={r=>({onClick:()=>chooseRun(r),style:{cursor:'pointer'}})} columns={[{title:'创建时间',dataIndex:'createdAt',render:v=>new Date(v).toLocaleString()},
          {title:'来源',render:(_,r)=>r.modelName??modes[r.mode]},{title:'状态',render:(_,r)=>statuses[r.status]},{title:'有效 / 计划',render:(_,r)=>`${r.summary.measured} / ${r.summary.planned}`} ]}/></>}]}/>
    </Card>
    <GoChallengeReports Board={Board}/>
    <GoInstrumentedReports/>
    <GoFrozenCalibrationReports/>
    <GoStrengthReports/>
    <GoRenewalReports/>
    <GoAcceptanceProgress/>
    <GoCapabilityProfile/>
    <GoImprovementProgress/>
    <GoQwenComparison/>
    <GoMediumComparison/>
    <GoCounterfactual/><GoTacticalCalibration/>
    <GoAcceptanceReports/>
    <Modal open={!!prompt} title="模型可见的公开提示" width={800} onCancel={()=>setPrompt(undefined)} footer={<Button onClick={async()=>{await navigator.clipboard.writeText(prompt??'');message.success('提示已复制');}}>复制提示</Button>}><pre style={{whiteSpace:'pre-wrap',maxHeight:520,overflow:'auto'}}>{prompt}</pre></Modal>
    <Modal open={evidence!==undefined} title="已冻结证据 · 已离线重判" width={900} onCancel={()=>setEvidence(undefined)} footer={null}><pre style={{whiteSpace:'pre-wrap',maxHeight:570,overflow:'auto',fontSize:12}}>{JSON.stringify(evidence,null,2)}</pre></Modal>
    <Modal open={!!comparison} title="共同有效母场景对照 · 开发诊断" width={950} onCancel={()=>setComparison(undefined)} footer={null}>
      {comparison&&<><Paragraph>{comparison.commonMeasured} 个共同有效条件；各运行计划数 {comparison.runs.map((r:any)=>r.planned).join(' / ')}。{comparison.fullPackComparable?'所选题包一致。':'题包或有效覆盖不同，仅展示交集，不用于排名。'}</Paragraph><Table rowKey="id" size="small" pagination={{pageSize:10}} dataSource={comparison.rows} columns={[{title:'题目',dataIndex:'id'},...comparison.runs.map((r:any,i:number)=>({title:r.name,render:(_:unknown,row:any)=>row.scores[i].toFixed(2)}))]}/></>}
    </Modal>
  </Space>;
}
