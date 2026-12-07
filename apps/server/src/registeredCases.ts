import {localBenchmarkWorkspace,runtimeResource} from '../../../scripts/runtime-resource.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import {isDeepStrictEqual} from 'node:util';
import type { FastifyInstance } from 'fastify';
import type {PrismaClient} from '@prisma/client';

interface FileRef { path:string; sha256:string }
interface RegisteredCase {
  id:string; title:string; dimension:string; role:string; originalSlot?:number;
  savedScores:{qwen:number|null;deepseek:number|null};
  candidateVisible?:FileRef[]; case?:FileRef;
  command:string[]; requiredArtifacts:FileRef[]; outputRoot:string;
  acceptedExtensions:string[]; resultFile:string; outputKind?:'file';answerMode?:'json'|'stream'|'native_only';
  sourceId?:string; sourceVersion?:string; gradingCoverage?:'whole_source'|'component_only';
  semanticReview?:{publicTask:FileRef;contract:FileRef;catalog:FileRef;captureRoot:string;
    receiptProtocol?:'projection33'|'branching78'|'exact_text_world';answerPreparationCommand?:string[];
    publicEvaluation?:FileRef;documents?:FileRef;caseId?:string;completeResponseRequired?:boolean;allowCompleteNativeFinal?:boolean};
}
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
const read=(p:string)=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
function boundBytes(ref:FileRef) {
  const bytes=fs.readFileSync(path.resolve(root,ref.path));
  if(createHash('sha256').update(bytes).digest('hex')!==ref.sha256) {
    throw Object.assign(new Error('REGISTERED_CASE_FILE_CHANGED'),{statusCode:409});
  }
  return bytes;
}
function catalogSnapshot():{binding:FileRef;cases:RegisteredCase[];originalPanel?:FileRef} {
  const publication=read(runtimeResource('data/evidence/current-selected-results-service-20261111/current-binding.json'));
  const binding=publication.caseCatalog as FileRef;
  const snapshot=JSON.parse(boundBytes(binding).toString('utf8'));
  for(const entry of snapshot.cases as RegisteredCase[]){
    entry.outputRoot=path.resolve(root,entry.outputRoot);
    if(entry.semanticReview)entry.semanticReview.captureRoot=path.resolve(root,entry.semanticReview.captureRoot);
  }
  return {binding,...snapshot};
}
const catalog=()=>catalogSnapshot().cases;
function publicFiles(entry:RegisteredCase):FileRef[] {
  if(entry.candidateVisible)return entry.candidateVisible;
  const record=JSON.parse(boundBytes(entry.case!).toString('utf8')) as {publicMaterial:FileRef[]};
  return record.publicMaterial;
}

const digest=(bytes:Buffer|string)=>createHash('sha256').update(bytes).digest('hex');
const gradingIdentity=(entry:RegisteredCase)=>digest(JSON.stringify({id:entry.id,command:entry.command,requiredArtifacts:entry.requiredArtifacts,
  ...(entry.semanticReview?{semanticReview:entry.semanticReview}:{}),
  ...(entry.outputKind?{outputKind:entry.outputKind,resultFile:entry.resultFile}:{})}));
const receiptPath=(entry:RegisteredCase,id:string)=>path.join(entry.outputRoot,'app-submissions',id,'receipt.json');
function writeReceipt(file:string,value:unknown) {
  const temporary=file+'.'+process.pid+'.pending';
  fs.writeFileSync(temporary,JSON.stringify(value,null,2)+'\n');fs.renameSync(temporary,file);
}
function publicReceipt(value:any) {
  return {id:value.id,caseId:value.caseId,state:value.state,createdAt:value.createdAt,
    finishedAt:value.finishedAt??null,artifact:value.artifact,result:value.result??null,
    error:value.error?{code:'REGISTERED_GRADING_FAILED'}:null,
    ...(value.reviewBinding?{reviewBinding:value.reviewBinding,answerUrl:`/api/registered-cases/${encodeURIComponent(value.caseId)}/submissions/${value.id}/answer`}:{}),
    ...(value.capture?{rawAnswerUrl:`/api/registered-cases/${encodeURIComponent(value.caseId)}/submissions/${value.id}/answer?raw=1`}:{}),
    ...(value.capture?{capture:value.capture}:{}),
    ...(value.syncError?{syncError:'正常结果尚未同步，可再次打开这份已保存成果。'}:{}),
    scope:value.linkedResults?.length?'new_captured_normal_answer_semantic_review_original_bank_unchanged':'uploaded_artifact_only_original_scores_unchanged'};
}

export function registerReusableCaseRoutes(app:FastifyInstance,prisma:PrismaClient,refreshRun:(runId:string)=>Promise<void>) {
  let active:string|null=null;
  function reviewBinding(entry:RegisteredCase,bytes:Buffer,answer?:FileRef,worldId?:string){
    const spec=entry.semanticReview!;
    return {sourceId:entry.sourceId,answerSha256:digest(bytes),publicTaskSha256:digest(boundBytes(spec.publicTask)),
      contractSha256:digest(boundBytes(spec.contract)),catalogSha256:digest(boundBytes(spec.catalog)),
      ...(spec.receiptProtocol==='exact_text_world'?{receiptProtocol:spec.receiptProtocol,caseId:spec.caseId,worldId,
        publicEvaluationSha256:digest(boundBytes(spec.publicEvaluation!)),publicDocumentsSha256:digest(boundBytes(spec.documents!)),
        documentTextHashes:Object.fromEntries(JSON.parse(boundBytes(spec.documents!).toString('utf8')).documents.map((d:any)=>[d.id,digest(boundBytes(d.text))]))}:
        spec.receiptProtocol?{receiptProtocol:spec.receiptProtocol,publicTask:spec.publicTask,catalog:spec.catalog,
        reference:JSON.parse(boundBytes(spec.catalog).toString('utf8')).reference,answer,
        reviewScope:'explicit_answer_only_no_thoughts_or_reconstruction'}:{})};
  }
  function semanticResultField(metadata: Record<string, any>, caseId?: string) {
    return (['selectedJson','selectedStructured','selectedProgram'] as const).find(key => {
      const review=metadata[key]?.pendingSemanticReview;
      return review && (caseId===undefined || review.caseId===caseId);
    });
  }

  async function syncLinkedResults(entry:RegisteredCase,receipt:any,normal:any){
    const observed=normal.state==='normal_scored'&&typeof normal.score==='number';
    for(const id of receipt.linkedResults??[]){
      const row=await prisma.scenarioResult.findUniqueOrThrow({where:{id}}),metadata=JSON.parse(row.outputMetadata);
      const field=semanticResultField(metadata,entry.id);
      if(!field)throw Error('SEMANTIC_RESULT_BINDING_CHANGED');
      const detail=metadata[field];
      if(row.scenarioId!==entry.sourceId||row.scenarioVersion!==entry.sourceVersion||detail?.pendingSemanticReview?.caseId!==entry.id||
        digest(Buffer.from(row.modelOutput))!==receipt.artifact.sha256)throw Error('SEMANTIC_RESULT_BINDING_CHANGED');
      metadata[field]={...detail,scoreObserved:observed,businessFull:normal.businessFull??normal.full,strictFull:normal.full,
        knownScoreLower:normal.knownScoreLower??normal.scoreLower??normal.scoreBounds?.[0],possibleScoreUpper:normal.possibleScoreUpper??normal.scoreUpper??normal.scoreBounds?.[1],
        formatIssues:normal.formatIssues??[],facts:normal.facts??normal.cases,
        native:normal.native,expert:normal.expert,formatContract:normal.formatContract,errorKinds:normal.errorKinds,
        knownFalseFacts:normal.knownFalseFacts,unknownFacts:normal.unknownFacts,substantiveErrorFacts:normal.substantiveErrorFacts,
        causeGroups:normal.causeGroups,secondaryIssues:normal.secondaryIssues,scorePolicy:normal.scorePolicy,sourceGrade:normal.sourceGrade,
        neutralSameCauseFacts:normal.neutralSameCauseFacts,
        ...(entry.semanticReview?.receiptProtocol?{numericOutputFull:normal.numericOutputFull??normal.numericFull,
          proofSupportedCompleteTaskFull:normal.proofSupportedCompleteTaskFull,support:normal.support,conditions:normal.conditions,
          errors:normal.errors,actualSubstantiveErrors:normal.actualSubstantiveErrors,
          hasConfirmedRepresentationOrConditionError:normal.hasConfirmedRepresentationOrConditionError,
          semanticAnswer:receipt.reviewAnswer,artifactCapture:receipt.capture}:{}),
        pendingSemanticReview:{...detail.pendingSemanticReview,state:'reviewed',receiptId:receipt.id},semanticReviewReceipt:normal.reviewReceipt??normal.receipt};
      if(detail.pendingSemanticReview.sourceExecutionKind==='native_artifact'){
        metadata.nativeSource={...metadata.nativeSource,scoreObserved:observed,sourceGrade:normal,businessFull:normal.businessFull??normal.full,
          memoryFull:normal.memoryFull,calculationFull:normal.calculationFull,comparisonFull:normal.comparisonFull,semanticReviewReceipt:normal.reviewReceipt??normal.receipt};
        metadata[field].memoryFull=normal.memoryFull;metadata[field].calculationFull=normal.calculationFull;metadata[field].comparisonFull=normal.comparisonFull;
      }
      metadata.incomplete=!observed;
      const evidence=(JSON.parse(row.evidence) as string[]).filter(x=>!x.startsWith('GRADING_UNAVAILABLE: PENDING_EXACT_ANSWER_CERTIFICATE')&&
        !x.startsWith('SEMANTIC_CERTIFICATE_FROZEN_NORMAL_GRADE:')&&!x.startsWith('GRADING_UNAVAILABLE: SEMANTIC_CERTIFICATE_REVIEW_UNKNOWN'));
      evidence.push(observed?'SEMANTIC_CERTIFICATE_FROZEN_NORMAL_GRADE: '+normal.score:'GRADING_UNAVAILABLE: SEMANTIC_CERTIFICATE_REVIEW_UNKNOWN');
      await prisma.scenarioResult.update({where:{id},data:{totalScore:observed?normal.score:0,deterministicScore:observed?normal.score:0,
        environmentError:!observed&&(!detail.protectedInput||!!detail.failure),humanReviewRequired:!observed,formatParseSuccess:(normal.formatIssues??[]).length===0,
        scoreHistory:JSON.stringify(observed?[normal.score]:[]),outputMetadata:JSON.stringify(metadata),evidence:JSON.stringify(evidence)}});
      await refreshRun(row.evalRunId);
    }
  }
  function launch(entry:RegisteredCase,directory:string,file:string,receipt:any,certificate?:string){
    const answer=receipt.reviewAnswer?.path??path.join(directory,receipt.answerFile),output=path.join(directory,'result');
    receipt.state='running';writeReceipt(file,receipt);active=receipt.id;
    const log=fs.openSync(path.join(directory,'grading.log'),'wx');
    const child=spawn(process.execPath,[path.join(root,'scripts/evaluate-next-registered-case.mjs'),
      '--catalog-binding',path.join(directory,'catalog-binding.json'),'--case',entry.id,'--answer',answer,
      '--answer-sha256',digest(fs.readFileSync(answer)),'--output',output,...(certificate?['--certificate',certificate,'--certificate-sha256',digest(fs.readFileSync(certificate))]:[]),
      ...(receipt.nativeCaptureRecord?['--native-record',receipt.nativeCaptureRecord.path,'--native-record-sha256',receipt.nativeCaptureRecord.sha256]:[])],
      {cwd:root,windowsHide:true,shell:false,stdio:['ignore',log,log]});
    receipt.graderPid=child.pid;writeReceipt(file,receipt);let spawnError:Error|undefined;
    child.once('error',error=>{spawnError=error;});
    child.once('close',(code,signal)=>{
      fs.closeSync(log);const latest=read(file);
      try{
        if(spawnError)throw spawnError;if(code!==0||signal)throw Error(`Grader exit ${code}, signal ${signal}`);
        const normal=read(path.join(output,entry.resultFile));
        latest.result={score:normal.score,full:normal.full,state:normal.state,businessFull:normal.businessFull??null,
          memoryFull:normal.memoryFull,calculationFull:normal.calculationFull,comparisonFull:normal.comparisonFull,
          knownScoreLower:normal.knownScoreLower??normal.scoreLower??normal.scoreBounds?.[0]??null,
          possibleScoreUpper:normal.possibleScoreUpper??normal.scoreUpper??normal.knownScoreUpper??normal.scoreBounds?.[1]??null,
          observedBusinessRelations:normal.observedBusinessRelations??null,
          ...(entry.acceptedExtensions.includes('.py')?{scoreBounds:normal.scoreBounds,businessCorePass:normal.businessCorePass,
            primaryMathematicsObserved:normal.primaryMathematicsObserved,primaryMathematicsScore:normal.primaryMathematicsScore,
            actualProgramExecutions:normal.actualProgramExecutions,programError:normal.programError,
            currentProjectionErrors:normal.currentProjectionErrors,nativeBuildErrors:normal.nativeBuildErrors,buildSyntaxErrors:normal.buildSyntaxErrors,
            continuationErrors:normal.continuationErrors,syntaxErrors:normal.syntaxErrors,runtimeUnknown:normal.runtimeUnknown,documents:normal.documents,
            programCases:normal.cases?.map((c:any)=>({id:c.id,state:c.state,score:c.score,full:c.full,businessCorePass:c.businessCorePass,scoreBounds:c.scoreBounds}))}:{}),
          actualHeight:normal.actualHeight??null,layoutFeasible:normal.layoutFeasible??null,layoutQualityPoints:normal.layoutQualityPoints??null,nativePoints:normal.nativePoints??null,
          actualSwitchingCost:normal.actualSwitchingCost??null,diagnosticKind:normal.diagnosticKind??null,
          native:normal.native,expert:normal.expert,formatContract:normal.formatContract,errorKinds:normal.errorKinds,
          knownFalseFacts:normal.knownFalseFacts,unknownFacts:normal.unknownFacts,substantiveErrorFacts:normal.substantiveErrorFacts,
          causeGroups:normal.causeGroups,secondaryIssues:normal.secondaryIssues,scorePolicy:normal.scorePolicy,
          neutralSameCauseFacts:normal.neutralSameCauseFacts,factVerdicts:normal.factVerdicts,falseFacts:normal.falseFacts,
          packetOutcomes:normal.packetOutcomes,deliveryLossGroups:normal.deliveryLossGroups,
          ...(entry.semanticReview?.receiptProtocol?{numericOutputFull:normal.numericOutputFull??normal.numericFull,
            proofSupportedCompleteTaskFull:normal.proofSupportedCompleteTaskFull,support:normal.support,conditions:normal.conditions,
            facts:normal.facts,unknownFacts:normal.unknownFacts,errors:normal.errors,actualSubstantiveErrors:normal.actualSubstantiveErrors,
            hasConfirmedRepresentationOrConditionError:normal.hasConfirmedRepresentationOrConditionError}:{}),
          cases:Array.isArray(normal.cases)?normal.cases.map((c:any)=>({index:c.testIndex,correct:c.full,valid:c.gridValid,
            id:c.id,facts:c.facts,outcomes:c.outcomes,knownPoints:c.knownPoints,possiblePoints:c.possiblePoints,verdict:c.verdict,category:c.category})):null};
        latest.state='completed';latest.finishedAt=new Date().toISOString();writeReceipt(file,latest);active=null;
        if(entry.semanticReview)void syncLinkedResults(entry,latest,normal).then(()=>{
          const saved=read(file);delete saved.syncError;saved.resultSyncedAt=new Date().toISOString();writeReceipt(file,saved);
        }).catch(error=>{
          const saved=read(file);saved.syncError=String(error);writeReceipt(file,saved);
        });
      }catch(error){latest.state='failed';latest.error={message:String(error)};latest.finishedAt=new Date().toISOString();writeReceipt(file,latest);active=null;}
    });
  }
  async function saveAnswer(entry:RegisteredCase,snapshot:FileRef,bytes:Buffer,filename:string){
    const extension=path.extname(filename).toLowerCase(),id=digest(gradingIdentity(entry)+':'+extension+':'+digest(bytes)),file=receiptPath(entry,id);
    if(fs.existsSync(file))return {receipt:read(file),file,reused:true};
    const directory=path.dirname(file);fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(path.join(directory,'answer'+extension),bytes,{flag:'wx'});
    fs.writeFileSync(path.join(directory,'catalog-binding.json'),JSON.stringify(snapshot)+'\n',{flag:'wx'});
    const receipt:any={id,caseId:entry.id,state:entry.semanticReview?.answerPreparationCommand?'preparing':entry.semanticReview?'awaiting_certificate':'saved',createdAt:new Date().toISOString(),answerFile:'answer'+extension,
      artifact:{name:filename,sha256:digest(bytes),bytes:bytes.length},gradingIdentity:gradingIdentity(entry),catalog:snapshot,
      ...(entry.semanticReview?{...(!entry.semanticReview.answerPreparationCommand?{reviewBinding:reviewBinding(entry,bytes)}:{}),linkedResults:[]}:{} )};
    writeReceipt(file,receipt);
    if(entry.semanticReview?.answerPreparationCommand){
      for(const ref of entry.requiredArtifacts)boundBytes(ref);
      const prepared=path.join(directory,'captured'),values:{[key:string]:string}={'{answer}':path.join(directory,receipt.answerFile),'{output}':prepared};
      const [command,...args]=entry.semanticReview.answerPreparationCommand.map(value=>values[value]??value);
      const log=fs.openSync(path.join(directory,'capture.log'),'wx');
      try{
        await new Promise<void>((resolve,reject)=>{const child=spawn(command,args,{cwd:root,windowsHide:true,shell:false,
          env:{...process.env,PYTHONDONTWRITEBYTECODE:'1',TEMP:directory,TMP:directory},stdio:['ignore',log,log]});
          child.once('error',reject);child.once('close',(code,signal)=>code===0&&!signal?resolve():reject(Error(`Capture exit ${code}, signal ${signal}`)));});
        const captured=read(path.join(prepared,'artifact-capture-status.json'));receipt.capture=captured;
        if(captured.answer){
          const answerBytes=boundBytes(captured.answer);receipt.reviewAnswer=captured.answer;
          receipt.reviewBinding=reviewBinding(entry,answerBytes,captured.answer,captured.worldId);receipt.state='awaiting_certificate';
        }else receipt.state='capture_unknown';
      }catch(error){receipt.state='capture_unknown';receipt.capture={state:'capture_failed_unknown',error:String(error)};}
      finally{fs.closeSync(log);writeReceipt(file,receipt);}
    }
    return {receipt,file,reused:false};
  }
  app.addContentTypeParser('application/octet-stream',{parseAs:'buffer',bodyLimit:64*1024*1024},(_request,body,done)=>done(null,body));
  app.get('/api/registered-cases',async (_request,reply)=> {
    const cases=catalog();
    const native=read(path.join(root,'data/execution/source11-native.json'));
    const executionSources=[{sourceId:native.sourceId,maximumReplies:JSON.parse(boundBytes(native.artifactContract).toString('utf8')).maximumRepliesPerProfile},
      ...read(path.join(root,'data/execution/native-artifacts.json')).sources.map((source:{sourceId:string;maximumReplies:number})=>({sourceId:source.sourceId,maximumReplies:source.maximumReplies})),
      ...read(path.join(root,'data/execution/selected-json.json')).sources.map((source:{sourceId:string;maximumReplies:number})=>({sourceId:source.sourceId,maximumReplies:source.maximumReplies}))];
    reply.header('Cache-Control','no-store');
    return {success:true,data:{
      registeredEntries:cases.length,originalPositions:new Set(cases.map(c=>c.originalSlot).filter(x=>typeof x==='number')).size,
      cases:cases.map(entry=>({id:entry.id,title:entry.title,dimension:entry.dimension,role:entry.role,
        originalSlot:entry.originalSlot,sourceId:entry.sourceId,sourceVersion:entry.sourceVersion,
        normalRun:entry.answerMode==='stream'?undefined:executionSources.find(source=>source.sourceId===entry.sourceId),
        artifactUploadAllowed:entry.answerMode!=='native_only',
        gradingCoverage:entry.gradingCoverage,
        requiresSemanticCertificate:!!entry.semanticReview,
        savedScores:entry.savedScores,acceptedExtensions:entry.acceptedExtensions,
        publicFiles:publicFiles(entry).map((ref,index)=>({name:path.basename(ref.path),sha256:ref.sha256,
          url:`/api/registered-cases/${encodeURIComponent(entry.id)}/public/${index}`}))})),
    }};
  });
  app.get('/api/registered-cases/original-panel',async(_request,reply)=> {
    const snapshot=catalogSnapshot();
    if(!snapshot.originalPanel)return reply.code(404).send({success:false,error:'ORIGINAL_PANEL_NOT_BOUND'});
    return reply.header('Cache-Control','no-store').send({success:true,
      data:JSON.parse(boundBytes(snapshot.originalPanel).toString('utf8'))});
  });
  app.get('/api/registered-cases/semantic-pending',async()=>{
    const entries=catalog().filter(entry=>entry.semanticReview),pending:any[]=[];
    const linked=new Set<string>();
    for(const entry of entries){
      const folder=path.join(entry.outputRoot,'app-submissions');
      if(fs.existsSync(folder))for(const id of fs.readdirSync(folder)){
        const file=receiptPath(entry,id);if(!fs.existsSync(file))continue;const receipt=read(file);
        for(const resultId of receipt.linkedResults??[])linked.add(resultId);
        if(receipt.state==='awaiting_certificate'||receipt.syncError)pending.push({caseId:entry.id,submissionId:receipt.id,
          ...(receipt.syncError&&receipt.linkedResults?.length?{resultId:receipt.linkedResults[0]}:{}),name:receipt.artifact.name,createdAt:receipt.createdAt});
      }
    }
    // Resolve normal execution sources first so the result lookup can use the scenario index.
    const reviewSources=new Set(entries.flatMap(entry=>entry.sourceId?[entry.sourceId]:[]));
    const local=localBenchmarkWorkspace();
    for(const base of local?[root,local]:[root]){
      for(const name of ['selected-json','native-artifacts','program-native-artifacts','source11-native']){
        const registry=path.join(base,'data/execution',name+'.json');
        if(!fs.existsSync(registry))continue;
        const data=read(registry);
        for(const source of data.sources??[data]){
          if(source.semanticReviewCaseId)reviewSources.add(source.sourceId);
        }
      }
    }
    const rows=await prisma.scenarioResult.findMany({
      where:{scenarioId:{in:[...reviewSources]},evidence:{contains:'GRADING_UNAVAILABLE: PENDING_EXACT_ANSWER_CERTIFICATE'}},
      select:{id:true,scenarioId:true,scenarioVersion:true,evalRunId:true,outputMetadata:true,finishedAt:true},
      orderBy:{finishedAt:'desc'},
    });
    for(const row of rows){
      if(linked.has(row.id))continue;
      const metadata=JSON.parse(row.outputMetadata),field=semanticResultField(metadata);
      if(!field)continue;
      const review=metadata[field].pendingSemanticReview;
      if(review.state!=='awaiting_certificate')continue;
      const registered=entries.some(entry=>entry.id===review.caseId&&entry.sourceId===row.scenarioId&&entry.sourceVersion===row.scenarioVersion);
      pending.push({caseId:review.caseId,resultId:row.id,name:'正常运行答案',createdAt:row.finishedAt,
        ...(registered?{}:{manualRunId:row.evalRunId})});
    }
    return {success:true,data:pending};
  });
  app.post<{Params:{id:string;result:string}}>('/api/registered-cases/:id/captured/:result',async(request,reply)=>{
    const origin=request.headers.origin;if(origin&&origin!==`http://${request.headers.host}`&&origin!==`https://${request.headers.host}`)return reply.code(403).send({success:false,error:'SAME_ORIGIN_REQUIRED'});
    const snapshot=catalogSnapshot(),entry=snapshot.cases.find(x=>x.id===request.params.id);
    if(!entry?.semanticReview)return reply.code(404).send({success:false,error:'SEMANTIC_CASE_NOT_FOUND'});
    const row=await prisma.scenarioResult.findUnique({where:{id:request.params.result}});if(!row)return reply.code(404).send({success:false,error:'RESULT_NOT_FOUND'});
    const metadata=JSON.parse(row.outputMetadata),field=semanticResultField(metadata,entry.id);
    if(!field)return reply.code(409).send({success:false,error:'SEMANTIC_RESULT_BINDING_CHANGED'});
    const detail=metadata[field];
    if(row.scenarioId!==entry.sourceId||row.scenarioVersion!==entry.sourceVersion||detail?.pendingSemanticReview?.caseId!==entry.id||!detail.protectedInput)
      return reply.code(409).send({success:false,error:'SEMANTIC_RESULT_BINDING_CHANGED'});
    if((entry.semanticReview.receiptProtocol==='exact_text_world'||entry.semanticReview.completeResponseRequired)&&(metadata.finishReason!=='stop'||detail.failure))
      return reply.code(409).send({success:false,error:'SEMANTIC_INCOMPLETE_PROVIDER_RESPONSE'});
    const relative=path.relative(fs.realpathSync(entry.semanticReview.captureRoot),fs.realpathSync(detail.artifact.path));
    if(!relative||relative.startsWith('..')||path.isAbsolute(relative))return reply.code(409).send({success:false,error:'SEMANTIC_ARTIFACT_OUTSIDE_CAPTURE_ROOT'});
    const bytes=boundBytes(detail.artifact);if(digest(Buffer.from(row.modelOutput))!==digest(bytes))return reply.code(409).send({success:false,error:'SEMANTIC_STORED_ANSWER_CHANGED'});
    const staged=await saveAnswer(entry,snapshot.binding,bytes,'captured-answer.txt');
    if(detail.pendingSemanticReview.sourceExecutionKind==='native_artifact'){
      const nativeRecord=detail.nativeCaptureRecord??{path:path.join(detail.outputDirectory,'artifact-capture.json'),sha256:digest(fs.readFileSync(path.join(detail.outputDirectory,'artifact-capture.json')))};
      boundBytes(nativeRecord);staged.receipt.nativeCaptureRecord=nativeRecord;
    }
    if(!(staged.receipt.linkedResults as string[]).includes(row.id)){staged.receipt.linkedResults.push(row.id);writeReceipt(staged.file,staged.receipt);}
    if(staged.receipt.state==='completed'){
      await syncLinkedResults(entry,staged.receipt,read(path.join(path.dirname(staged.file),'result',entry.resultFile)));
      delete staged.receipt.syncError;writeReceipt(staged.file,staged.receipt);
    }
    return {success:true,data:publicReceipt(staged.receipt),reused:staged.reused};
  });
  app.post<{Params:{id:string;submission:string}}>('/api/registered-cases/:id/submissions/:submission/certificate',{
    bodyLimit:64*1024*1024,schema:{params:{type:'object',required:['id','submission'],properties:{id:{type:'string'},submission:{type:'string',pattern:'^[a-f0-9]{64}$'}}}},
  },async(request,reply)=>{
    const origin=request.headers.origin;if(origin&&origin!==`http://${request.headers.host}`&&origin!==`https://${request.headers.host}`)return reply.code(403).send({success:false,error:'SAME_ORIGIN_REQUIRED'});
    const entry=catalog().find(x=>x.id===request.params.id);if(!entry?.semanticReview)return reply.code(404).send({success:false,error:'SEMANTIC_CASE_NOT_FOUND'});
    const file=receiptPath(entry,request.params.submission);if(!fs.existsSync(file))return reply.code(404).send({success:false,error:'SUBMISSION_NOT_FOUND'});
    const receipt=read(file);if(receipt.state!=='awaiting_certificate')return {success:true,data:publicReceipt(receipt),reused:true};
    if(active)return reply.code(409).send({success:false,error:'REGISTERED_GRADING_BUSY'});
    const directory=path.dirname(file),bytes=fs.readFileSync(path.join(directory,receipt.answerFile)),binding=reviewBinding(entry,bytes);
    if(receipt.gradingIdentity!==gradingIdentity(entry)||receipt.artifact.sha256!==digest(bytes))return reply.code(409).send({success:false,error:'SEMANTIC_SOURCE_OR_ANSWER_CHANGED'});
    if(entry.semanticReview.receiptProtocol==='exact_text_world'){
      const packet=request.body as any,cert=packet?.certificate,review=packet?.reviewReceipt,expected=receipt.reviewBinding;
      const keys=['caseId','answerSha256','catalogSha256','publicTaskSha256','publicEvaluationSha256','publicDocumentsSha256','documentTextHashes'];
      if(!cert||!keys.every(key=>isDeepStrictEqual(cert[key],expected[key])))return reply.code(409).send({success:false,error:'CERTIFICATE_BINDING_MISMATCH'});
      const row=Array.isArray(review?.rows)?review.rows.find((r:any)=>r?.id===receipt.capture.worldId&&r.bindings?.answerSHA===expected.answerSha256&&r.bindings?.catalogSHA===expected.catalogSha256&&
        r.bindings?.exactpublicSHA?.['task.json']===expected.publicTaskSha256&&r.bindings?.exactpublicSHA?.['evaluation.json']===expected.publicEvaluationSha256&&
        r.bindings?.documentsManifestSHA===expected.publicDocumentsSha256&&isDeepStrictEqual(r.bindings?.documentTextHashes,expected.documentTextHashes)):undefined;
      if(!row)return reply.code(409).send({success:false,error:'CERTIFICATE_BINDING_MISMATCH'});
      const ids=JSON.parse(boundBytes(entry.semanticReview.catalog).toString('utf8')).facts.map((f:any)=>f.id) as string[];
      if(!cert.facts||Object.keys(cert.facts).sort().join('|')!==[...ids].sort().join('|')||ids.some(id=>![true,false,null].includes(cert.facts[id]))||
        !isDeepStrictEqual(cert.facts,Object.fromEntries(Object.entries(row.byFact??{}).map(([id,f]:[string,any])=>[id,f.verdict])))||
        !isDeepStrictEqual(cert.errorKinds,Object.fromEntries(Object.entries(row.byFact??{}).filter(([,f]:[string,any])=>f.verdict===false).map(([id,f]:[string,any])=>[id,f.errorCategory])))||
        !Array.isArray(cert.causeGroups)||!Array.isArray(cert.secondaryIssues)||!isDeepStrictEqual(cert.causeGroups,row.businessErrors)||!isDeepStrictEqual(cert.secondaryIssues,row.secondaryIssues))
        return reply.code(400).send({success:false,error:'CERTIFICATE_FACT_CONTRACT_MISMATCH'});
      if(cert.causeGroups.some((g:any)=>!g||!g.causeId||!Array.isArray(g.affectedFacts)||!g.affectedFacts.length))
        return reply.code(400).send({success:false,error:'CERTIFICATE_FACT_CONTRACT_MISMATCH'});
      const falseIds=ids.filter(id=>cert.facts[id]===false),assigned=cert.causeGroups.flatMap((g:any)=>g.affectedFacts);
      if(assigned.length!==new Set(assigned).size||[...assigned].sort().join('|')!==falseIds.sort().join('|')||
        cert.causeGroups.some((g:any)=>!g.causeId||!g.affectedFacts?.length))return reply.code(400).send({success:false,error:'CERTIFICATE_FACT_CONTRACT_MISMATCH'});
      boundBytes(receipt.reviewAnswer);fs.writeFileSync(path.join(directory,'certificate-packet.json'),JSON.stringify(packet,null,2)+'\n',{flag:'wx'});
      const reviewFile=path.join(directory,'review-receipt.json');fs.writeFileSync(reviewFile,JSON.stringify(review,null,2)+'\n',{flag:'wx'});
      const certificate=path.join(directory,'source-certificate.json');fs.writeFileSync(certificate,JSON.stringify({...cert,worldId:receipt.capture.worldId,reviewReceipt:{path:reviewFile,sha256:digest(fs.readFileSync(reviewFile))}},null,2)+'\n',{flag:'wx'});
      launch(entry,directory,file,receipt,certificate);return reply.code(202).send({success:true,data:publicReceipt(receipt),reused:false});
    }
    if(entry.semanticReview.receiptProtocol){
      const packet=request.body as any,review=packet?.reviewReceipt,answer=receipt.reviewAnswer;
      const expected={publicTask:entry.semanticReview.publicTask,catalog:entry.semanticReview.catalog,
        reference:JSON.parse(boundBytes(entry.semanticReview.catalog).toString('utf8')).reference,answer};
      const matches=(a:any,b:any)=>a&&b&&a.path===b.path&&a.sha256===b.sha256;
      if(!review||!answer||!Object.entries(expected).every(([key,value])=>matches(review[key],value))||
        !review.reviewer||review.reviewScope!=='explicit_answer_only_no_thoughts_or_reconstruction')
        return reply.code(409).send({success:false,error:'CERTIFICATE_BINDING_MISMATCH'});
      boundBytes(answer);
      const verdict=(value:any)=>value&&(value.verdict===null||typeof value.verdict==='boolean')&&Array.isArray(value.evidence);
      if(!review.support||!Object.values(review.support).length||Object.values(review.support).some(value=>!verdict(value)))
        return reply.code(400).send({success:false,error:'CERTIFICATE_FACT_CONTRACT_MISMATCH'});
      if(entry.semanticReview.receiptProtocol==='projection33'){
        if(Object.keys(review.support).sort().join('|')!=='allClassUpperBound|sharpness'||Object.values(review.support).some((value:any)=>!value.reason)||!Array.isArray(review.errors)||
          review.errors.some((error:any)=>!['object_or_evidence_representation','condition_or_scope','arithmetic','proof_support_only','unattributed'].includes(error.category)||!error.evidence||!error.reason||
            !['finiteFeasibility','allViolatedRowsAndExcesses','claimedObjective','universalConstant','support'].includes(error.affectedOutcome)))
          return reply.code(400).send({success:false,error:'CERTIFICATE_FACT_CONTRACT_MISMATCH'});
      }else if(Object.keys(review.support).sort().join('|')!=='alternate|original'||!review.numericFallback||typeof review.numericFallback!=='object'||Array.isArray(review.numericFallback)||!review.conditions||typeof review.conditions!=='object'||
        Object.keys(review.conditions).sort().join('|')!=='alternate|original'||
        Object.values(review.conditions).some((value:any)=>!verdict(value)||typeof value.category!=='string'))
        return reply.code(400).send({success:false,error:'CERTIFICATE_FACT_CONTRACT_MISMATCH'});
      const certificate=path.join(directory,'source-review-receipt.json');fs.writeFileSync(certificate,JSON.stringify(review,null,2)+'\n',{flag:'wx'});
      launch(entry,directory,file,receipt,certificate);return reply.code(202).send({success:true,data:publicReceipt(receipt),reused:false});
    }
    const packet=request.body as any,cert=packet?.certificate,review=packet?.reviewReceipt,factCatalog=JSON.parse(boundBytes(entry.semanticReview.catalog).toString('utf8'));
    const same=(value:any)=>value&&Object.entries(binding).every(([key,want])=>key==='sourceId'||value[key]===want);
    if(!cert||cert.sourceId!==entry.sourceId||!same(cert)||!Array.isArray(review?.bindings)||!review.bindings.some(same))
      return reply.code(409).send({success:false,error:'CERTIFICATE_BINDING_MISMATCH'});
    const ids=factCatalog.facts.map((fact:any)=>fact.id) as string[];
    if(!cert.facts||typeof cert.facts!=='object'||Array.isArray(cert.facts)||Object.keys(cert.facts).sort().join('\n')!==[...ids].sort().join('\n')||
      ids.some(id=>{const f=cert.facts[id];return !f||!(f.verdict===null||typeof f.verdict==='boolean')||!f.reason||typeof f.category!=='string'||
        (f.verdict!==null&&!f.evidence)||(f.category==='same_cause_deduplicated'&&(f.verdict!==true||f.causedBy===id||cert.facts[f.causedBy]?.verdict!==false));}))
      return reply.code(400).send({success:false,error:'CERTIFICATE_FACT_CONTRACT_MISMATCH'});
    fs.writeFileSync(path.join(directory,'certificate-packet.json'),JSON.stringify(packet,null,2)+'\n',{flag:'wx'});
    const receiptFile=path.join(directory,'review-receipt.json');fs.writeFileSync(receiptFile,JSON.stringify(review,null,2)+'\n',{flag:'wx'});
    const certificate=path.join(directory,'source-certificate.json');fs.writeFileSync(certificate,JSON.stringify({...cert,reviewReceipt:{path:receiptFile,sha256:digest(fs.readFileSync(receiptFile))}},null,2)+'\n',{flag:'wx'});
    launch(entry,directory,file,receipt,certificate);
    return reply.code(202).send({success:true,data:publicReceipt(receipt),reused:false});
  });
  app.get<{Params:{id:string;submission:string}}>('/api/registered-cases/:id/submissions/:submission/answer',{
    schema:{params:{type:'object',required:['id','submission'],properties:{id:{type:'string'},submission:{type:'string',pattern:'^[a-f0-9]{64}$'}}}},
  },async(request,reply)=>{
    const entry=catalog().find(x=>x.id===request.params.id);if(!entry?.semanticReview)return reply.code(404).send({success:false,error:'SEMANTIC_CASE_NOT_FOUND'});
    const file=receiptPath(entry,request.params.submission);if(!fs.existsSync(file))return reply.code(404).send({success:false,error:'SUBMISSION_NOT_FOUND'});
    const receipt=read(file),raw=(request.query as {raw?:string}).raw==='1',reviewAnswer=!raw&&receipt.reviewAnswer;
    const bytes=fs.readFileSync(reviewAnswer?.path??path.join(path.dirname(file),receipt.answerFile));
    if(digest(bytes)!==(reviewAnswer?.sha256??receipt.artifact.sha256))return reply.code(409).send({success:false,error:'SEMANTIC_STORED_ANSWER_CHANGED'});
    return reply.header('Cache-Control','no-store').header('Content-Disposition','attachment; filename="answer.txt"').type('application/octet-stream').send(bytes);
  });
  app.post<{Params:{id:string};Querystring:{name:string}}>('/api/registered-cases/:id/submissions',{
    bodyLimit:64*1024*1024,
    schema:{params:{type:'object',required:['id'],properties:{id:{type:'string'}}},
      querystring:{type:'object',required:['name'],properties:{name:{type:'string',minLength:1,maxLength:180}}}},
  },async(request,reply)=> {
    const origin=request.headers.origin;
    if(origin&&origin!==`http://${request.headers.host}`&&origin!==`https://${request.headers.host}`)
      return reply.code(403).send({success:false,error:'SAME_ORIGIN_REQUIRED'});
    const snapshot=catalogSnapshot(),entry=snapshot.cases.find(c=>c.id===request.params.id);
    if(!entry)return reply.code(404).send({success:false,error:'REGISTERED_CASE_NOT_FOUND'});
    if(entry.answerMode==='native_only')return reply.code(409).send({success:false,error:'NATIVE_CONTEXT_REQUIRED'});
    const filename=request.query.name,extension=path.extname(filename).toLowerCase();
    if(filename!==path.basename(filename)||!entry.acceptedExtensions.includes(extension)||!Buffer.isBuffer(request.body))
      return reply.code(400).send({success:false,error:'UNSUPPORTED_ARTIFACT_FILE'});
    const bytes=request.body as Buffer,sha256=digest(bytes);
    if(request.headers['x-artifact-sha256']!==sha256)
      return reply.code(400).send({success:false,error:'ARTIFACT_HASH_MISMATCH'});
    const id=digest(gradingIdentity(entry)+':'+extension+':'+sha256),file=receiptPath(entry,id);
    reply.header('Cache-Control','no-store');
    if(fs.existsSync(file))return {success:true,data:publicReceipt(read(file)),reused:true};
    if(active&&!entry.semanticReview)return reply.code(409).send({success:false,error:'REGISTERED_GRADING_BUSY'});
    const staged=await saveAnswer(entry,snapshot.binding,bytes,filename);
    if(!entry.semanticReview)launch(entry,path.dirname(staged.file),staged.file,staged.receipt);
    return reply.code(202).send({success:true,data:publicReceipt(staged.receipt),reused:false});
  });
  app.get<{Params:{id:string;submission:string}}>('/api/registered-cases/:id/submissions/:submission',{
    schema:{params:{type:'object',required:['id','submission'],properties:{id:{type:'string'},submission:{type:'string',pattern:'^[a-f0-9]{64}$'}}}},
  },async(request,reply)=> {
    const entry=catalog().find(c=>c.id===request.params.id);
    if(!entry)return reply.code(404).send({success:false,error:'REGISTERED_CASE_NOT_FOUND'});
    const file=receiptPath(entry,request.params.submission);
    if(!fs.existsSync(file))return reply.code(404).send({success:false,error:'SUBMISSION_NOT_FOUND'});
    const receipt=read(file);
    if(receipt.state==='running'&&active!==receipt.id&&receipt.graderPid!==undefined) {
      try {process.kill(receipt.graderPid,0);}
      catch(error) {if((error as NodeJS.ErrnoException).code!=='ESRCH')throw error;
        receipt.state='interrupted';receipt.error={message:'Grader process ended without a final receipt'};}
    }
    return reply.header('Cache-Control','no-store').send({success:true,data:publicReceipt(receipt)});
  });
  app.get<{Params:{id:string;index:number}}>('/api/registered-cases/:id/public/:index',{
    schema:{params:{type:'object',required:['id','index'],properties:{id:{type:'string'},index:{type:'integer',minimum:0}}}},
  },async (request,reply)=> {
    const entry=catalog().find(c=>c.id===request.params.id);
    if(!entry)return reply.code(404).send({success:false,error:'REGISTERED_CASE_NOT_FOUND'});
    const ref=publicFiles(entry)[request.params.index];
    if(!ref)return reply.code(404).send({success:false,error:'PUBLIC_MATERIAL_NOT_FOUND'});
    const bytes=boundBytes(ref);
    return reply.header('Cache-Control','no-store').header('X-Content-Type-Options','nosniff')
      .header('X-Evidence-SHA256',ref.sha256)
      .header('Content-Disposition',`attachment; filename="case-material"; filename*=UTF-8''${encodeURIComponent(path.basename(ref.path))}`)
      .type('application/octet-stream').send(bytes);
  });
}
