import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {DockerSession} from '../../../../packages/core/dist/execution/sessionRunner.js';
const [contractFile,answerFile,outputFile]=process.argv.slice(2),contract=JSON.parse(fs.readFileSync(contractFile,'utf8'));
const root=outputFile+'.execution';fs.mkdirSync(root+'/temp',{recursive:true});process.env.TEMP=root+'/temp';process.env.TMP=root+'/temp';
const save=(name,x)=>fs.writeFileSync(root+'/'+name,JSON.stringify(x,null,2)+'\n',{flag:'wx'});
const prepare=spawnSync(process.env.ZXBENCH_PYTHON,['-I','-B','-X','utf8',path.join(path.dirname(import.meta.filename),'prepare-next-original803-book-xsd-20261117.py'),answerFile,root+'/candidate.xsd',root+'/parse.json'],{windowsHide:true,encoding:'utf8',timeout:10000});
if(prepare.error)throw prepare.error;
if(prepare.status!==0)throw Error('XML_PREPARATION_FAILED: '+prepare.stderr);
const parsed=JSON.parse(fs.readFileSync(root+'/parse.json','utf8'));
let session,imageId=null,infrastructureError=null,compile=null,observation=null;const facts=[];
if(parsed.parseSucceeded){
 try{
  const inputs=contract.groups.flatMap(g=>g.observations),files=[{path:'candidate.xsd',content:fs.readFileSync(root+'/candidate.xsd','utf8')},
    {path:'BookXsdProbe.java',content:fs.readFileSync(path.join(path.dirname(contractFile),'BookXsdProbe.java'),'utf8')},...inputs.map((x,i)=>({path:'case-'+i+'.xml',content:x.xml}))];
  session=await DockerSession.create({image:contract.image,expectedImageId:contract.expectedImageId,memoryMb:384,cpuLimit:1,pidsLimit:96,workspaceMb:96,timeoutMs:100000,maxOutputBytes:1000000,files});
  imageId=session.imageId;save('owned-container.json',{name:session.containerName,imageId,network:'none',ports:0,expectedValuesInsideContainer:false});
  compile=await session.exec('/opt/java/openjdk/bin/javac -J-Xmx128m -d /workspace/build /workspace/BookXsdProbe.java');save('probe-compile.json',compile);
  if(compile.exitCode!==0||compile.timedOut||compile.outputLimitExceeded)throw Error('STATIC_PROBE_COMPILATION_FAILED');
  const result=await session.exec('/opt/java/openjdk/bin/java -Xmx192m -cp /workspace/build BookXsdProbe '+inputs.length);save('native-validation.json',result);
  if(result.exitCode!==0||result.timedOut||result.outputLimitExceeded)throw Error('NATIVE_XSD_OBSERVATION_INCOMPLETE');
  observation=JSON.parse(result.stdout);save('native-observations.json',observation);
  if(observation.schemaCompiled){
   if(observation.observations.length!==inputs.length)throw Error('INCOMPLETE_INSTANCE_OBSERVATIONS');
   let index=0;
   for(const group of contract.groups){const observations=group.observations.map(item=>{const r=observation.observations[index++];return {...item,actual:r.valid,passed:r.valid===item.expected,errors:r.valid===item.expected?[]:[r.error]};});
    facts.push({id:group.id,description:group.description,kind:'business',passed:observations.every(x=>x.passed),observations});}
  }
 }catch(error){infrastructureError=String(error.message);}
 finally{if(session)await session.close();}
}
const observed=!!observation?.schemaCompiled&&!infrastructureError,ratio=observed?facts.filter(x=>x.passed).length/facts.length:null;
const business=observed?100*ratio:null,score=observed?90*ratio+10*parsed.carrier.filter(x=>x.passed).length/parsed.carrier.length:null;
fs.writeFileSync(outputFile,JSON.stringify({state:observed?'normal_scored':infrastructureError?'unknown_execution_environment':'unknown_invalid_schema',score,businessScore:business,businessFull:observed?business===100:null,businessObserved:observed,
 parseSucceeded:parsed.parseSucceeded,parseError:parsed.parseError,compileError:observation?.compileError??null,infrastructureError,formatOnlyNonFull:observed&&business===100&&score<100,
 facts,carrier:parsed.carrier,environmentImageId:imageId,validator:observation?{javaRuntime:observation.javaRuntime,schemaFactory:observation.schemaFactory,xsd:'1.0',network:false}:null,
 legacyResult:{formatParseSuccess:parsed.parseSucceeded},executionRoot:root,
 measurement:'Actual JAXP/Xerces XSD1.0 compilation and instance validation in pinned cached Java17 container, including arbitrary-precision positiveInteger. Prefix/type-layout/style not semantic criteria. Values expected by host remain outside container.',
 newModelCalls:0,oldAnswersReplayedOrRegraded:0,APIJudge:0},null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({state:observed?'normal_scored':'unknown',score,businessScore:business,infrastructureError}));
