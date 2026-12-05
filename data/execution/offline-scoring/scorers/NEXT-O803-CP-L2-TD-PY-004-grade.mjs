import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {extractSubmittedCode} from '../execution/extract-next-original803-submitted-code-20261117.mjs';
import {runIsolatedJsonSuite} from '../execution/isolatedJson.mjs';
import {CONTAINER_IMAGES} from '../execution/containerRunner.js';

const [contractFile,answerFile,outputFile]=process.argv.slice(2),contract=JSON.parse(fs.readFileSync(contractFile,'utf8'));
const temp=outputFile+'.execution/temp';fs.mkdirSync(temp,{recursive:true});process.env.TEMP=temp;process.env.TMP=temp;
const answer=fs.readFileSync(answerFile,'utf8'),code=extractSubmittedCode(answer,'python','Accumulator');
let suite=null,infrastructureError=null,imageId=null;
if(code){
 try{
  imageId=execFileSync('docker',['image','inspect',contract.expectedImageId,'--format','{{.Id}}'],{encoding:'utf8',windowsHide:true}).trim();
  if(imageId!==contract.expectedImageId)throw Error('PINNED_PYTHON_IMAGE_MISMATCH');
  // This grader process resolves the existing runner's image alias to the exact local content ID.
  CONTAINER_IMAGES.python=imageId;
  const probe=fs.readFileSync(path.join(path.dirname(contractFile),contract.probeFile),'utf8');
  suite=await runIsolatedJsonSuite(code+'\n'+probe,'python',{protocol:'isolated-json-v1',entrypoint:contract.entrypoint,cases:contract.cases});
  infrastructureError=suite.infrastructureError??null;
 }catch(error){infrastructureError=String(error.message);}
}
const observed=!!suite&&!infrastructureError,score=observed?100*suite.passed/suite.total:null;
fs.writeFileSync(outputFile,JSON.stringify({sourceId:contract.sourceId,sourceVersion:contract.sourceVersion,state:observed?'normal_scored':code?'unknown_execution_environment':'unparseable_answer',
 score,businessScore:score,businessFull:observed?suite.passed===suite.total:null,businessObserved:observed,parseSucceeded:!!code,
 formatOnlyNonFull:false,environmentImageId:imageId,infrastructureError,suite,legacyResult:{formatParseSuccess:!!code},
 measurement:contract.cases.length+' independent candidate-only Python3.12 container observations. Inputs and observations inside; expected outputs and final verdict outside. Observe exact withdrawals, non-resurrection under out-of-order snapshots, scope rollback, valid ancestor transfers and independently inherited async streams. No keyword/patch-style score.',
 newModelCalls:0,oldAnswersReplayedOrRegraded:0,sourceConnections:false},null,2)+'\n',{flag:'wx'});
