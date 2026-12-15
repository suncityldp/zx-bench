import fs from 'node:fs/promises';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {callModel} from '../packages/core/dist/model/caller.js';
import {officeCloudProfile} from './office-cloud-profile.mjs';
import type {ModelChatMessage,ModelToolDefinition} from '@zxbench/types';

const [provider,caseDir,run,attempt]=process.argv.slice(2);
if(!provider||!/^[a-z0-9][a-z0-9_-]*$/i.test(provider))throw Error('Unknown office reviewer: '+provider);
const {name,baseUrl,key}=await officeCloudProfile(provider);
const policy=await fs.readFile(path.join(caseDir,'private','panel.txt'),'utf8');
const criteria=JSON.parse(await fs.readFile(path.join(caseDir,'private','criteria.json'),'utf8')) as {id:string;score:number;criterion:string}[];
const files=(await fs.readdir(path.join(caseDir,'public'))).filter(n=>!['任务说明.md','数据字典.md'].includes(n));
const prompt=await fs.readFile(path.join(caseDir,'public','任务说明.md'),'utf8');
const listing=JSON.parse(await fs.readFile(path.join(run,'receipt','office-receipt.json'),'utf8'));
const manifest=JSON.parse(await fs.readFile(path.join(caseDir,'manifest.json'),'utf8'));
const dir=path.join(run,'panel-'+provider+'-'+attempt);
await fs.mkdir(dir);
const allowance=3600000;
const providerExtra=provider==='qwen'
  ? {enable_thinking:true,thinking_budget:200000,preserve_thinking:true}
  : provider==='deepseek'
    ? {thinking:{type:'enabled'},reasoning_effort:'max'}
    : undefined;
const params={timeout:allowance,hardTimeoutMs:allowance,retryCount:0,outputLimitPolicy:'provider-context' as const,
  ...(providerExtra?{reasoningBudgetManagedByProvider:true,extra:providerExtra}:{})};
const tools:ModelToolDefinition[]=[{type:'function',function:{name:'inspect_delivery',description:'Read actual sealed files with Python. /submitted contains the delivery, /materials contains original sources, /values contains LibreOffice recalculated copies when available. Use openpyxl, python-docx, python-pptx, pypdf or standard library. Print relevant evidence.',
  parameters:{type:'object',properties:{code:{type:'string'}},required:['code'],additionalProperties:false}}}];
const userPrompt=JSON.stringify({workplaceRequest:prompt,sourceFiles:files,numberOfSubmittedFiles:listing.fileCount,
  evidenceGuide:'The /values directory contains recalculated workbooks and embedded-text.json with offline OCR from submitted Office images, linked by file and part. Inspect native charts or image text when chart criteria apply. OCR may be incomplete.',criteria});
const messages:ModelChatMessage[]=[{role:'system',content:policy},{role:'user',content:userPrompt}];
const deadline=Date.now()+allowance;
let inspected=false;
await fs.writeFile(path.join(dir,'request.json'),JSON.stringify({reviewer:name,policy,criteria,imageId:manifest.inspectorImage,params,userPrompt},null,2));
type Vote={id:string;met:boolean;evidence:string};
function ballot(text:string):Vote[]|undefined{
  let body;
  try{body=JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*/i,'').replace(/\s*\x60{3}$/,''));}catch{return;}
  if(Array.isArray(body?.verdicts)&&body.verdicts.every((v:Vote)=>v&&typeof v.id==='string'&&typeof v.met==='boolean'&&typeof v.evidence==='string'&&v.evidence.trim()))
    return body.verdicts;
  return undefined;
}
const expected=new Set(criteria.map(c=>c.id));
function identifiers(votes:Vote[]){
  const got=new Set(votes.map(v=>v.id));
  return {missing:[...expected].filter(id=>!got.has(id)),unexpected:[...got].filter(id=>!expected.has(id))};
}
// A stopped reviewer can confirm a clerical identifier correction on its own first ballot.
// Its original decisions and observations remain byte-for-byte intact.
for(const previous of (await fs.readdir(run)).filter(s=>s.startsWith('panel-'+provider+'-')&&s!==path.basename(dir)).sort()){
  const prev=path.join(run,previous), files=await fs.readdir(prev);
  const answerFile=files.filter(f=>/^answer-\d+\.txt$/.test(f)).sort((a,b)=>Number(a.match(/\d+/)![0])-Number(b.match(/\d+/)![0]))[0];
  if(!answerFile)continue;
  const source=await fs.readFile(path.join(prev,answerFile),'utf8'), votes=ballot(source);
  if(!votes||votes.length!==criteria.length||new Set(votes.map(v=>v.id)).size!==votes.length)continue;
  const {missing,unexpected}=identifiers(votes);
  if(missing.length!==1||unexpected.length!==1)continue;
  const inspections=files.filter(f=>/^inspection-\d+-/.test(f)&&Number(f.split('-')[1])<Number(answerFile.match(/\d+/)![0]));
  let priorInspection=false;
  for(const f of inspections)if(JSON.parse(await fs.readFile(path.join(prev,f),'utf8')).exitCode===0){priorInspection=true;break;}
  if(!priorInspection)continue;
  const priorRequest=JSON.parse(await fs.readFile(path.join(prev,'request.json'),'utf8'));
  if(priorRequest.reviewer!==name||priorRequest.policy!==policy||priorRequest.userPrompt!==userPrompt)throw Error('Reviewer correction source mismatch');
  const vote=votes.find(v=>v.id===unexpected[0])!;
  const correction=JSON.stringify({instruction:'Your prior ballot has one unrecognized criterion identifier. Confirm only if your quoted observation and decision addressed this exact missing criterion. Return {"confirmed":true,"id":"the exact missing identifier"} if so, otherwise {"confirmed":false}. All prior evidence and decisions will be preserved.',priorVote:vote,missingCriterion:criteria.find(c=>c.id===missing[0])});
  const reply=await callModel({config:{id:name,name,baseUrl,provider:'openai',apiKey:key,defaultParams:params},params,
    userPrompt:correction,messages:[{role:'system',content:policy},{role:'user',content:correction}],exactNativeMessages:true,
    stream:true,retryUnsupportedStreamOptions:false,httpTimeoutMs:allowance,constraints:{maxReasoningTokens:200000,hardTimeLimitMs:allowance},traceDirectory:path.join(dir,'identifier-confirmation')});
  const provenance={source:previous+'/'+answerFile,sourceSha256:createHash('sha256').update(source).digest('hex'),correction,answer:reply.content,finishReason:reply.finishReason};
  await fs.writeFile(path.join(dir,'identifier-confirmation.json'),JSON.stringify(provenance,null,2),{flag:'wx'});
  let confirmation;
  try{confirmation=JSON.parse(reply.content.trim().replace(/^\x60{3}(?:json)?\s*/i,'').replace(/\s*\x60{3}$/,''));}catch{break;}
  if(confirmation?.confirmed===true&&confirmation.id===missing[0]&&reply.generationDiagnostics?.at(-1)?.stopSource==='provider'){
    vote.id=confirmation.id;
    await fs.writeFile(path.join(dir,'verdicts.json'),JSON.stringify({reviewer:name,verdicts:votes,identifierCorrection:provenance},null,2),{flag:'wx'});
    process.exit(0);
  }
  break;
}
for(let turn=1;;turn++){
  let response;
  let retryEmptyToolEnvelope=false;
  for(let attempt=0;;attempt++){
    const ms=deadline-Date.now();
    if(ms<=0)throw Error('Office reviewer deadline reached');
    try{
      response=await callModel({config:{id:name,name,baseUrl,provider:'openai',apiKey:key,defaultParams:params},
        params:{...params,timeout:ms,hardTimeoutMs:ms},userPrompt,messages,tools,exactNativeMessages:true,parallelToolCalls:false,
        stream:true,retryUnsupportedStreamOptions:false,httpTimeoutMs:ms,constraints:{maxReasoningTokens:200000,hardTimeLimitMs:ms},
        traceDirectory:path.join(dir,'turn-'+turn+(attempt?'-retry-'+attempt:''))});
      const emptyEnvelope=response.finishReason==='tool_calls'&&(
        response.toolCallError==='EMPTY_TOOL_CALL_ENVELOPE'||(response.toolCalls?.length&&response.toolCalls.every(call=>
          !call.id&&!call.function.name&&['','{}'].includes(call.function.arguments.trim())
        ))
      );
      if(emptyEnvelope){
        if(retryEmptyToolEnvelope)throw Error('Office reviewer returned an empty tool envelope twice');
        retryEmptyToolEnvelope=true;
        continue;
      }
      break;
    }catch(error){
      const message=String(error).replaceAll(key,'[redacted]');
      const delay=Math.min(240000,65000*2**attempt);
      if(!message.includes('Model API error 429')||!(/Allocated quota exceeded|Throttling\.BurstRate/.test(message))||deadline-Date.now()<=delay)throw Error(message);
      await new Promise(resolve=>setTimeout(resolve,delay));
    }
  }
  messages.push({role:'assistant',content:response.content,reasoning_content:response.reasoningContent??'',...(response.toolCalls?.length?{tool_calls:response.toolCalls}:{})});
  if(response.toolCalls?.length){
    for(const call of response.toolCalls){
      if(call.function.name!=='inspect_delivery')throw Error('Unknown reviewer tool');
      const code=JSON.parse(call.function.arguments).code;
      const container='office-review-'+randomUUID();
      const mounts=[[path.join(run,'receipt/artifacts'),'/submitted'],[path.join(caseDir,'public'),'/materials'],[path.join(run,'office-values'),'/values']];
      const task=spawnSync('docker',['run','--pull','never','--rm','--name',container,'--network','none','--read-only','--user','65534:65534','--cap-drop','ALL',
        '--security-opt','no-new-privileges','--memory','1g','--cpus','2','--pids-limit','64','--tmpfs','/tmp:rw,nosuid,nodev,size=128m',
        ...mounts.flatMap(([src,dst])=>['--mount','type=bind,src='+src+',dst='+dst+',readonly']),'-i','--entrypoint','python',manifest.inspectorImage,'-'],
        {input:code,encoding:'utf8',windowsHide:true,maxBuffer:2*1024*1024,timeout:Math.max(1,Math.min(120000,deadline-Date.now()))});
      if(task.error)spawnSync('docker',['rm','-f',container],{stdio:'ignore',windowsHide:true});
      if(task.status===125)throw Error('Reviewer inspection runtime unavailable');
      inspected ||= task.status===0;
      const output=(task.stdout??'')+(task.stderr??'')+(task.error?.message??'');
      const observation={exitCode:task.status,output:output.slice(0,45000),truncated:output.length>45000};
      await fs.writeFile(path.join(dir,'inspection-'+turn+'-'+call.id.replace(/[^A-Za-z0-9_-]/g,'_')+'.json'),JSON.stringify({code,...observation}));
      messages.push({role:'tool',tool_call_id:call.id,content:JSON.stringify(observation)});
    }
    continue;
  }
  const answer=response.content.trim();
  await fs.writeFile(path.join(dir,'answer-'+turn+'.txt'),answer);
  if(!answer&&response.finishReason==='unknown')throw Error('Office reviewer stream ended without verdicts');
  const verdicts=ballot(answer);
  if(inspected&&Array.isArray(verdicts)&&verdicts.length===criteria.length&&criteria.every(c=>
    verdicts.filter((v:{id:string;met:boolean;evidence:string})=>v.id===c.id&&typeof v.met==='boolean'&&typeof v.evidence==='string'&&v.evidence.trim()).length===1)){
    await fs.writeFile(path.join(dir,'verdicts.json'),JSON.stringify({reviewer:name,verdicts},null,2),{flag:'wx'});
    break;
  }
  const mismatch=verdicts?identifiers(verdicts):undefined;
  messages.push({role:'user',content:(inspected?'The file inspection is recorded. ':'Inspect the actual office files with inspect_delivery. ')+
    'Return valid JSON with exactly one boolean and nonempty evidence for every listed ID.'+
    (mismatch?' Correct the identifiers using this exact list: '+JSON.stringify(mismatch):'')});
}
