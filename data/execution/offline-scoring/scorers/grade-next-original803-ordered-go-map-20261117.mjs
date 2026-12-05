import fs from 'node:fs';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {extractSubmittedCode} from './extract-next-original803-submitted-code-20261117.mjs';
import {DockerSession} from '../execution/sessionRunner.js';
const [contractFile,answerFile,outputFile]=process.argv.slice(2),contract=JSON.parse(fs.readFileSync(contractFile,'utf8'));
const root=outputFile+'.execution';fs.mkdirSync(root+'/temp',{recursive:true});process.env.TEMP=root+'/temp';process.env.TMP=root+'/temp';
const save=(name,x)=>fs.writeFileSync(root+'/'+name,JSON.stringify(x,null,2)+'\n',{flag:'wx'});
const code=extractSubmittedCode(fs.readFileSync(answerFile,'utf8'),'go','MapOrdered');
let session,infrastructureError=null,compiled=false,compile=null,imageId=null;const cases=[];
if(code){
 try{
  session=await DockerSession.create({image:contract.image,expectedImageId:contract.expectedImageId,memoryMb:768,cpuLimit:2,pidsLimit:160,workspaceMb:256,timeoutMs:195000,maxOutputBytes:1000000,
   files:[{path:'go.mod',content:'module orderedbatch\n\ngo 1.21\n'},{path:'Candidate.go',content:code},{path:'Probe.go',content:fs.readFileSync(path.join(path.dirname(contractFile),contract.probeFile),'utf8')}]});
  imageId=session.imageId;save('owned-container.json',{name:session.containerName,imageId,network:'none',ports:0,expectedValuesInsideContainer:false});
  const env='HOME=/workspace TMPDIR=/workspace/temp GOCACHE=/workspace/gocache GOMODCACHE=/workspace/modcache GOPROXY=off GOSUMDB=off GOTOOLCHAIN=local CGO_ENABLED=0 GOMAXPROCS=2 ';
  compile=await session.exec('mkdir -p /workspace/temp && '+env+'/usr/local/go/bin/go build -p 1 -o /workspace/app .');save('compile.json',compile);
  compiled=compile.exitCode===0&&!compile.timedOut&&!compile.outputLimitExceeded;
  if(compile.timedOut||compile.outputLimitExceeded)infrastructureError='COMPILATION_OBSERVATION_INCOMPLETE';
  if(compiled)for(const fixture of contract.cases){
   const result=await session.exec(env+'timeout -s KILL 9 /workspace/app '+fixture.index);let value=null,parsed=false;
   if(result.exitCode===0&&!result.timedOut&&!result.outputLimitExceeded){try{value=JSON.parse(result.stdout);parsed=true;}catch{}}
   const observed=parsed&&value?.probeTimedOut!==true,passed=observed&&isDeepStrictEqual(value,fixture.expected);
   save('case-'+fixture.index+'.json',{result,value,parsed,observed});
   cases.push({id:fixture.id,index:fixture.index,passed,observed,value,noncoreBoundaryOnly:fixture.noncoreBoundaryOnly,exitCode:result.exitCode,timedOut:result.timedOut,outputLimitExceeded:result.outputLimitExceeded,stderr:result.stderr});
  }
 }catch(error){infrastructureError=String(error.message);}finally{if(session)await session.close();}
}
const observed=!!code&&!infrastructureError&&compiled&&cases.length===contract.cases.length&&cases.every(c=>c.observed);
const score=observed?100*cases.filter(c=>c.passed).length/contract.cases.length:null;
fs.writeFileSync(outputFile,JSON.stringify({state:observed?'normal_scored':'unknown_execution_or_answer',score,businessScore:score,businessFull:observed?cases.every(c=>c.passed):null,businessObserved:observed,
 parseSucceeded:!!code,formatOnlyNonFull:false,compiled,compile,infrastructureError,environmentImageId:imageId,cases,totalCases:contract.cases.length,executionRoot:root,legacyResult:{formatParseSuccess:!!code},
 measurement:'Pinned existing Go1.21.13 and go.mod1.21, one compilation, fresh process per16 finite channel-handshake observations. Host expected values; actual index/value capture, input snapshot, output prefix, unbuffered window, input-order errors, invocation-specific cancel and callback join. Handshake or execution timeout remains unknown, with no automatic0. No old answers replayed or global race/fairness proof.',
 newModelCalls:0,oldAnswersReplayedOrRegraded:0,sourceConnections:false},null,2)+'\n',{flag:'wx'});
