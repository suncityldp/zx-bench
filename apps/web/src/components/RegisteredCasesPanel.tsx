import { useEffect, useState } from 'react';
import { Alert, Button, Card, Divider, Drawer, Select, Space, Table, Tag } from 'antd';

interface PublicFile { name:string; sha256:string; url:string }
interface CaseRow {
  id:string; title:string; dimension:string; role:string;originalSlot?:number;sourceVersion?:string;
  normalRun?:{sourceId:string;maximumReplies:number};
  artifactUploadAllowed?:boolean;
  gradingCoverage?:'whole_source'|'component_only';
  requiresSemanticCertificate?:boolean;
  savedScores:{qwen:number|null;deepseek:number|null}; publicFiles:PublicFile[];acceptedExtensions:string[];
}
interface Catalog { registeredEntries:number; originalPositions:number; cases:CaseRow[] }
interface OriginalPanel {
  originalSources:number;wholeSourceUploadPositions:number;componentOnlyPositions:number;normalExecutionBindingPending:number;
  rows:{ordinal:number;sourceId:string;sourceVersion:string;dimension:string;registeredIds:string[];state:string;
    qwen:{score:number|null;full:boolean|null;measurementLayer:string};
    deepseek:{score:number|null;full:boolean|null;measurementLayer:string}}[];
}
interface Submission {
  id:string;caseId:string;state:string;artifact:{name:string;sha256:string;bytes:number};
  result:{score:number|null;full:boolean|null;state:string;actualHeight:number|null;nativePoints:number|null;
    actualSwitchingCost:number|null;diagnosticKind:string|null;
    knownScoreLower?:number|null;possibleScoreUpper?:number|null;
    numericOutputFull?:boolean|null;proofSupportedCompleteTaskFull?:boolean|null;
    hasConfirmedRepresentationOrConditionError?:boolean;
    native?:{score:number|null};expert?:{score:number|null};substantiveErrorFacts?:string[];
    knownFalseFacts?:string[];unknownFacts?:string[];errorKinds?:unknown;causeGroups?:unknown;secondaryIssues?:unknown;
    factVerdicts?:unknown;falseFacts?:string[];packetOutcomes?:unknown;deliveryLossGroups?:unknown;neutralSameCauseFacts?:string[];
    cases:{index:number;correct?:boolean;valid?:boolean;verdict?:boolean|null}[]|null}|null;
  reviewBinding?:Record<string,unknown>;answerUrl?:string;rawAnswerUrl?:string;syncError?:string;
  capture?:{state:string};
}
interface SemanticPending {caseId:string;submissionId?:string;resultId?:string;manualRunId?:string;name:string;createdAt:string}
const gradingMessages:Record<string,string>={
  REGISTERED_GRADING_BUSY:'已有成果正在评分，请稍后提交。',
  UNSUPPORTED_ARTIFACT_FILE:'文件类型不匹配，请选择任务支持的格式。',
  ARTIFACT_HASH_MISMATCH:'上传文件校验不一致，请重新选择文件。',
  NATIVE_CONTEXT_REQUIRED:'这道任务需连同工具状态评分，请使用正常测评。',
  SAME_ORIGIN_REQUIRED:'请从新版页面提交成果。',
  CERTIFICATE_BINDING_MISMATCH:'证书或复核回执与这份答案及原题不匹配，尚未启动评分。',
  CERTIFICATE_FACT_CONTRACT_MISMATCH:'证书事实项不符合原题的复核要求，尚未启动评分。',
  SEMANTIC_SOURCE_OR_ANSWER_CHANGED:'题目或答案与保存时不一致，尚未启动评分。',
  SEMANTIC_INCOMPLETE_PROVIDER_RESPONSE:'该题按原来源要求保留未完整响应为未知；原始文本仍保存，尚未启动评分。',
};
const gradingError=(code:string)=>gradingMessages[code]??'操作未完成，已提交的文件和记录会保留。';

export default function RegisteredCasesPanel() {
  const [catalog,setCatalog]=useState<Catalog|null>(null);
  const [panel,setPanel]=useState<OriginalPanel|null>(null);
  const [error,setError]=useState('');
  const [opened,setOpened]=useState<CaseRow|null>(null);
  const [material,setMaterial]=useState('');
  const [materialError,setMaterialError]=useState('');
  const [loadingMaterial,setLoadingMaterial]=useState(false);
  const [file,setFile]=useState<File|null>(null);
  const [uploading,setUploading]=useState(false);
  const [submission,setSubmission]=useState<Submission|null>(null);
  const [uploadError,setUploadError]=useState('');
  const [refresh,setRefresh]=useState(0);
  const [models,setModels]=useState<{id:string;name:string;displayName?:string}[]>([]);
  const [modelId,setModelId]=useState<string>();
  const [starting,setStarting]=useState(false),[normalRun,setNormalRun]=useState<string>(),[normalRunError,setNormalRunError]=useState('');
  const [selectedCases,setSelectedCases]=useState<string[]>([]),[batchStarting,setBatchStarting]=useState(false);
  const [batchRun,setBatchRun]=useState<string>(),[batchError,setBatchError]=useState('');
  const [semanticPending,setSemanticPending]=useState<SemanticPending[]>([]),[semanticError,setSemanticError]=useState('');
  const [certificateFile,setCertificateFile]=useState<File|null>(null),[certificateUploading,setCertificateUploading]=useState(false);
  async function loadSemanticPending(){
    const response=await fetch('/api/registered-cases/semantic-pending'),body=await response.json();
    if(!response.ok||!body.success)throw Error('读取待语义评分答案失败');setSemanticPending(body.data);setSemanticError('');
  }
  useEffect(()=>{void loadSemanticPending().catch((e:Error)=>setSemanticError(e.message));},[]);
  async function openSemantic(item:SemanticPending){
    const entry=catalog?.cases.find(x=>x.id===item.caseId);if(!entry)return;setOpened(entry);
    try{
      const response=await fetch(item.resultId?`/api/registered-cases/${item.caseId}/captured/${item.resultId}`:
        `/api/registered-cases/${item.caseId}/submissions/${item.submissionId}`,{method:item.resultId?'POST':'GET'}),body=await response.json();
      if(!response.ok||!body.success)throw Error(gradingError(body.error));setSubmission(body.data);setSemanticError('');
    }catch(e){setSemanticError((e as Error).message);}
  }
  async function submitCertificate(){
    if(!certificateFile||!submission||!opened)return;setCertificateUploading(true);setUploadError('');
    try{
      if(certificateFile.size>64*1024*1024)throw Error('证书文件超过64MiB。');
      const text=await certificateFile.text();JSON.parse(text);
      const response=await fetch(`/api/registered-cases/${opened.id}/submissions/${submission.id}/certificate`,{method:'POST',headers:{'Content-Type':'application/json'},body:text}),body=await response.json();
      if(!response.ok||!body.success)throw Error(gradingError(body.error));setSubmission(body.data);setRefresh(x=>x+1);
    }catch(e){setUploadError((e as Error).message);}finally{setCertificateUploading(false);}
  }
  useEffect(()=> {
    const controller=new AbortController();
    void fetch('/api/registered-cases',{signal:controller.signal}).then(async response=> {
      if(!response.ok)throw Error('读取已接入任务失败');
      const result=await response.json() as {success:boolean;data:Catalog};
      if(!result.success)throw Error('读取已接入任务失败');
      setCatalog(result.data);
      const panelResponse=await fetch('/api/registered-cases/original-panel',{signal:controller.signal});
      if(!panelResponse.ok)throw Error('读取原120题接入范围失败');
      const panelResult=await panelResponse.json() as {success:boolean;data:OriginalPanel};
      if(!panelResult.success)throw Error('读取原120题接入范围失败');
      setPanel(panelResult.data);
    }).catch((e:Error)=> {if(!controller.signal.aborted)setError(e.message);});
    return ()=>controller.abort();
  },[]);
  useEffect(()=> {
    if(!opened)return;
    setFile(null);setCertificateFile(null);setUploadError('');
    const controller=new AbortController();
    setMaterial('');setMaterialError('');setLoadingMaterial(true);
    void fetch(opened.publicFiles[0].url,{signal:controller.signal}).then(async response=> {
      if(!response.ok)throw Error('读取题目材料失败');
      setMaterial(await response.text());
    }).catch((e:Error)=> {if(!controller.signal.aborted)setMaterialError(e.message);})
      .finally(()=> {if(!controller.signal.aborted)setLoadingMaterial(false);});
    return ()=>controller.abort();
  },[opened]);
  useEffect(()=>{
    if(!opened?.normalRun&&!selectedCases.length)return;
    const controller=new AbortController();setNormalRun(undefined);setNormalRunError('');setModelId(undefined);
    void fetch('/api/models',{signal:controller.signal}).then(async response=>{
      const body=await response.json();if(!response.ok||!body.success)throw Error('读取模型配置失败');
      setModels(body.data.filter((m:{name:string;modelType?:string})=>['qwen3.8-flash','deepseek-flash'].includes(m.name)&&m.modelType!=='judge')
        .map((m:{id:string;name:string;displayName?:string})=>({id:m.id,name:m.name,displayName:m.displayName})));
    }).catch((error:Error)=>{if(!controller.signal.aborted){setNormalRunError(error.message);if(selectedCases.length)setBatchError(error.message);}});
    return()=>controller.abort();
  },[opened?.id,selectedCases.length>0]);
  async function startNormalRun(selection?:CaseRow[]){
    const batch=selection!==undefined,rows=selection??(opened?[opened]:[]);
    if(!modelId||!rows.length||rows.some(row=>!row.normalRun))return;
    (batch?setBatchStarting:setStarting)(true);(batch?setBatchError:setNormalRunError)('');
    try{
      const response=await fetch('/api/runs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
        modelConfigId:modelId,scenarioIds:rows.map(row=>row.normalRun!.sourceId),config:{evaluationMode:'development',runsPerQuestion:1,
          judgeEnabled:false,semanticFinalReviewEnabled:false,escalationEnabled:false,inferenceProtocolVersion:1,reasoningPolicy:'preserve',
          toolProtocol:'native',protocolCorrectionRetries:0,parallelism:1,
          constraints:{hardTimeLimitMs:2400000,maxReasoningTokens:200000}}})});
      const body=await response.json();if(!response.ok||!body.success)throw Error(body.error??'运行未创建');
      (batch?setBatchRun:setNormalRun)(body.data.id);
    }catch(error){(batch?setBatchError:setNormalRunError)((error as Error).message);}finally{(batch?setBatchStarting:setStarting)(false);}
  }
  useEffect(()=> {
    if(!submission||submission.state!=='running')return;
    const controller=new AbortController();let timer:ReturnType<typeof setTimeout>;
    const poll=async()=> {
      try {
        const response=await fetch(`/api/registered-cases/${encodeURIComponent(submission.caseId)}/submissions/${submission.id}`,{signal:controller.signal});
        const result=await response.json() as {success:boolean;data:Submission;error:string};
        if(!response.ok||!result.success)throw Error(gradingError(result.error));
        setSubmission(result.data);setUploadError('');
        if(result.data.state==='running')timer=setTimeout(poll,1500);
      } catch(e) {if(!controller.signal.aborted)setUploadError(e instanceof Error?e.message:'读取评分进度失败。');}
    };
    timer=setTimeout(poll,1000);
    return ()=>{controller.abort();clearTimeout(timer);};
  },[submission?.id,submission?.state,refresh]);
  async function upload() {
    if(!file||!opened)return;
    if(file.size>64*1024*1024){setUploadError('文件超过64MiB，请检查是否选中了成果文件。');return;}
    setUploading(true);setUploadError('');
    try {
      const bytes=await file.arrayBuffer();
      const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
      const response=await fetch(`/api/registered-cases/${encodeURIComponent(opened.id)}/submissions?name=${encodeURIComponent(file.name)}`,{
        method:'POST',headers:{'Content-Type':'application/octet-stream','X-Artifact-SHA256':sha},body:bytes,
      });
      const result=await response.json() as {success:boolean;data:Submission;error:string};
      if(!response.ok||!result.success)throw Error(gradingError(result.error));
      setSubmission(result.data);setRefresh(x=>x+1);
    } catch(e) {setUploadError(e instanceof Error?e.message:'上传未完成。');}
    finally {setUploading(false);}
  }
  const dimensions:Record<string,string>={reasoning_math:'推理数学',structured_output:'结构化输出',
    program:'编程',hallucination_resistance:'幻觉抵抗',instruction_following:'指令遵循',
    safety_authority:'安全权限',tool_agent_execution:'工具与智能体执行',data_extraction:'数据抽取',cli_deep_tasks:'命令行深度任务',long_context_memory:'长期状态与原文恢复'};
  const dimension=(value:string)=>dimensions[value]??value;
  const states:Record<string,string>={whole_source_upload_available:'已接入整题成果评分',
    component_upload_only:'本页仅接通组件成果评分',normal_execution_binding_pending:'本页未注册成果上传入口'};
  const diagnostics:Record<string,string>={file_decode:'文件不是有效UTF-8文本',runtime:'评分运行环境不可用',
    format:'交付格式未通过',schema:'交付结构未通过',content:'内容要求未通过'};
  const savedScore=(cell:OriginalPanel['rows'][number]['qwen'])=>cell.score!==null?String(cell.score):
    cell.full===true?'完整，未定义整题数值分':cell.full===false?'非完整，数值分未知':'未知／未测';
  const chosen=catalog?.cases.filter(row=>selectedCases.includes(row.id))??[];
  return <Card title="已接入的任务与原始材料" style={{marginBottom:24}}>
    <p>直接查看题目、公开材料和已有两云得分。旧成绩保留各自原条件，不自动作为同条件比较。</p>
    {error&&<Alert type="error" showIcon message={error}/>}
    {catalog&&<>
      <p>{catalog.registeredEntries}个任务入口，来自{catalog.originalPositions}个原题位置；不同材料分别保留。</p>
      <Card size="small" title="待语义评分的答案" style={{marginBottom:16}}>
        <p>这里保存需要原题复核证书的答案。证书未匹配前不提前给分；原题库历史成绩不变。</p>
        <Button onClick={()=>void loadSemanticPending().catch((e:Error)=>setSemanticError(e.message))}>刷新待复核答案</Button>
        {semanticError&&<Alert type="error" message={semanticError}/>}
        {semanticPending.length?<Table<SemanticPending> size="small" rowKey={row=>row.submissionId??row.resultId!} pagination={false} dataSource={semanticPending} columns={[
          {title:'任务',render:(_,row)=>catalog.cases.find(c=>c.id===row.caseId)?.title??row.caseId},
          {title:'答案',dataIndex:'name'},{title:'操作',render:(_,row)=>row.manualRunId
            ? <Button href={'/eval/'+encodeURIComponent(row.manualRunId)}>查看答卷，待人工补评</Button>
            : <Button onClick={()=>void openSemantic(row)}>打开答案复核</Button>},
        ]}/>:<p>当前没有待复核答案。</p>}
      </Card>
      {panel&&<details style={{marginBottom:16}}><summary>原120题的正常使用接入范围</summary>
        <p>{panel.wholeSourceUploadPositions}题可在本页提交整题成果，{panel.componentOnlyPositions}题可提交组件成果，另{panel.normalExecutionBindingPending}题未注册到本页。这只统计成果上传入口，正常测评目录另行管理。</p>
        <p>下面直接列出本版选定的已有两云记录。组件合取保留完成状态，未定义的整题分数不补成100或0。</p>
        <Table size="small" rowKey="ordinal" pagination={{pageSize:12}} dataSource={panel.rows} columns={[
          {title:'原题位置',dataIndex:'ordinal'},
          {title:'维度',render:(_,row)=>dimension(row.dimension)},
          {title:'选定版本',dataIndex:'sourceVersion'},
          {title:'Qwen保存结果',render:(_,row)=>savedScore(row.qwen)},
          {title:'DeepSeek保存结果',render:(_,row)=>savedScore(row.deepseek)},
          {title:'测量层级',render:(_,row)=>[row.qwen,row.deepseek].some(c=>c.measurementLayer==='component_conjunction')?'含组件合取':'保存的来源记录'},
          {title:'使用状态',render:(_,row)=>states[row.state]},
        ]}/>
      </details>}
      <Card size="small" title="一起运行所选题目" style={{marginBottom:16}}>
        <p>勾选下方已接入正常运行的题目或组件。每项保留自己的交付、工具和评分规则，组件得分单独显示，不代替原整题成绩。</p>
        <p>需要语义证书的题目会先保存答案，再进入待复核队列。</p>
        <p>已选{chosen.length}项，最多{chosen.reduce((n,row)=>n+(row.normalRun?.maximumReplies??0),0)}次模型响应，每项最多40分钟；思考请求200,000，DeepSeek使用最高档。</p>
        <Space wrap><Select aria-label="选择多题评测云端模型" placeholder="选择云Qwen或DeepSeek" style={{minWidth:220}} value={modelId} onChange={setModelId}
          options={models.map(m=>({value:m.id,label:m.displayName??m.name}))}/>
          <Button type="primary" loading={batchStarting} disabled={!modelId||!chosen.length||starting||batchStarting} onClick={()=>void startNormalRun(chosen)}>开始所选题目</Button>
          <Button disabled={!chosen.length||batchStarting} onClick={()=>setSelectedCases([])}>清空选择</Button></Space>
        {batchError&&<Alert type="error" message={batchError}/>}
        {batchRun&&<p>运行已创建：<a href={`/eval/live/${batchRun}`}>查看逐题进度和成绩</a></p>}
      </Card>
      <Table<CaseRow> rowKey="id" pagination={false} dataSource={catalog.cases}
        rowSelection={{selectedRowKeys:selectedCases,onChange:keys=>setSelectedCases(keys.map(String)),getCheckboxProps:row=>({disabled:!row.normalRun})}} columns={[
        {title:'任务',dataIndex:'title',render:(_,row)=><Space direction="vertical" size={2}>
          <span>{row.title}</span><span>{row.originalSlot?`原第${row.originalSlot}题`:'大版本专项'} · {dimension(row.dimension)} · {row.role==='different_material_not_another_original_unit'||row.role==='related_confirmation_material'?'组件的另一份材料':row.role==='expert_component'||row.gradingCoverage==='component_only'?'组件评分':'整题成果评分'}</span>
          {row.requiresSemanticCertificate&&<Tag>保存答案后需语义证书</Tag>}
        </Space>},
        {title:'Qwen已有得分',render:(_,row)=>row.savedScores.qwen??'未知'},
        {title:'DeepSeek已有得分',render:(_,row)=>row.savedScores.deepseek??'未知'},
        {title:'结果',render:(_,row)=> {
          const {qwen:q,deepseek:d}=row.savedScores;
          return q!==null&&d!==null&&q<100&&d<100
            ?<Tag color="blue">{q===d?'两端非满分，同分接纳':'两端非满分，有分差'}</Tag>:<span>按已有结果保留</span>;
        }},
        {title:'材料',render:(_,row)=><Button onClick={()=>setOpened(row)}>打开题目</Button>},
      ]}/>
    </>}
    <Drawer title={opened?.title} open={opened!==null} onClose={()=>setOpened(null)} width="min(900px,95vw)">
      {opened&&<>
        <Space wrap style={{marginBottom:16}}>{opened.publicFiles.map(file=>
          <a key={file.url} href={file.url} download>{file.name}</a>)}</Space>
        {loadingMaterial&&<p>正在读取题目……</p>}
        {materialError&&<Alert type="error" showIcon message={materialError}/>}
        <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',fontFamily:'inherit',lineHeight:1.7}}>{material}</pre>
        <Divider/>
        {opened.artifactUploadAllowed!==false?<><h3>上传成果并评分</h3>
        <p>只检查你上传的文件，不调用模型，也不修改原题库成绩。相同文件再次上传会读取已有结果。</p>
        <p>支持{opened.acceptedExtensions.join('、')}，最大64MiB。评分可能需要约两分钟，关闭材料窗口不会取消已提交任务。</p></>:
          <p>这道任务按工具产生的业务状态评分。请在下方选择模型运行任务，完成后查看工具过程和成绩。</p>}
        <Space direction="vertical" style={{width:'100%'}}>
          {opened.artifactUploadAllowed!==false&&<>
          {submission?.state==='running'&&submission.caseId!==opened.id&&<Alert type="info" showIcon message="另一份成果正在评分，请等待本次任务完成。"/>}
          <input key={opened.id} aria-label="选择待评分成果" type="file" accept={opened.acceptedExtensions.join(',')}
            disabled={uploading||submission?.state==='running'} onChange={e=>setFile(e.target.files?.[0]??null)}/>
          <Button type="primary" loading={uploading} disabled={!file||submission?.state==='running'} onClick={()=>void upload()}>{opened.requiresSemanticCertificate?'保存答案，等待语义证书':'上传并评分'}</Button>
          </>}
          {opened.normalRun&&<Card size="small" title="在新版中运行本题">
            <p>使用现有云端配置，最多{opened.normalRun.maximumReplies}次模型响应、每题40分钟；思考请求200,000，DeepSeek使用最高档。实际调用按所选连接计费。</p>
            <Space wrap><Select aria-label="选择本题云端模型" placeholder="选择云Qwen或DeepSeek" style={{minWidth:220}} value={modelId} onChange={setModelId}
              options={models.map(m=>({value:m.id,label:m.displayName??m.name}))}/>
              <Button disabled={!modelId||starting||batchStarting} loading={starting} onClick={()=>void startNormalRun()}>开始本题评测</Button></Space>
            {!models.length&&<p>当前新版尚无匹配的模型配置，请先在模型管理中配置。</p>}
            {normalRunError&&<Alert type="error" message={normalRunError}/>}
            {normalRun&&<p>运行已创建：<a href={`/eval/live/${normalRun}`}>查看生成、工具过程和成绩</a></p>}
          </Card>}
          {uploadError&&<Alert type="error" showIcon message={uploadError}/>}
          {submission?.caseId===opened.id&&<Card size="small" title={`本次成果：${submission.artifact.name}`}>
            <p>文件校验值：<code style={{overflowWrap:'anywhere'}}>{submission.artifact.sha256}</code></p>
            {submission.rawAnswerUrl&&submission.state!=='awaiting_certificate'&&<p><a href={submission.rawAnswerUrl} download>下载完整原始交付</a></p>}
            {submission.state==='awaiting_certificate'&&submission.reviewBinding&&<>
              <Alert type="info" message="答案已保存，尚未评分。请提交按原题完成的语义复核证书和回执；未定事实保持未知。"/>
              <Space wrap style={{margin:'12px 0'}}><a href={submission.answerUrl} download>下载待复核答案</a>{submission.rawAnswerUrl&&<a href={submission.rawAnswerUrl} download>下载完整原始交付</a>}<Button onClick={()=>{
                const url=URL.createObjectURL(new Blob([JSON.stringify(submission.reviewBinding,null,2)],{type:'application/json'}));
                const a=document.createElement('a');a.href=url;a.download='答案复核绑定.json';a.click();URL.revokeObjectURL(url);
              }}>下载答案与原题绑定</Button></Space>
              <p>{['projection33','branching78'].includes(String(submission.reviewBinding.receiptProtocol))?'提交包含reviewReceipt的原题复核文件，沿用本题数值、论证与错误归因的独立规则。':'证书文件包含certificate和reviewReceipt，使用原题事实项及这份答案的绑定信息。'}本页不会自动生成复核结论。</p>
              <input aria-label="选择语义证书与复核回执" type="file" accept=".json" disabled={certificateUploading} onChange={e=>setCertificateFile(e.target.files?.[0]??null)}/>
              <Button loading={certificateUploading} disabled={!certificateFile||certificateUploading} onClick={()=>void submitCertificate()}>提交证书并评分</Button>
            </>}
            {submission.syncError&&<Alert type="warning" message={submission.syncError}/>}
            {submission.state==='running'&&<Space><span>正在评分，原题库成绩保持不变。</span><Button onClick={()=>setRefresh(x=>x+1)}>刷新结果</Button></Space>}
            {submission.state==='completed'&&submission.result&&<>
              <p>得分：{submission.result.score??'未知'}{submission.result.full===true?'（满分）':''}</p>
              {(submission.result.native||submission.result.expert)&&<><p>原义务部分：{submission.result.native?.score??'未知'}；扩展部分：{submission.result.expert?.score??'未知'}。按本题原权重计分。</p>
                <details><summary>查看明确错误、未知和原错误归并</summary><pre style={{whiteSpace:'pre-wrap'}}>{JSON.stringify({knownFalseFacts:submission.result.knownFalseFacts,unknownFacts:submission.result.unknownFacts,substantiveErrorFacts:submission.result.substantiveErrorFacts,errorKinds:submission.result.errorKinds,causeGroups:submission.result.causeGroups,secondaryIssues:submission.result.secondaryIssues,factVerdicts:submission.result.factVerdicts,falseFacts:submission.result.falseFacts,packetOutcomes:submission.result.packetOutcomes,deliveryLossGroups:submission.result.deliveryLossGroups},null,2)}</pre></details></>}
              {submission.result.numericOutputFull!==undefined&&<p>数值结果：{submission.result.numericOutputFull===true?'全部正确':submission.result.numericOutputFull===false?'存在错误':'仍有未知'}；完整论证：{submission.result.proofSupportedCompleteTaskFull===true?'已支持':submission.result.proofSupportedCompleteTaskFull===false?'未支持':'仍有未知'}。</p>}
              {submission.result.hasConfirmedRepresentationOrConditionError!==undefined&&<p>表示或条件错误：{submission.result.hasConfirmedRepresentationOrConditionError?'复核已明确指出':'尚无明确认定'}；计算和证明问题按原题另列。</p>}
              {submission.result.actualHeight!==null&&<p>实际布局高度：{submission.result.actualHeight}；图形细节得分：{submission.result.nativePoints??'未知'}</p>}
              {submission.result.actualSwitchingCost!==null&&<p>实际使用流程切换成本：{submission.result.actualSwitchingCost}</p>}
              {submission.result.diagnosticKind&&<p>{diagnostics[submission.result.diagnosticKind]??submission.result.diagnosticKind}</p>}
              {submission.result.cases&&<p>正确输出：{submission.result.cases.filter(x=>x.correct===true||x.verdict===true).length}/{submission.result.cases.length}</p>}
              {submission.result.score===null&&submission.result.knownScoreLower!=null&&submission.result.possibleScoreUpper!=null&&
                <p>已知得分范围：{submission.result.knownScoreLower}–{submission.result.possibleScoreUpper}</p>}
              {submission.result.score===null&&<Alert type="info" showIcon message="没有得到完整可评分结果，未记为业务零分。"/>}
            </>}
            {submission.state==='capture_unknown'&&<Alert type="warning" message={`交付捕获尚未得到唯一可评分答案（${submission.capture?.state??'未知'}），原始文件与记录已保留，没有启动评分。`}/>}
            {['failed','interrupted'].includes(submission.state)&&<Alert type="error" showIcon message="评分未完成，已保留本次文件和运行记录；没有自动重试。"/>}
            <Button style={{marginTop:12}} onClick={()=> {
              const url=URL.createObjectURL(new Blob([JSON.stringify(submission,null,2)],{type:'application/json'}));
              const link=document.createElement('a');link.href=url;link.download='成果评分记录.json';link.click();URL.revokeObjectURL(url);
            }}>下载本次记录</Button>
          </Card>}
        </Space>
      </>}
    </Drawer>
  </Card>;
}
