import crypto, {createHash} from 'node:crypto';
import {workspaceInstruction,workspaceTools,workspaceAction,workspaceProtocol,historyPolicy,submissionProof} from './office-workspace.mts';
import type {Submission} from './office-workspace.mts';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {waitForOfficeQuota,officeCacheOptions} from './office-quota.mts';
import {D1_VERSION,officeDifficultyOverrides,callModel, DEFAULT_EVALUATION_TIME_LIMIT_MS} from '../packages/core/dist/index.js';
import {createRequire} from 'node:module';
import {decryptApiKey} from '../apps/server/dist/modelSecrets.js';
import {OfficeLoopGuard,officeLoopPolicy,officeContextWindow,budgetObservation} from './office-loop-guard.mts';
import {shouldUseOpenAIResponsesApi} from '../packages/core/dist/model/caller.js';
import {officeFileProgram, parsesAsPython} from './office-file-program.mts';
import type {ModelChatMessage, ModelParams, ModelToolDefinition} from '@zxbench/types';

const root=fileURLToPath(new URL('../',import.meta.url));
const storage=JSON.parse(await fs.readFile(path.join(root,'OFFICE_STORAGE.json'),'utf8'));
const store=path.resolve(root,storage.officeDataRoot);
const python=process.env.ZXBENCH_OFFICE_PYTHON ?? (process.platform==='win32'?'python':'python3');

const rawArgs=process.argv.slice(2);
const positional=rawArgs.filter(arg=>!arg.startsWith('--'));
const flagArgs=rawArgs.filter(arg=>arg.startsWith('--'));
const flagValue=(prefix:string)=>flagArgs.find(arg=>arg.startsWith(prefix+'='))?.slice(prefix.length+1);

const caseId=positional[0];
const modelId=positional[1];
if(!modelId)throw Error('Usage: tsx scripts/office-anchor-file-run.mts <case ID> <model configuration ID> [suite] [--batch=<id>] [--max-reasoning-tokens=<n>]');
const suite=positional[2]??'formal-2.1.3';
if(!['development','formal','formal-1.1','formal-1.1.1','formal-1.2','formal-2.0','formal-2.1','formal-2.1.1','formal-2.1.2','formal-2.1.3'].includes(suite))throw Error('Unknown office file suite');

const batchIdRaw=flagValue('--batch')??process.env.ZXBENCH_OFFICE_BATCH_ID?.trim();
const batchId=batchIdRaw && batchIdRaw.trim() ? batchIdRaw.trim() : undefined;
const requiresBatch=suite==='formal-2.1'||suite==='formal-2.1.1'||suite==='formal-2.1.2'||suite==='formal-2.1.3';
if(requiresBatch&&!batchId)throw Error('Use --batch=<id> for this office run, shared across its cases');
if(batchId && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(batchId))throw Error('Invalid --batch identifier');

const maxReasoningRaw=flagValue('--max-reasoning-tokens')??process.env.ZXBENCH_OFFICE_MAX_REASONING_TOKENS;
let explicitMaxReasoning:number|undefined;
if(maxReasoningRaw!=null && maxReasoningRaw!==''){
  const parsed=Number(maxReasoningRaw);
  if(!Number.isInteger(parsed)||parsed<=0)throw Error('Invalid --max-reasoning-tokens value');
  explicitMaxReasoning=parsed;
}

const deferPanel=flagArgs.includes('--defer-panel');
const toolHistoryPolicy=historyPolicy(flagArgs);
const omitPriorToolReasoning=toolHistoryPolicy==='omit_prior_assistant_reasoning';

const hash=(data:Buffer|string)=>createHash('sha256').update(data).digest('hex');
const registryNames=suite.startsWith('formal-')?['file-release-'+suite.slice(7)+'.json']:suite==='formal'?['file-release.json']:['workflow-registry.json','file-cases.json','file-expansion.json','file-formulas.json'];
const catalogs=await Promise.all(registryNames.map(name=>fs.readFile(path.join(root,'data/office',name))));
const release=suite!=='development'?JSON.parse(catalogs[0].toString()):undefined;
const releaseHash=release?hash(catalogs[0]):undefined;
const catalog={cases:catalogs.flatMap(bytes=>JSON.parse(bytes.toString()).cases)};
const entry=catalog.cases.find((item:{id:string})=>item.id===caseId);
if(!entry)throw Error('Provide a registered office case ID');
if(suite==='formal-1.1'&&deferPanel){
  const erratum=JSON.parse(await fs.readFile(path.join(root,'data/office/extension-erratum.json'),'utf8'));
  if(erratum.parentReleaseSha256===releaseHash&&erratum.retired===entry.id){
    console.log('Retired from the first-response batch by source erratum: '+entry.id);
    process.exit(0);
  }
}
if(!release&&entry.id.startsWith('OFF-V2-')){
  const rubrics=JSON.parse(await fs.readFile(path.join(root,'data/office/file-rubrics.json'),'utf8'));
  if(!rubrics[entry.id])throw Error('Case held: the frozen source verifier lacks required reference evidence');
}
const image=(release?.candidateImage as string|undefined)??(suite==='formal-2.0'?'zxbench/office-files:2':'zxbench/office-files:1');
const inspection=spawnSync('docker',['image','inspect','--format','{{.Id}}',image],{encoding:'utf8'});
if(inspection.status!==0)throw Error('Build the office file image before inference: '+image);
const imageId=inspection.stdout.trim();
if(release&&(release.candidateImageId!==imageId||hash(await fs.readFile(path.join(store,entry.rubric.file)))!==entry.rubric.sha256))
  throw Error('Runtime or rubric differs from the frozen office release');

if(requiresBatch){
  const check=spawnSync(python,['-B','-X','utf8',path.join(root,'scripts/verify_office_2_1.py'),'--preflight','--suite',suite],
    {cwd:root,encoding:'utf8',windowsHide:true});
  if(check.status!==0)throw Error('Office preflight failed: '+(check.error?.message??check.stderr));
}
const {PrismaClient}=createRequire(new URL('../apps/server/package.json',import.meta.url))('@prisma/client');
const db=new PrismaClient();
const model=await db.modelConfig.findUniqueOrThrow({where:{id:modelId}}).finally(()=>db.$disconnect());
if(model.provider!=='openai'||model.modelType==='judge')throw Error('Select a tested model with an OpenAI-compatible Chat Completions configuration');
const {name,baseUrl}=model;
const normalizedProduct=name.replaceAll('.','_');
const product=/^[A-Za-z0-9_-]+(?: +[A-Za-z0-9_-]+)*$/.test(normalizedProduct)
  ? normalizedProduct : 'office-model-'+hash(JSON.stringify([name,baseUrl])).slice(0,16);
const key=model.apiKey?decryptApiKey(model.apiKey):undefined;
const storedParams:ModelParams=JSON.parse(model.defaultParams);
const redact=(value:string)=>key ? value.replaceAll(key,'[redacted]') : value;
const caseDir=entry.directory?path.join(store,entry.directory):path.join(root,entry.path);
const bytes=await fs.readFile(path.join(caseDir,'manifest.json'));
if(hash(bytes)!==entry.manifestSha256)throw Error('Office case manifest changed');
const manifest=JSON.parse(bytes.toString('utf8'));
const names=Object.keys(manifest.files);
for(const fileName of names){
  if(path.basename(fileName)!==fileName||hash(await fs.readFile(path.join(caseDir,'public',fileName)))!==manifest.files[fileName])
    throw Error('Office input changed: '+fileName);
}
const REQUEST_DIR_RE=/^[a-z0-9][a-z0-9_-]*-file-[A-Za-z0-9]+$/i;
const useD1=suite==='formal-2.1.3';
let difficultyVersion:string|undefined=useD1?D1_VERSION:undefined;
let inherited=false;
if(useD1||(deferPanel&&suite.startsWith('formal-'))){
  for(const previous of await fs.readdir(store,{withFileTypes:true})){
    if(!previous.isDirectory()||!REQUEST_DIR_RE.test(previous.name))continue;
    let prior;
    try{prior=JSON.parse(await fs.readFile(path.join(store,previous.name,'request.json'),'utf8'));}
    catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')continue;throw error;}
    if(useD1&&prior.modelConfigId===model.id&&prior.fileReleaseSha256===releaseHash&&prior.batchId===batchId){
      if((inherited&&prior.difficultyVersion!==difficultyVersion)||
        (prior.difficultyVersion!==undefined&&prior.difficultyVersion!==D1_VERSION))
        throw Error('Incompatible office difficulty contract in batch');
      difficultyVersion=prior.difficultyVersion;
      inherited=true;
    }
    if(deferPanel&&prior.modelConfigId===model.id&&prior.caseId===entry.id&&prior.manifestSha256===entry.manifestSha256
      &&prior.fileReleaseSha256===releaseHash&&(prior.batchId??undefined)===batchId){
      console.log('Existing frozen request: '+previous.name);
      process.exit(0);
    }
  }
}
if(difficultyVersion)officeDifficultyOverrides(difficultyVersion,release.cases);
if(deferPanel&&suite.startsWith('formal-')){
  const claims=path.join(store,'file-expansion-1.1','submission-claims');
  await fs.mkdir(claims,{recursive:true});
  const claim=path.join(claims,hash(model.id).slice(0,24)+(batchId?'-'+batchId:'')+'-'+entry.id+'-'+entry.manifestSha256+'.json');
  try{await fs.writeFile(claim,JSON.stringify({pid:process.pid,utc:new Date().toISOString()}),{flag:'wx'});}
  catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;console.log('Scheduled submission already claimed');process.exit(0);}
}
const directory=await fs.mkdtemp(path.join(store,'model-file-'));
const publicInputs=path.join(directory,'input');
const workspaceDir=path.join(directory,'workspace');
await fs.mkdir(publicInputs);
await fs.mkdir(workspaceDir);
for(const file of names){
  const content=await fs.readFile(path.join(caseDir,'public',file));
  if(hash(content)!==manifest.files[file])throw Error('Public input changed during staging');
  await fs.writeFile(path.join(publicInputs,file),content,{flag:'wx'});
}
const info=async(fileName:string)=>fs.readFile(path.join(publicInputs,fileName),'utf8');
const promptParts=[
  await info('任务说明.md'),
  ...(names.includes('数据字典.md')?[await info('数据字典.md')]:[]),
  '公开文件：'+names.join('、'),
  '请提交一个可直接执行的独立 Python 程序。正式运行时仅挂载只读 /input 与可写 /output，程序须从 /input 读取原件并将全部交付文件写入 /output（切勿依赖 /workspace 中的临时文件，切勿对 /output 根目录本身执行 shutil.rmtree(\'/output\')）。',
  ...(manifest.verifierArgument==='overlay-root'||manifest.verifierArgument==='overlay-file'
    ? ['注意：当前 /input 为只读挂载；所有需新建或更新的工作区相对路径（如 input/... 或 environment/...）请按相同相对路径写入 /output 下（如 /output/input/...）。'] : []),
  '探索阶段可多次调用 inspect_files（内含只读 /input 与跨轮持久可写的 /workspace，可在 /workspace 中增量编写与调试脚本及中间产物）。',
  workspaceInstruction,
];
const userPrompt=promptParts.join('\n\n');
const allowance=DEFAULT_EVALUATION_TIME_LIMIT_MS;
const cacheOptions=officeCacheOptions(flagArgs.includes('--cache-prompt'),baseUrl);
const params={...storedParams,extra:{...storedParams.extra,...cacheOptions},timeout:allowance,hardTimeoutMs:allowance,retryCount:0,outputLimitPolicy:'provider-context' as const};
const tools:ModelToolDefinition[]=[{type:'function',function:{name:'inspect_files',description:'Run Python against read-only /input and persistent read-write /workspace (preserved across turns; /tmp is discarded). Print relevant observations.',
  parameters:{type:'object',properties:{code:{type:'string'}},required:['code'],additionalProperties:false}}},...workspaceTools];
const save=(file:string,data:unknown)=>fs.writeFile(path.join(directory,file),JSON.stringify(data,null,2),{flag:'wx'});
const contextWindow=await officeContextWindow(baseUrl,name,key);
let deadline=Date.now()+allowance;
await save('request.json',{
  officeLoopPolicy,contextWindow,quotaPolicy:'same-turn-429-v1',...cacheOptions,
  modelConfigId:model.id,deadlineAt:deadline,caseId:entry.id,manifestSha256:entry.manifestSha256,fileReleaseSha256:releaseHash,
  name,product,baseUrl,imageId,params:{hardTimeoutMs:allowance},userPrompt,tools,
  ...(batchId?{batchId}:{}),
  ...(difficultyVersion?{difficultyVersion}:{}),
  ...(explicitMaxReasoning!=null?{maxReasoningTokens:explicitMaxReasoning}:{}),
  toolHistoryPolicy,workspaceProtocol,
});
console.log(directory);
try {
  const messages:ModelChatMessage[]=[{role:'user',content:userPrompt}];
  const loop=new OfficeLoopGuard();
  const config={id:model.id,name,baseUrl,provider:'openai' as const,apiKey:key,defaultParams:storedParams};
  const useResponses=shouldUseOpenAIResponsesApi({config,params,tools});
  let response;
  let toolTruncationRetried=false;
  let answerTruncationRetried=false;
  let submission:Submission|undefined;
  turns: for(let turn=1;;turn++){
    let streamRetried=false;
    let providerRetries=0;
    let retryKind='rate';
    for(let attempt=0;;attempt++){
      const remaining=deadline-Date.now();
      if(remaining<=0)throw Error('Office task deadline reached');
      const traceName='turn-'+turn+(attempt?'-'+retryKind+'-retry-'+attempt:'');
      try{
        response=await callModel({config,
          params:{...params,timeout:remaining,hardTimeoutMs:remaining,
            ...(loop.finalizing&&useResponses?{extra:{...params.extra,apiProtocol:'responses'}}:{})},
          userPrompt,messages,tools:loop.finalizing?undefined:tools,parallelToolCalls:false,
          exactNativeMessages:true,stream:true,retryUnsupportedStreamOptions:false,httpTimeoutMs:remaining,
          constraints:{hardTimeLimitMs:remaining,...(explicitMaxReasoning!=null?{maxReasoningTokens:explicitMaxReasoning}:{})},
          traceDirectory:path.join(directory,traceName)});
        const terminal=response.generationDiagnostics?.at(-1);
        await fs.appendFile(path.join(directory,'turn-usage.jsonl'),JSON.stringify({
          turn,attempt,callId:terminal?.callId,...response.usage,
        })+'\n');
        if(suite.startsWith('formal-')&&terminal?.stopSource==='stream_eof'&&!terminal.providerFinishReason){
          if(streamRetried)throw Error('Provider stream ended before the finish marker in turn '+turn);
          streamRetried=true;retryKind='stream';
          await save(traceName+'-stream-eof.json',{turn,attempt,at:new Date().toISOString(),remainingMs:deadline-Date.now()});
          continue;
        }
        break;
      }catch(error){
        const text=error instanceof Error?error.message:String(error);
        if(Date.now()>=deadline)throw error;
        const controller = new AbortController();
        const cancel = () => controller.abort();
        process.once('SIGINT', cancel);
        process.once('SIGTERM', cancel);
        let cooldown: number;
        try { cooldown=await waitForOfficeQuota(error,traceName,save,controller.signal); }
        finally { process.off('SIGINT', cancel); process.off('SIGTERM', cancel); }
        controller.signal.throwIfAborted();
        if(cooldown){
          deadline+=cooldown;
          retryKind='rate';
          continue;
        }
        const isTransientProvider=/Model API error 5\d\d|STOP_ENGINE_ERROR|internal_server_error|ECONNRESET|socket hang up/i.test(text);
        if(!isTransientProvider||providerRetries>=2)throw error;
        const waitMs=Math.min(30000,5000*2**providerRetries);
        if(deadline-Date.now()<=waitMs)throw error;
        providerRetries+=1;
        retryKind='provider';
        await save(traceName+'-provider-error.json',{turn,attempt,providerRetries,waitMs,message:redact(text),at:new Date().toISOString()});
        await new Promise(resolve=>setTimeout(resolve,waitMs));
      }
    }
    if(response.toolCalls?.length && !loop.finalizing){
      messages.push({role:'assistant',content:response.content,
        ...(omitPriorToolReasoning?{}:{reasoning_content:response.reasoningContent??''}),tool_calls:response.toolCalls});
      let used=response.usage.inputTokens+response.usage.outputTokens;
      if(omitPriorToolReasoning)used-=response.usage.reasoningTokens??0;
      for(const call of response.toolCalls){
        const action=workspaceAction(call,response.toolCalls.length);
        if(loop.finalizing || !loop.toolTime(deadline-Date.now())){
          if(!loop.finalizing){
            loop.finalizing=true;
            await fs.appendFile(path.join(directory,'office-loop.jsonl'),JSON.stringify({
              turn,remainingMs:deadline-Date.now(),reason:'time-reserve',skipped:true,finalizing:true,
            })+'\n');
          }
          messages.push({role:'tool',tool_call_id:call.id,content:'已进入交卷阶段，不再执行工具。'});
          continue;
        }
        let code:string;
        if(action)code=action.audit;
        else try{
          const parsed=JSON.parse(call.function.arguments);
          if(typeof parsed?.code!=='string')throw new SyntaxError('Expected JSON object with string code');
          code=parsed.code;
        }catch(error){
          if(error instanceof SyntaxError && suite.startsWith('formal-') && !toolTruncationRetried && deadline-Date.now()>15000){
            toolTruncationRetried=true;
            messages.push({role:'tool',tool_call_id:call.id||'truncated',content:JSON.stringify(
              error.message==='Expected JSON object with string code' ? {
                error:'INVALID_TOOL_ARGUMENTS',
                detail:'inspect_files 参数必须是 JSON 对象，且 code 字段必须是字符串。',
              } : {
                error:'TOOL_ARGUMENTS_TRUNCATED',
                detail:'上一轮 inspect_files 参数过长被截断导致 JSON 不完整。请改写简短的增量探测脚本，并将大段草稿脚本拆分写入 /workspace 后再测试。',
              }
            )});
            continue;
          }
          throw error;
        }
        const container='office-read-'+crypto.randomUUID();
        const read=spawnSync('docker',['run','--rm','--pull','never','--name',container,'--network','none','--read-only',
          '--user','65534:65534','--cap-drop','ALL','--security-opt','no-new-privileges','--memory','1g','--pids-limit','64',
          '--cpus','2','--tmpfs','/tmp:rw,nosuid,nodev,size=128m','--workdir','/tmp',
          '--mount','type=bind,src='+publicInputs+',dst=/input,readonly',
          '--mount','type=bind,src='+workspaceDir+',dst=/workspace'+(action?.submit?',readonly':''),
          '-i','--entrypoint','python',imageId,...(action?.entry??['-'])],
          {input:action?.input??code,encoding:'utf8',timeout:Math.max(1,loop.toolTime(deadline-Date.now())),maxBuffer:(action?.submit?16:1)*1024*1024,windowsHide:true});
        if(read.error)spawnSync('docker',['rm','--force',container],{stdio:'ignore'});
        if((read.error as NodeJS.ErrnoException|undefined)?.code==='ETIMEDOUT'&&Date.now()>=deadline){
          await save('inspection-timeout.json',{container,turn,toolCallId:call.id,deadline,observedAt:Date.now(),code:'ETIMEDOUT'});
          throw Error('Office task deadline reached');
        }
        if(read.status===125)throw Error('Office file inspection container unavailable');
        if(action && !read.error && read.status!==0 && read.status!==2)
          throw Error('Office workspace helper unavailable');
        if(action?.submit && read.status===0 && !read.error){
          submission=action.snapshot(read.stdout);
          break turns;
        }
        const files=loop.scan(python,workspaceDir,loop.toolTime(deadline-Date.now()));
        const revisions=Object.entries(files?.changed??{}).filter(([file])=>file.endsWith('.py')).slice(0,4);
        const observation=(read.stdout??'')+(read.stderr??'')+(read.error?.message??'')+
          (revisions.length?'\n/workspace SHA-256: '+JSON.stringify(revisions):'');
        const remMs=Math.max(0,deadline-Date.now());
        const {output,truncated,context}=budgetObservation(contextWindow,used,observation);
        used+=context.bytes+officeLoopPolicy.framingTokens;
        const decision=loop.observe(code,observation,read.status,files,remMs);
        if(context.finalize)loop.finalizing=true;
        await fs.appendFile(path.join(directory,'office-loop.jsonl'),JSON.stringify({
          turn,remainingMs:remMs,...decision,context,
          ...(context.finalize?{reason:'context-reserve',finalizing:true,guidance:officeLoopPolicy.finalInstruction}:{}),
        })+'\n');
        const remainingSeconds=Math.floor(remMs/1000);
        const budget={
          turn,
          remainingSeconds,
          remainingMinutes:Number((remMs/60000).toFixed(1)),
          guidance:loop.finalizing?officeLoopPolicy.finalInstruction:decision.guidance,
        };
        messages.push({role:'tool',tool_call_id:call.id,content:JSON.stringify({exitCode:read.status,output,truncated,budget})});
      }
      if(loop.finalizing)messages.push({role:'user',content:officeLoopPolicy.finalInstruction});
      continue;
    }

    const rawAnswer=response.content.trim();
    const extracted=officeFileProgram(rawAnswer,python);
    const validPython=parsesAsPython(extracted,python);
    if(response.finishReason==='length'&&!validPython){
      if(!answerTruncationRetried&&deadline-Date.now()>15000){
        answerTruncationRetried=true;
        // Re-sending an incomplete program can overflow the next request.
        loop.finalizing=true;
        messages.push({role:'user',content:'上一条回复因输出长度限制被截断，代码不完整。请结合你已在 /workspace 中验证过的思路，直接输出一个精简、完整且通过语法检查的独立 Python 代码块（从 /input 读取原件并写入 /output），不要附带冗长说明。'});
        continue;
      }
      await save('response.json',{answer:rawAnswer,finishReason:response.finishReason,usage:response.usage,truncatedUnparseable:true});
      throw Error('Model output truncated by length before a complete Python program was produced');
    }
    break;
  }
  if(Date.now()>=deadline)throw Error('Office task deadline reached');
  const answer=response!.content.trim();
  await save('response.json',{answer,finishReason:response!.finishReason,usage:response!.usage,
    ...(submission?{submission:submissionProof(submission)}:{})});
  if(!submission && !answer && response!.generationDiagnostics?.at(-1)?.stopSource==='stream_eof' && response!.finishReason==='unknown')
    throw Error('Stream ended without a final answer or provider finish marker');
  const candidate=path.join(directory,'candidate.py');
  const program=submission?.program??officeFileProgram(answer,python);
  await fs.writeFile(candidate,program,{flag:'wx'});
  const execution=spawnSync(python,['-B','-X','utf8',path.join(root,'scripts/office_file_candidate.py'),
    '--case',entry.id,'--product',product,'--candidate',candidate,'--image',imageId,'--provenance','candidate','--suite',suite,'--model-request',path.basename(directory),
    ...(batchId?['--batch',batchId]:[]),
    ...(deferPanel?['--defer-panel']:[])],
    {cwd:root,encoding:'utf8',windowsHide:true});
  await save('execution-link.json',{status:execution.status,stdout:execution.stdout,stderr:execution.stderr});
  if(execution.status!==0)throw Error('Office artifact runner failed');
  console.log(execution.stdout.trim());
} catch(error){
  const message=error instanceof Error?error.message:String(error);
  const sanitized=redact(message);
  await save('failure.json',{message:sanitized});
  if(sanitized.includes('timed out')||sanitized==='Office task deadline reached'){
    const measured=spawnSync(python,['-B','-X','utf8',path.join(root,'scripts/office_file_timeout.py'),directory],{encoding:'utf8',windowsHide:true});
    if(measured.status===0)console.log(measured.stdout.trim());
    else throw Error(sanitized);
  }else if(suite.startsWith('formal-')&&error instanceof SyntaxError){
    const measured=spawnSync(python,['-B','-X','utf8',path.join(root,'scripts/office_file_timeout.py'),directory,'--invalid-tool-call'],{encoding:'utf8',windowsHide:true});
    if(measured.status===0)console.log(measured.stdout.trim());else throw Error(sanitized);
  }else if(suite.startsWith('formal-')&&sanitized==='Model output truncated by length before a complete Python program was produced'){
    const measured=spawnSync(python,['-B','-X','utf8',path.join(root,'scripts/office_file_timeout.py'),directory,'--truncated-answer'],{encoding:'utf8',windowsHide:true});
    if(measured.status===0)console.log(measured.stdout.trim());else throw Error(sanitized);
  }else throw Error(sanitized);
}
