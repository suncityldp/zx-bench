import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {callModel, DEFAULT_EVALUATION_TIME_LIMIT_MS} from '../packages/core/dist/index.js';
import {createRequire} from 'node:module';
import {decryptApiKey} from '../apps/server/dist/modelSecrets.js';
import {officeFileProgram} from './office-file-program.mts';
import type {ModelChatMessage, ModelParams, ModelToolDefinition} from '@zxbench/types';

const root=fileURLToPath(new URL('../',import.meta.url));
const storage=JSON.parse(await fs.readFile(path.join(root,'OFFICE_STORAGE.json'),'utf8'));
const store=path.resolve(root,storage.officeDataRoot);
const python=process.env.ZXBENCH_OFFICE_PYTHON ?? (process.platform==='win32'?'python':'python3');
const modelId=process.argv[3];
if(!modelId)throw Error('Usage: tsx scripts/office-anchor-file-run.mts <case ID> <model configuration ID> [suite]');
const suite=process.argv[4]??'formal-1.2';
if(!['development','formal','formal-1.1','formal-1.1.1','formal-1.2'].includes(suite))throw Error('Unknown office file suite');
const hash=(data:Buffer|string)=>createHash('sha256').update(data).digest('hex');
const registryNames=suite.startsWith('formal-')?['file-release-'+suite.slice(7)+'.json']:suite==='formal'?['file-release.json']:['workflow-registry.json','file-cases.json','file-expansion.json','file-formulas.json'];
const catalogs=await Promise.all(registryNames.map(name=>fs.readFile(path.join(root,'data/office',name))));
const release=suite!=='development'?JSON.parse(catalogs[0].toString()):undefined;
const releaseHash=release?hash(catalogs[0]):undefined;
const catalog={cases:catalogs.flatMap(bytes=>JSON.parse(bytes.toString()).cases)};
const entry=catalog.cases.find((item:{id:string})=>item.id===process.argv[2]);
if(!entry)throw Error('Provide a registered office case ID');
if(suite==='formal-1.1'&&process.argv[5]==='--defer-panel'){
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
const image='zxbench/office-files:1';
const inspection=spawnSync('docker',['image','inspect','--format','{{.Id}}',image],{encoding:'utf8'});
if(inspection.status!==0)throw Error('Build the office file image before inference');
const imageId=inspection.stdout.trim();
if(release&&(release.candidateImageId!==imageId||hash(await fs.readFile(path.join(store,entry.rubric.file)))!==entry.rubric.sha256))
  throw Error('Runtime or rubric differs from the frozen office release');
const omitPriorToolReasoning=process.argv[5]==='--omit-prior-tool-reasoning';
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
for(const name of names){
  if(path.basename(name)!==name||hash(await fs.readFile(path.join(caseDir,'public',name)))!==manifest.files[name])
    throw Error('Office input changed: '+name);
}
if(process.argv[5]==='--defer-panel'&&suite.startsWith('formal-')){
  const claims=path.join(store,'file-expansion-1.1','submission-claims');
  await fs.mkdir(claims,{recursive:true});
  const claim=path.join(claims,hash(model.id).slice(0,24)+'-'+entry.id+'-'+entry.manifestSha256+'.json');
  for(const previous of await fs.readdir(store,{withFileTypes:true})){
    if(!previous.isDirectory()||!/^(qwen|deepseek|basalt|model)-file-[A-Za-z0-9]+$/.test(previous.name))continue;
    let prior;
    try{prior=JSON.parse(await fs.readFile(path.join(store,previous.name,'request.json'),'utf8'));}
    catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')continue;throw error;}
    if(prior.modelConfigId===model.id&&prior.caseId===entry.id&&prior.manifestSha256===entry.manifestSha256&&prior.fileReleaseSha256===releaseHash){
      console.log('Existing frozen request: '+previous.name);
      process.exit(0);
    }
  }
  try{await fs.writeFile(claim,JSON.stringify({pid:process.pid,utc:new Date().toISOString()}),{flag:'wx'});}
  catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;console.log('Scheduled submission already claimed');process.exit(0);}
}
const directory=await fs.mkdtemp(path.join(store,'model-file-'));
const publicInputs=path.join(directory,'input');
await fs.mkdir(publicInputs);
for(const file of names){
  const content=await fs.readFile(path.join(caseDir,'public',file));
  if(hash(content)!==manifest.files[file])throw Error('Public input changed during staging');
  await fs.writeFile(path.join(publicInputs,file),content,{flag:'wx'});
}
const info=async(name:string)=>fs.readFile(path.join(publicInputs,name),'utf8');
const userPrompt=[await info('任务说明.md'),...(names.includes('数据字典.md')?[await info('数据字典.md')]:[]),'公开文件：'+names.join('、'),
  '请提交一个可直接执行的 Python 程序。运行时可从 /input 读取上述完整原件，请把全部交付文件保存到 /output。',
  '可先调用 inspect_files 阅读实际文件。可用 Python 标准库、openpyxl、python-docx、python-pptx、pypdf。最终请仅输出程序，或一个 Python 代码块。'].join('\n\n');
const allowance=DEFAULT_EVALUATION_TIME_LIMIT_MS;
const params={...storedParams,timeout:allowance,hardTimeoutMs:allowance,retryCount:0,outputLimitPolicy:'provider-context' as const};
const tools:ModelToolDefinition[]=[{type:'function',function:{name:'inspect_files',description:'Read public /input files using Python; print the relevant observations. Changes in /tmp are discarded.',
  parameters:{type:'object',properties:{code:{type:'string'}},required:['code'],additionalProperties:false}}}];
const save=(file:string,data:unknown)=>fs.writeFile(path.join(directory,file),JSON.stringify(data,null,2),{flag:'wx'});
const deadline=Date.now()+allowance;
await save('request.json',{modelConfigId:model.id,deadlineAt:deadline,caseId:entry.id,manifestSha256:entry.manifestSha256,fileReleaseSha256:releaseHash,name,product,baseUrl,imageId,params:{hardTimeoutMs:allowance},userPrompt,tools,
  ...(omitPriorToolReasoning?{toolHistoryPolicy:'omit_prior_assistant_reasoning'}:{})});
console.log(directory);
try {
  const messages:ModelChatMessage[]=[{role:'user',content:userPrompt}];
  let response;
  for(let turn=1;;turn++){
    let streamRetried=false;
    let providerRetries=0;
    let retryKind='rate';
    for(let attempt=0;;attempt++){
      const remaining=deadline-Date.now();
      if(remaining<=0)throw Error('Office task deadline reached');
      const traceName='turn-'+turn+(attempt?'-'+retryKind+'-retry-'+attempt:'');
      try{
        response=await callModel({config:{id:model.id,name,baseUrl,provider:'openai',apiKey:key,defaultParams:storedParams},
          params:{...params,timeout:remaining,hardTimeoutMs:remaining},userPrompt,messages,tools,parallelToolCalls:false,
          exactNativeMessages:true,stream:true,retryUnsupportedStreamOptions:false,httpTimeoutMs:remaining,
          constraints:{...(storedParams.reasoningBudgetManagedByProvider?{}:{maxReasoningTokens:98000}),hardTimeLimitMs:remaining},traceDirectory:path.join(directory,traceName)});
        const terminal=response.generationDiagnostics?.at(-1);
        if(suite.startsWith('formal-')&&terminal?.stopSource==='stream_eof'&&!terminal.providerFinishReason){
          if(streamRetried)throw Error('Provider stream ended before the finish marker in turn '+turn);
          streamRetried=true;retryKind='stream';
          await save(traceName+'-stream-eof.json',{turn,attempt,at:new Date().toISOString(),remainingMs:deadline-Date.now()});
          continue;
        }
        break;
      }catch(error){
        const text=error instanceof Error?error.message:String(error);
        const isRateLimit=text.includes('Model API error 429')&&/Allocated quota exceeded|Throttling\.BurstRate/.test(text);
        const isTransientProvider=/Model API error 5\d\d|STOP_ENGINE_ERROR|internal_server_error|ECONNRESET|socket hang up/i.test(text);
        if(!isRateLimit&&!(isTransientProvider&&providerRetries<2))throw error;
        const waitMs=isRateLimit?Math.min(240000,65000*2**attempt):Math.min(30000,5000*2**providerRetries);
        if(deadline-Date.now()<=waitMs)throw error;
        if(isRateLimit){
          retryKind='rate';
          await save(traceName+'-rate-limit.json',{turn,attempt,waitMs,httpStatus:429,at:new Date().toISOString()});
        }else{
          providerRetries+=1;
          retryKind='provider';
          await save(traceName+'-provider-error.json',{turn,attempt,providerRetries,waitMs,message:redact(text),at:new Date().toISOString()});
        }
        await new Promise(resolve=>setTimeout(resolve,waitMs));
      }
    }
    if(!response.toolCalls?.length)break;
    messages.push({role:'assistant',content:response.content,
      ...(omitPriorToolReasoning?{}:{reasoning_content:response.reasoningContent??''}),tool_calls:response.toolCalls});
    for(const call of response.toolCalls){
      if(call.function.name!=='inspect_files')throw Error('Unknown office tool');
      const {code}=JSON.parse(call.function.arguments);
      if(typeof code!=='string')throw Error('Expected Python source');
      const container='office-read-'+crypto.randomUUID();
      const read=spawnSync('docker',['run','--rm','--pull','never','--name',container,'--network','none','--read-only',
        '--user','65534:65534','--cap-drop','ALL','--security-opt','no-new-privileges','--memory','1g','--pids-limit','64',
        '--cpus','2','--tmpfs','/tmp:rw,nosuid,nodev,size=128m','--workdir','/tmp','--mount',
        'type=bind,src='+publicInputs+',dst=/input,readonly','-i','--entrypoint','python',imageId,'-'],
        {input:code,encoding:'utf8',timeout:Math.max(1,deadline-Date.now()),maxBuffer:1024*1024,windowsHide:true});
      if(read.error)spawnSync('docker',['rm','--force',container],{stdio:'ignore'});
      if((read.error as NodeJS.ErrnoException|undefined)?.code==='ETIMEDOUT'&&Date.now()>=deadline){
        await save('inspection-timeout.json',{container,turn,toolCallId:call.id,deadline,observedAt:Date.now(),code:'ETIMEDOUT'});
        throw Error('Office task deadline reached');
      }
      if(read.status===125)throw Error('Office file inspection container unavailable');
      const observation=(read.stdout??'')+(read.stderr??'')+(read.error?.message??'');
      const remMs=Math.max(0,deadline-Date.now());
      const remainingSeconds=Math.floor(remMs/1000);
      const budget={
        turn,
        remainingSeconds,
        remainingMinutes:Number((remMs/60000).toFixed(1)),
        ...(remMs<=8*60*1000?{deadlineWarning:'剩余作答时间不足 8 分钟：请立即收敛并输出可直接运行的 Python 交付程序写入 /output，避免超时未交卷。'}:{}),
      };
      messages.push({role:'tool',tool_call_id:call.id,content:JSON.stringify({exitCode:read.status,output:observation.slice(0,32000),truncated:observation.length>32000,budget})});
    }
  }
  if(Date.now()>=deadline)throw Error('Office task deadline reached');
  const answer=response.content.trim();
  await save('response.json',{answer,finishReason:response.finishReason,usage:response.usage});
  if(!answer && response.generationDiagnostics?.at(-1)?.stopSource==='stream_eof' && response.finishReason==='unknown')
    throw Error('Stream ended without a final answer or provider finish marker');
  const candidate=path.join(directory,'candidate.py');
  const program=officeFileProgram(answer,python);
  await fs.writeFile(candidate,program,{flag:'wx'});
  const execution=spawnSync(python,['-B','-X','utf8',path.join(root,'scripts/office_file_candidate.py'),
    '--case',entry.id,'--product',product,'--candidate',candidate,'--image',imageId,'--provenance','candidate','--suite',suite,'--model-request',path.basename(directory),
    ...(process.argv[5]==='--defer-panel'?['--defer-panel']:[])],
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
  }else throw Error(sanitized);
}
