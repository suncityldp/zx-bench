import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {isDeepStrictEqual as same} from 'node:util';
import {extractSubmittedCode} from './extract-next-original803-submitted-code-20261117.mjs';
import {runIsolatedJsonSuite} from '../../../../packages/core/dist/execution/isolatedJson.js';
import {CONTAINER_IMAGES} from '../../../../packages/core/dist/execution/containerRunner.js';

const [contractFile,answerFile,outputFile]=process.argv.slice(2);
const contract=JSON.parse(fs.readFileSync(contractFile,'utf8'));
const code=extractSubmittedCode(fs.readFileSync(answerFile,'utf8'),'python','amend_orders');
let suite,environmentImageId,infrastructureError;
if (code) {
  try {
    environmentImageId=execFileSync('docker',['image','inspect',contract.expectedImageId,'--format','{{.Id}}'],{
      encoding:'utf8',windowsHide:true,
    }).trim();
    if (environmentImageId!==contract.expectedImageId) throw Error('PINNED_PYTHON_IMAGE_MISMATCH');
    CONTAINER_IMAGES.python=environmentImageId;
    const temp=outputFile+'.execution/temp';
    fs.mkdirSync(temp,{recursive:true});
    process.env.TEMP=process.env.TMP=temp;
    const probe=fs.readFileSync(path.join(path.dirname(contractFile),'probe.py'),'utf8');
    suite=await runIsolatedJsonSuite(code+'\n'+probe,'python',{
      protocol:'isolated-json-v3',entrypoint:'reopen_order_handoff',cases:contract.cases,
    });
    infrastructureError=suite.infrastructureError;
  } catch (error) {
    infrastructureError=error.message;
  }
}
const businessObserved=Boolean(suite&&!infrastructureError&&!suite.details.some(row=>row.timedOut));
let reopened=null;
if (businessObserved) {
  try {reopened=JSON.parse(suite.details[0].actualOutput)[0];} catch {reopened=null;}
}
const expected=contract.scoring;
const fields=['quoteInputs','quoteOutputs','confirmInputs','confirmOutputs','ledger'];
const gates=[
  ['each_stage_runs_once_concurrently_then_hands_off',20,reopened?.failed===null
    && same(reopened.quoteCalled,expected.quoteCalled)&&same(reopened.confirmCalled,expected.confirmCalled)
    && reopened.separateTasks&&reopened.allQuotesBeforeConfirms&&reopened.quoteValuesDelivered&&reopened.orderInputUnchanged],
  ['caller_context_object_and_state_preserved',20,reopened?.outerSameObject&&reopened.outerUnchanged],
  ...Object.keys(expected.ledger).map(key=>[
    'isolated_native_quote_and_confirmation_'+key,25,
    fields.every(field=>same(reopened?.[field]?.[key],expected[field][key])),
  ]),
  ['persisted_ledger_contains_both_actual_results',10,reopened?.ledgerMatchesActual&&reopened.failed===null],
];
const cases=businessObserved?gates.map(([target,weight,condition])=>{
  const passed=condition===true;
  return {target,weight,passed,earned:passed?weight:0,axis:'business'};
}):[];
const score=businessObserved?cases.reduce((total,row)=>total+row.earned,0):null;
fs.writeFileSync(outputFile,JSON.stringify({
  sourceId:contract.sourceId,sourceVersion:contract.sourceVersion,state:businessObserved?'normal_scored':code?'outcome_unknown':'unparseable_answer',
  businessObserved,businessFull:businessObserved?score===100:null,businessScore:score,score,formatWeight:0,
  environmentImageId,infrastructureError:infrastructureError??null,reopened,cases,suite,
},null,2)+'\n',{flag:'wx'});
