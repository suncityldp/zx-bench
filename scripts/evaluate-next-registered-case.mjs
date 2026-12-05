/** Run a registered, already qualified case grader; this entry never calls a model. */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

const W=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const hash=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const {values}=parseArgs({options:{case:{type:'string'},answer:{type:'string'},
  'answer-sha256':{type:'string'},output:{type:'string'},'catalog-binding':{type:'string'},certificate:{type:'string'},'certificate-sha256':{type:'string'},'native-record':{type:'string'},'native-record-sha256':{type:'string'}}});
assert(values.case && values.answer && values['answer-sha256'] && values.output,
  'Required: --case CASE_ID --answer DELIVERY_FILE --answer-sha256 SHA256 --output NEW_J_DIRECTORY');
const binding=read(values['catalog-binding']??path.join(W,'NEXT_REUSABLE_CASES.json'));
assert.equal(hash(binding.path),binding.sha256,'Registered case catalog changed');
const catalog=read(binding.path),entry=catalog.cases.find(c=>c.id===values.case);
assert(entry,'Unknown registered case: '+values.case);
if(entry.answerMode==='native_only'){
  assert(entry.semanticReview&&values['native-record']&&values['native-record-sha256'],'NATIVE_CONTEXT_REQUIRED: run this task with its tool state.');
  const record=fs.realpathSync(values['native-record']),relative=path.relative(fs.realpathSync(entry.semanticReview.captureRoot),record);
  assert(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative),'NATIVE_CONTEXT_OUTSIDE_CAPTURE_ROOT');
  assert.equal(hash(record),values['native-record-sha256'],'Native capture record changed');
  const capture=read(record),directory=path.dirname(record),closed=read(path.join(directory,'closed.json')),frozen=read(path.join(directory,'frozen-contract.json'));
  assert(capture.available&&capture.protectedInput&&capture.parseSucceeded&&closed.workerTerminal&&closed.toolContextClosed,'NATIVE_CONTEXT_NOT_CLOSED_WITH_VALID_ARTIFACT');
  if(!closed.captured){
    assert(entry.semanticReview.allowCompleteNativeFinal&&capture.deliveryOrigin==='complete_native_final_response','NATIVE_FINAL_ADMISSION_NOT_ALLOWED');
    const finalPath=path.join(directory,'turn-'+closed.attemptedModelCalls,'response.json');
    assert.equal(fs.realpathSync(capture.originalFinalResponse.path),fs.realpathSync(finalPath),'ORIGINAL_FINAL_RESPONSE_REQUIRED');
    assert.equal(hash(finalPath),capture.originalFinalResponse.sha256,'Original final response changed');
    const final=read(finalPath),context=read(path.join(directory,'tool-context/closed.json'));
    assert(final.finishReason==='stop'&&!final.toolCalls?.length&&context.historyView&&context.protectedInput,'NATIVE_QUESTION_MUST_BE_REVEALED_BEFORE_COMPLETE_FINAL');
    assert.equal(createHash('sha256').update(final.content).digest('hex'),values['answer-sha256'],'Original complete final bytes mismatch');
  }
  assert.equal(frozen.scenario.id,entry.sourceId,'Native source mismatch');assert.equal(frozen.scenario.scenarioVersion,entry.sourceVersion,'Native version mismatch');
  assert.equal(hash(capture.capture.artifact.path),values['answer-sha256'],'Native delivered answer mismatch');
}
assert.equal(hash(values.answer),values['answer-sha256'],'Delivery hash mismatch');
for(const ref of entry.requiredArtifacts)
  assert.equal(hash(ref.path),ref.sha256,'Registered case file changed: '+ref.path);
if(entry.semanticReview){
  assert(values.certificate&&values['certificate-sha256'],'PENDING_EXACT_ANSWER_CERTIFICATE_NORMAL_NOT_CONSUMED');
  assert.equal(hash(values.certificate),values['certificate-sha256'],'Semantic certificate hash mismatch');
}
const output=path.resolve(values.output),relative=path.relative(path.resolve(entry.outputRoot),output);
assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative),
  'Use a new result directory below '+entry.outputRoot);
assert(!fs.existsSync(output),'Result directory already exists');
// Existing source graders have two published output contracts: a directory or a file.
if(entry.outputKind==='file')fs.mkdirSync(output,{recursive:true});
const substitutions={'{answer}':path.resolve(values.answer),'{sha256}':values['answer-sha256'],
  ...(values.certificate?{'{certificate}':path.resolve(values.certificate)}:{}),
  '{output}':entry.outputKind==='file'?path.join(output,entry.resultFile):output};
const [command,...args]=entry.command.map(x=>substitutions[x]??x);
const result=spawnSync(command,args,{cwd:W,windowsHide:true,shell:false,stdio:'inherit'});
if(result.error)throw result.error;
if(result.signal)throw Error('Grader interrupted: '+result.signal);
process.exitCode=result.status??1;
