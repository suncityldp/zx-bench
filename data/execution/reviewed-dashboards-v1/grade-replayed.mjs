import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync,spawnSync} from 'node:child_process';
import {DockerSession} from '../../../packages/core/dist/execution/sessionRunner.js';
const [publicPath,goldPath,answer,output]=process.argv.slice(2);
const folder=path.dirname(publicPath),out=path.dirname(output),read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const pub=read(publicPath),gold=read(goldPath),files=read(path.join(path.dirname(answer),'physical-solution.json')).files;
const cases=read(path.join(folder,'replay-inputs.json'));const results=[];
function physicalScore(i,instance,reference,svg){
 const p=path.join(out,'day-'+i+'-public.json'),g=path.join(out,'day-'+i+'-gold.json'),f=path.join(out,'day-'+i+'-svg.xml'),o=path.join(out,'day-'+i+'-score.json');
 fs.writeFileSync(p,JSON.stringify({...pub,instance}),{flag:'wx'});fs.writeFileSync(g,JSON.stringify(reference),{flag:'wx'});fs.writeFileSync(f,svg,{flag:'wx'});
 execFileSync(process.env.ZXBENCH_PYTHON,['-I','-B','-X','utf8',path.join(folder,'grade.py'),p,g,f,o],{windowsHide:true});return read(o);
}
results.push(physicalScore(0,pub.instance,gold,fs.readFileSync(answer)));
const source=Buffer.from(files['solver.py'],'base64').toString('utf8');
const run="import sys,json,pathlib\nsys.path.insert(0,'/seed')\nfrom solver import solve\nout=solve(json.loads(pathlib.Path('/seed/input.json').read_text()))\nif not isinstance(out,str): raise TypeError('Expected an SVG string')\npathlib.Path('/workspace/replayed.svg').write_text(out,encoding='utf8')";
for(const [i,c] of cases.entries()){
 const session=await DockerSession.create({image:'python:3.12-alpine',expectedImageId:'sha256:d09d15e60962ca365d1cd544a48773bac9d33f2fb1b00f2aa0deec78ade7dc31',memoryMb:2048,workspaceMb:64,timeoutMs:160000,files:[{path:'solver.py',content:source},{path:'input.json',content:JSON.stringify(c.instance)}]});
 try{
  const proc=spawnSync('docker',['exec',session.containerName,'python3','-I','-B','-c',run],{timeout:120000,maxBuffer:8388608,windowsHide:true,encoding:'utf8'});
  if(proc.error&&proc.error.code!=='ETIMEDOUT')throw proc.error;
  if(proc.status!==0){
    if(!proc.error && /error response from daemon|cannot connect to the docker daemon/i.test(proc.stderr??''))throw Error('Docker service error during chart replay');
    results.push({score:0,core_solved:false,delivered:false,reason:proc.error?'solver_timeout':'solver_error',detail:(proc.stderr??'').slice(-600)});continue;
  }
  const svg=execFileSync('docker',['exec',session.containerName,'cat','/workspace/replayed.svg'],{timeout:30000,maxBuffer:8388608,windowsHide:true});
  results.push({...physicalScore(i+1,c.instance,c.reference,svg),delivered:true});
 }finally{await session.close();}
}
const score=results[0].score*.2+(results[1].score+results[2].score)*.4;
fs.writeFileSync(output,JSON.stringify({state:'normal_scored',score,businessScore:score,core_solved:results.every(r=>r.core_solved),days:results},null,2)+'\n',{flag:'wx'});

