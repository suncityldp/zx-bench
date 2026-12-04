import {createHash} from 'node:crypto';
import type {Scenario} from '@zxbench/types';
import type {ExecutionPreflightReceipt} from '../evaluators/index.js';
import {snapshotHash} from '../contracts/pack.js';
import {runInContainer} from './containerRunner.js';

type RecordLike=Record<string,any>;
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const imageId=(s:unknown):s is string=>typeof s==='string'&&/^sha256:[a-f0-9]{64}$/.test(s);
const sha=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const probe="import json,os,shutil,subprocess,sys\nr={}\nfor shell in ['sh','bash']:\n p=shutil.which(shell)\n r[shell]=p if p and subprocess.run([p,'-c','exit 0'],timeout=5,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==0 else None\nprint(json.dumps({'protocol':'cli-runtime-live-v1','shells':r,'python3':sys.executable,'pythonVersion':sys.version.split()[0],'uid':os.getuid()}))";

/** Trusted scenario policy, never candidate output. Hash binding is not independent review. */
export async function qualifyCliRuntimeAdmission(scenario:Scenario):Promise<ExecutionPreflightReceipt>{
 const req=(scenario.requirements??{}) as RecordLike,admission=req.executionRuntimeAdmission;
 const contractHash=snapshotHash({sourceId:scenario.id,prompt:scenario.promptTemplate,image:req.executionImage,imageId:req.executionImageId,admission});
 const unavailable=(reason:string,details:RecordLike={}):ExecutionPreflightReceipt=>({available:false,status:'unavailable',contractHash,
  evidence:[JSON.stringify({kind:'cli-runtime-admission-v1',sourceId:scenario.id,reason,...details,independentGold:0})]});
 if(admission===undefined)return {available:true,status:'not_required',contractHash,evidence:['No frozen CLI runtime admission declared; no interpreter or receipt qualification claimed.']};
 if(!admission||admission.version!==1||admission.mode!=='engineering_diagnostic')return unavailable('unsupported_or_formal_runtime_only_admission');
 if(typeof admission.publicContractJson!=='string'||typeof admission.qualificationReceiptJson!=='string'
  ||Buffer.byteLength(admission.publicContractJson)>1048576||Buffer.byteLength(admission.qualificationReceiptJson)>1048576
  ||!sha(admission.publicContractSha256)||!sha(admission.qualificationReceiptSha256))return unavailable('missing_or_invalid_frozen_runtime_evidence');
 if(hash(admission.publicContractJson)!==admission.publicContractSha256||hash(admission.qualificationReceiptJson)!==admission.qualificationReceiptSha256)return unavailable('frozen_runtime_evidence_hash_mismatch');
 let contract:RecordLike,receipt:RecordLike;
 try{contract=JSON.parse(admission.publicContractJson);receipt=JSON.parse(admission.qualificationReceiptJson);}catch{return unavailable('invalid_frozen_runtime_json');}
 if(!contract||!receipt||contract.id!==scenario.id||receipt.newContractScope?.sameSourceId!==scenario.id
  ||contract.task!==scenario.promptTemplate||contract.taskSha256!==hash(scenario.promptTemplate)
  ||receipt.publicContractRevision?.sha256!==admission.publicContractSha256)return unavailable('source_or_prompt_receipt_binding_mismatch');
 if(receipt.issue!=='NEXT-CLI-PROSPECTIVE-RUNTIME-READINESS-001'||receipt.softwareControls?.authorReferenceObservedPass!==true
  ||receipt.softwareControls?.knownCorrectOutputWithProtectedInputMutationRejected!==true)return unavailable('runtime_task_controls_not_qualified');
 const policy=contract.runtimeContract,expected=contract.expectedImageId;
 if(!imageId(expected)||req.executionImageId!==expected||policy?.expectedImageId!==expected||req.executionImage!==contract.image
  ||receipt.runtimeSelected?.contentImageId!==expected||receipt.runtimeSelected?.observedImageId!==expected)return unavailable('frozen_image_identity_mismatch');
 const shells=policy?.allowedShells;
 if(!Array.isArray(shells)||!shells.length||new Set(shells).size!==shells.length||shells.some(s=>!['sh','bash'].includes(s))||policy.python3!==true)return unavailable('unsupported_or_missing_shell_python_contract');
 const result=await runInContainer({image:expected,command:['python3','-I','-c',probe],files:[],localImageOnly:true,readOnlyRoot:true,
  networkDisabled:true,runAsNonRoot:true,timeoutMs:30000,maxOutputBytes:65536});
 if(!result.success||result.imageId!==expected||result.observedImageId!==expected)return unavailable('actual_runtime_probe_or_identity_failed',
  {expectedImageId:expected,dispatchImageId:result.imageId??null,observedImageId:result.observedImageId??null,exitCode:result.exitCode,infrastructureError:result.infrastructureError??null});
 let runtime:RecordLike;try{runtime=JSON.parse(result.stdout);}catch{return unavailable('actual_runtime_probe_invalid_json');}
 if(runtime?.protocol!=='cli-runtime-live-v1'||runtime.uid!==65534||typeof runtime.python3!=='string'||!runtime.python3
  ||shells.some(s=>typeof runtime.shells?.[s]!=='string'||!runtime.shells[s]))return unavailable('declared_interpreter_not_observed', {expectedImageId:expected,runtime});
 return {available:true,status:'qualified',contractHash,evidence:[JSON.stringify({kind:'cli-runtime-admission-v1',sourceId:scenario.id,
  mode:admission.mode,publicContractSha256:admission.publicContractSha256,qualificationReceiptSha256:admission.qualificationReceiptSha256,
  expectedImageId:expected,dispatchImageId:result.imageId,observedImageId:result.observedImageId,runtime,
  qualification:'frozen_development_receipt_binding_and_live_runtime_only',independentGold:0,formalAdoption:false})]};
}
