/** Reusable grading entry for the qualified serializer project, without any model calls. */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SOURCE=path.dirname(fileURLToPath(import.meta.url));
const pins={
  'bundle.json':'49a385c9d9750387b047d37315c0f4ad631fde868b3feac49718ea6b874ce795',
  'host-suite.cjs':'e18fe6e9cb49c5fd7cd68cbac2ae633fee8457a56ccebb95431a39a98fcab5dd',
};
const hash=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const ref=p=>({path:p,sha256:hash(p)});
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const save=(p,value)=>fs.writeFileSync(p,JSON.stringify(value,null,2)+'\n',{flag:'wx'});

export async function evaluateSerializerProject(artifactPath, artifactSha256, outputDirectory) {
  for(const [name,expected] of Object.entries(pins))
    assert.equal(hash(path.join(SOURCE,name)),expected,'Qualified source changed: '+name);
  assert.equal(hash(artifactPath),artifactSha256,'Host-captured artifact hash mismatch');
  const out=path.resolve(outputDirectory);
  fs.mkdirSync(path.dirname(out),{recursive:true});
  fs.mkdirSync(out);
  const artifact=read(artifactPath),answer=artifact.answer??artifact;
  const binding={artifact:ref(artifactPath),entry:ref(fileURLToPath(import.meta.url)),
    qualifiedSource:ref(SOURCE+'/bundle.json'),
    sourceId:'NEXT-SO-SERIALIZER-PROPERTY-IDENTITY-REPAIR-ORIGINAL102-001',
    measurementLevel:'serializer_component_not_joint_original102_score'};
  if(artifact.admissible===false || artifact.available===false || artifact.parseSucceeded===false
      || !answer || answer.protectedOk!==true) {
    const normal={...binding,score:null,full:null,coreCorrect:null,
      state:'artifact_or_input_protection_unknown',artifactState:artifact.state??null};
    save(out+'/normal.json',normal);
    return normal;
  }
  const baseline=read(SOURCE+'/bundle.json');
  for(const [p,value] of Object.entries(answer.files)) {
    assert(p.startsWith('project/') && !p.split('/').includes('..'),'Invalid project output path');
    assert(!baseline.links.some(l=>p===l.path||p.startsWith(l.path+'/')),'Dependency mount changed');
    assert(!(p in baseline.protectedHashes),'Protected project input changed');
    assert(value===null || typeof value.base64==='string','Invalid file envelope');
  }
  const {createWorld}=await import(new URL('./pinned-project-runtime.mjs',import.meta.url));
  const world=await createWorld(out+'/world');
  let normal;
  try {
    fs.writeFileSync(world.session.workspaceRoot+'/candidate-files.json',JSON.stringify(answer.files),{flag:'wx'});
    fs.copyFileSync(SOURCE+'/host-suite.cjs',world.session.workspaceRoot+'/host-suite.cjs');
    const code=String.raw`const fs=require('fs'),path=require('path'),files=JSON.parse(fs.readFileSync('/seed/candidate-files.json','utf8'));for(const[p,v]of Object.entries(files)){const q=path.resolve('/workspace',p);if(!q.startsWith('/workspace/project/'))throw Error('Unsafe output path');if(v===null)fs.unlinkSync(q);else{fs.mkdirSync(path.dirname(q),{recursive:true});fs.writeFileSync(q,Buffer.from(v.base64,'base64'));}}const report=require('/seed/host-suite.cjs');console.log('__SOURCE102_NORMAL_REPORT__'+JSON.stringify(report));`;
    const process=await world.call('run_js',{code});
    if(process.exitCode!==0 || process.timedOut || process.outputLimitExceeded) {
      normal={score:null,full:null,coreCorrect:null,state:'normal_process_unknown',process};
    } else {
      const line=process.stdout.split(/\r?\n/).findLast(x=>x.startsWith('__SOURCE102_NORMAL_REPORT__'));
      try {
        normal={...JSON.parse(line?.slice('__SOURCE102_NORMAL_REPORT__'.length)),
          state:'normal_observed_functional_results',program:ref(out+'/world/tool-1.result.json')};
      } catch(error) {
        normal={score:null,full:null,coreCorrect:null,state:'normal_output_parse_unknown',
          errorClass:error.name,error:error.message,program:ref(out+'/world/tool-1.result.json')};
      }
    }
  } finally { await world.close(); }
  assert.equal(hash(artifactPath),artifactSha256,'Artifact changed during evaluation');
  normal={at:new Date().toISOString(),...binding,suite:ref(SOURCE+'/host-suite.cjs'),...normal};
  save(out+'/normal.json',normal);
  return normal;
}

if(process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
  const {values}=parseArgs({options:{artifact:{type:'string'},'artifact-sha256':{type:'string'},output:{type:'string'}}});
  assert(values.artifact && values['artifact-sha256'] && values.output,
    'Required: --artifact HOST_CAPTURE.json --artifact-sha256 SHA256 --output NEW_J_DIRECTORY');
  const result=await evaluateSerializerProject(values.artifact,values['artifact-sha256'],values.output);
  console.log(JSON.stringify({score:result.score,full:result.full,state:result.state,output:values.output}));
}
