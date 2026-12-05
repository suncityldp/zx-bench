/** Adapt the six existing complete source artifact contracts without replacing their scorers. */
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';import {spawnSync} from 'node:child_process';import {parseArgs} from 'node:util';import {pathToFileURL} from 'node:url';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const sha=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex'),ref=p=>({path:p,sha256:sha(p)});
const save=(p,v)=>{fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,JSON.stringify(v,null,2)+'\n',{flag:'wx'});};
import {ChoiceWorld,worlds} from './runtime.mjs';
import {gradeWorld} from './scoring.mjs';
const {values}=parseArgs({options:{answer:{type:'string'},output:{type:'string'},certificate:{type:'string'},prepare:{type:'boolean'}}});
const answer=path.resolve(values.answer),output=path.resolve(values.output);
assert(!fs.existsSync(output),'NO_SOURCE_ARTIFACT_REPLAY');
if(values.prepare){

 const content=fs.readFileSync(answer,'utf8');assert(content.trim(),'SOURCE_ARTIFACT_ANSWER_EMPTY');
 const id='normalapp_'+createHash('sha256').update('original092\n'+output+'\n'+sha(answer)).digest('hex');
 const world=ChoiceWorld.create(id);let artifact;
 try{artifact=world.captureAnswer(content,{kind:'normal_application_fresh_artifact',originalArtifact:ref(answer),recordDirectory:output});}finally{world.close();}
 const closed=path.join(path.dirname(artifact.path),'closed.json');assert.equal(read(closed).protectedInput,true,'SOURCE_ARTIFACT_INPUT_PROTECTION_UNKNOWN');
 save(path.join(output,'artifact-capture-status.json'),{state:'captured_exact_text',answer:artifact,worldId:id,hostContextClosed:true,close:ref(closed),programExecutions:0});
}else{
 let original,sourceGrade;
 {
  assert(values.certificate,'PENDING_EXACT_TEXT_CERTIFICATE_NORMAL_NOT_CONSUMED');const certificate=read(values.certificate),id=certificate.worldId;
  assert(/^normalapp_[a-f0-9]{64}$/.test(id),'SOURCE_ARTIFACT_NEW_NORMAL_CONTEXT_REQUIRED');
  const base=path.join(worlds,id),state=read(path.join(base,'state.json'));
  assert.equal(state.answerSource.kind,'normal_application_fresh_artifact');assert.equal(sha(path.join(base,'answer.txt')),sha(answer),'SOURCE_ARTIFACT_EXACT_ANSWER_CHANGED');
  const directory=output+'.source';
  assert(!fs.existsSync(directory),'NO_SOURCE_ARTIFACT_GRADE_REPLAY');original=gradeWorld(id,directory,values.certificate);sourceGrade=ref(path.join(directory,'normal-grade.json'));
 }
 save(output,{...original,score:original.score??original.totalScore??null,sourceGrade,originalScorePolicyPreserved:true});
}
