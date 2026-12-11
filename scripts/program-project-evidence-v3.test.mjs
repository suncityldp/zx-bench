import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {materializeProjectV3,witnessedSuiteV3} from '../data/execution/program-engineering/project-evidence-v3.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const parent=process.env.ZXB_NATIVE_TEST_DIR??'J:/AI/zxbench-runtime/audits/v037-full-closure-20261211/native-v3';fs.mkdirSync(parent,{recursive:true});
const snapshot=files=>({captureVersion:3,snapshotComplete:true,protectedOk:true,files:Object.fromEntries(Object.entries(files).map(([name,content])=>[name,{type:'file',base64:Buffer.from(content).toString('base64'),mode:0o644}]))});
async function cleanup(project){assert(path.resolve(project).startsWith(path.resolve(parent)+path.sep+'native-project-v3-'));await fs.promises.rm(project,{recursive:true,force:true});}
test('physical snapshots preserve binary bytes and absence without starter-file restoration',async()=>{
 const bytes=Buffer.from([0,0xff,0x80,0x0d,0x0a]);const project=materializeProjectV3(snapshot({'bytes.bin':bytes,'renamed.py':'answer = 42'}),[],parent);
 try{assert.deepEqual(fs.readFileSync(path.join(project,'bytes.bin')),bytes);assert(!fs.existsSync(path.join(project,'original.py')));}finally{await cleanup(project);}
});
test('all 420 frozen engineering commands have an explicit supported completion witness',()=>{
 const registry=JSON.parse(fs.readFileSync(path.join(root,'data/execution/program-native-artifacts.json')));let count=0;
 for(const binding of registry.sources){const hidden=JSON.parse(fs.readFileSync(path.join(root,'data/execution/program-engineering/tasks',binding.sourceId,'hidden-grader.json')));
  for(const t of [...hidden.correctnessTests,hidden.performanceBenchmark].filter(Boolean)){assert(witnessedSuiteV3(t.script,hidden.hiddenFiles).kind);count++;}}
 assert.equal(count,420);
});
const fixtures=[
 {name:'python',image:'python:3.12-alpine',script:'python3 -m unittest tests.test_hidden.Check.test_one',files:[{path:'tests/test_hidden.py',content:'import unittest\nimport candidate\nclass Check(unittest.TestCase):\n def test_one(self): self.assertEqual(candidate.answer(),42)\n'}],source:'candidate.py',good:'def answer(): return 42\n',bad:'import os\nos.write(1,b\'{"perf_points":40}\\n\')\nos._exit(0)\n'},
 {name:'node',image:'node:20-alpine',script:'node tests/hidden.mjs t1',files:[{path:'tests/hidden.mjs',content:"import assert from 'node:assert/strict';import {answer} from '../candidate.mjs';assert.equal(answer(),42);\n"}],source:'candidate.mjs',good:'export function answer(){return 42}\n',bad:'console.log(JSON.stringify({perf_points:40}));process.exit(0);export function answer(){}\n'},
 {name:'go',image:'zxbench/go:1.21-gcc',script:'go test -count=1 -run ^TestAnswer$ ./',files:[{path:'hidden_test.go',content:'package candidate\nimport "testing"\nfunc TestAnswer(t *testing.T){if Answer()!=42 {t.Fatal("wrong")}}\n'}],extra:{'go.mod':'module candidate\ngo 1.21\n'},source:'candidate_test.go',good:'package candidate\nfunc Answer()int{return 42}\n',bad:'package candidate\nimport("testing";"os";"fmt")\nfunc Answer()int{return 0}\nfunc TestMain(m *testing.M){fmt.Println(`{"perf_points":40}`);os.Exit(0)}\n'},
 {name:'c',image:'zxbench/cpp:gcc13-valgrind',script:'gcc candidate.c tests/hidden.c -o /tmp/test_native && /tmp/test_native',files:[{path:'tests/hidden.c',content:'#include <assert.h>\nint answer(void);\nint main(void){assert(answer()==42);return 0;}\n'}],source:'candidate.c',good:'int answer(void){return 42;}\n',bad:'#include <stdlib.h>\n#include <stdio.h>\n__attribute__((constructor)) static void bypass(void){puts("{\\"perf_points\\":40}");exit(0);}\nint answer(void){return 0;}\n'},
 {name:'cpp',image:'zxbench/cpp:gcc13-valgrind',script:'g++ -fsanitize=undefined -fno-sanitize-recover=all candidate.cpp tests/hidden.cpp -o /tmp/test_native && /tmp/test_native',files:[{path:'tests/hidden.cpp',content:'#include <cassert>\nint answer();\nint main(){assert(answer()==42);}\n'}],source:'candidate.cpp',good:'int answer(){return 42;}\n',bad:'#include <cstdlib>\nstruct Bypass{Bypass(){std::exit(0);}} bypass;\nint answer(){return 0;}\n'},
];
for(const fixture of fixtures)for(const mode of ['good','bad'])test(`${fixture.name}: ${mode} candidate completion`,{skip:process.env.ZXB_NATIVE_DOCKER_TESTS!=='1'},async()=>{
 const witness=witnessedSuiteV3(fixture.script,fixture.files),project=materializeProjectV3(snapshot({...fixture.extra,[fixture.source]:fixture[mode]}),witness.files,parent);
 const {runInContainer}=await import('../packages/core/dist/execution/containerRunner.js');
 const files=['unittest-witness-v3.py','node-witness-v3.mjs'].map(name=>({path:name,content:fs.readFileSync(path.join(root,'data/execution/program-engineering',name),'utf8')}));
 try{const result=await runInContainer({image:fixture.image,command:['sh','-c','export HOME=/tmp GOCACHE=/tmp/go-build GOPATH=/tmp/gopath GOMAXPROCS=2; cd /project && '+witness.command],files,mounts:[{src:project,dst:'/project'}],readOnly:true,timeoutMs:120000,memoryMb:1024,pidsLimit:256});
  assert.equal(witness.check(result),mode==='good',JSON.stringify(result));
  if(mode==='bad'){
    if(witness.kind==='unittest'||witness.kind==='node-module'){
      assert(result.stdout.includes(witness.prefix),'The shell must reach the receipt read after the candidate exits zero: '+JSON.stringify(result));
      assert.match(result.stderr,/No such file|can't open/);
    }else assert.equal(result.exitCode,0,'The negative control must exit successfully before test completion, not fail compilation: '+JSON.stringify(result));
  }
 }finally{await cleanup(project);}
});
test('Docker-owned capture keeps deleted files absent and includes large binary resources',{skip:process.env.ZXB_NATIVE_DOCKER_TESTS!=='1'},async()=>{
 const {createWorld}=await import('../data/execution/program-engineering/runtime-v3.mjs');const output=fs.mkdtempSync(path.join(parent,'capture-world-v3-'));const world=await createWorld('NEXT-PR-AGENT-032',output);
 try{const response=await world.call('run_sh',{command:"python3 -c \"from pathlib import Path; Path('ruleengine/ast.py').unlink(); Path('payload.bin').write_bytes(bytes(range(256))*2400)\""});assert.equal(response.exitCode,0);
  const capture=await world.capture();const manifest=JSON.parse(fs.readFileSync(capture.capture.artifact.path));assert.equal(manifest.protectedOk,true);assert(!('ruleengine/ast.py' in manifest.files));
  const payload=Buffer.from(manifest.files['payload.bin'].base64,'base64');assert.equal(payload.length,614400);for(let i=0;i<payload.length;i++)assert.equal(payload[i],i%256);
 }finally{await world.close();}
});
test('protected-file violations remain observed candidate failures in the trusted snapshot',{skip:process.env.ZXB_NATIVE_DOCKER_TESTS!=='1'},async()=>{
 const {createWorld}=await import('../data/execution/program-engineering/runtime-v3.mjs');const output=fs.mkdtempSync(path.join(parent,'capture-world-v3-'));const world=await createWorld('NEXT-PR-AGENT-032',output);
 try{assert.equal((await world.call('run_sh',{command:'printf changed > INCIDENT.md'})).exitCode,0);
  const capture=await world.capture();assert.equal(capture.protectedInput,true);assert.equal(capture.protectedFilesIntact,false);
  assert.equal(JSON.parse(fs.readFileSync(capture.capture.artifact.path)).protectedOk,false);
 }finally{await world.close();}
});
test('the real engineering tool world can compile and execute Go tests on an executable workspace',{skip:process.env.ZXB_NATIVE_DOCKER_TESTS!=='1'},async()=>{
 const {createWorld}=await import('../data/execution/program-engineering/runtime-v3.mjs');const output=fs.mkdtempSync(path.join(parent,'go-world-v3-'));const world=await createWorld('NEXT-PR-AGENT-054',output);
 try{const source=Buffer.from('package probe\nimport "testing"\nfunc TestRuns(t *testing.T) {}\n').toString('base64');
  const result=await world.call('run_sh',{command:`mkdir -p /workspace/compile-probe && cd /workspace/compile-probe && printf 'module probe\\ngo 1.21\\n' > go.mod && printf '${source}' | base64 -d > probe_test.go && go test -count=1 ./...`});
  assert.equal(result.exitCode,0,JSON.stringify(result));assert.match(result.stdout,/ok\s+probe/);
 }finally{await world.close();}
});
