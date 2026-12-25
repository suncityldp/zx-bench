/** Execute the selected qualified native contract off the server event loop. */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {candidateRuntime,checkedAsset} from '../packages/core/dist/evaluationLab/frozenAssets.js';
import {boundRuntimeResource} from './runtime-resource.mjs';
const [bindingPath,out,sourceId,limitMs]=process.argv.slice(2),data=JSON.parse(fs.readFileSync(bindingPath,'utf8'));
const binding=data.sources?data.sources.find(item=>item.sourceId===sourceId):data;
const runtimeFile=boundRuntimeResource(binding.runtime);
checkedAsset(binding.runtime,'NATIVE_WORLD_RUNTIME_CHANGED');
const live=candidateRuntime(binding.runtime);
if(live)checkedAsset(live,'NATIVE_CANDIDATE_RUNTIME_CHANGED');
const liveFile=live?boundRuntimeResource(live):runtimeFile;
function programTimeout(deadlineAt){
 const remaining=deadlineAt-Date.now();
 if(!Number.isFinite(remaining)||remaining<=0)throw Error('QUALIFIED_NATIVE_TRAJECTORY_TIME_LIMIT');
 return Math.min(120000,remaining);
}
const {createWorld}=await import(pathToFileURL(liveFile).href);
const arm=binding.worldArm??'normal-application';
const world=live?await createWorld(arm,out,Number(limitMs),programTimeout):await createWorld(arm,out);
const ref=p=>({path:p,sha256:createHash('sha256').update(fs.readFileSync(p)).digest('hex')});
async function capture(finalMessage,metadata){
 if(!binding.artifactKind)return world.capture(finalMessage,metadata);
 const original=await world.capture();
 if(binding.artifactKind==='integer_json_text'){
  const file=path.join(out,'answer.json');
  if(original.protectedInput){
   if(original.available)fs.copyFileSync(original.artifact.path,file,fs.constants.COPYFILE_EXCL);
   else if(finalMessage.trim())fs.writeFileSync(file,finalMessage,{flag:'wx'});
  }
  return {available:fs.existsSync(file),protectedInput:original.protectedInput,parseSucceeded:null,
   capture:{artifact:fs.existsSync(file)?ref(file):null,original},integerLexemesPreserved:true,parsedOrReserializedByJavaScript:false};
 }
 if(binding.artifactKind==='svg_file'){
  const file=path.join(out,'answer.svg'),answer=original.answer;
  if(original.available&&original.parseSucceeded&&answer.protectedOk&&Object.hasOwn(answer.files,'answer.svg'))
   fs.writeFileSync(file,Buffer.from(answer.files['answer.svg'],'base64'),{flag:'wx'});
  return {available:fs.existsSync(file),parseSucceeded:original.parseSucceeded,protectedInput:answer?.protectedOk??false,
   capture:{artifact:fs.existsSync(file)?ref(file):null,original:original.capture??null},deliveryMode:'last_physical_svg_no_prose_reconstruction'};
 }
 throw Error('QUALIFIED_NATIVE_ARTIFACT_KIND');
}
process.stdout.write(JSON.stringify({ready:true})+'\n');
for await(const line of readline.createInterface({input:process.stdin,crlfDelay:Infinity})){
 const packet=JSON.parse(line);
 try{
  const input=fs.readFileSync(packet.request.path);if(createHash('sha256').update(input).digest('hex')!==packet.request.sha256)throw Error('NATIVE_RPC_REQUEST_FILE_CHANGED');
  const request=JSON.parse(input.toString('utf8'));
  let value;
  if(request.action==='call')value=await world.call(request.name,request.args,binding.artifactKind==='integer_json_text'?request.deadlineAt:request.remainingMs,{remainingReplies:request.remainingReplies,deadlineAt:request.deadlineAt});
  else if(request.action==='historyView')value=await world.historyView(request.messages);
  else if(request.action==='continueOwnPrefix')value=await world.continueOwnPrefix(request.messages);
  else if(request.action==='continueAfterToolError')value=await world.continueAfterToolError(request.messages,request.sourceState);
  else if(request.action==='continuePendingView')value=await world.continuePendingView(request.messages,request.sourceState);
  else if(request.action==='continueAfterFinal')value=await world.continueAfterFinal(request.messages,request.finishReason);
  else if(request.action==='capture')value=await capture(request.finalMessage,{finishReason:request.finishReason,termination:request.termination,failure:request.failure});
  else if(request.action==='close')value=await world.close();
  else throw Error('QUALIFIED_NATIVE_WORKER_ACTION');
  const result=path.join(out,'rpc','result-'+packet.id+'.json');fs.writeFileSync(result,JSON.stringify(value??null)+'\n',{flag:'wx'});
  process.stdout.write(JSON.stringify({id:packet.id,ok:true,result:ref(result)})+'\n');
 }catch(error){process.stdout.write(JSON.stringify({id:packet.id,ok:false,error:String(error.message)})+'\n');}
}
