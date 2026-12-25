import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import type {Scenario} from '@zxbench/types';
import {boundRuntimeResource,runtimeResource} from '../../../../scripts/runtime-resource.mjs';
import {requireStructuredPython} from '../evaluators/structuredPythonRuntime.js';

type Ref={path:string;sha256:string};
type Binding={sourceId:string;runtime?:Ref;requiredArtifacts:Ref[];graderCommand?:string[];independentParts?:string[]};
const manifest=fs.readFileSync(runtimeResource('data/execution/portable-graders.json'));
if(createHash('sha256').update(manifest).digest('hex')!=='8652dac846c20b17d890b16b213802474ed8e927a19040940febc5e62b1f834e')
 throw Error('PORTABLE_GRADER_MANIFEST_CHANGED');
const pins:Record<string,{original:string;portable:string}>=JSON.parse(manifest.toString('utf8'));
const extractor='data/execution/offline-scoring/scorers/extract-next-original803-submitted-code-20261117.mjs';
const hash=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
export const legacyMembership=(ref:Ref)=>ref.path==='data/execution/program-engineering/tasks/NEXT-PR-AGENT-040/hidden-grader.json'
 &&ref.sha256==='8ac4a886abce862d9007bf47d63f9b96972ffed2a8bc217f58e51d8bd193eb22';

// Dashboard revisions share a digest, but only v2 ships a live budget module.
export function candidateRuntime(ref:Ref):Ref|undefined{
 if(ref.path==='data/execution/reviewed-dashboards-v2/runtime.mjs'
    &&ref.sha256==='57db3454bc49e475eba952293a566cb0e71eddd226f15a34bdd986880104e55e')
  return {path:ref.path.replace('runtime.mjs','candidate-budget.mjs'),sha256:'5d5c9d32d2ac824688d480e22dbb53d737fc33c9faa6756413b50d590198a2b1'};
 if(ref.path==='data/execution/native-worlds/NEXT-SO-SERIALIZER-PROPERTY-IDENTITY-REPAIR-ORIGINAL102-001/runtime.mjs'
    &&ref.sha256==='4c0f169c10f96e1c9d9345a48f467b16a908a2ed9dc233ddb7eeb26846bf8131')
  return {path:ref.path.replace('runtime.mjs','candidate-budget.mjs'),sha256:'366a624c6b11272fe86ff57fbcd445beeb4b80a3b308679d6c06a791797e6474'};
 return undefined;
}

// The frozen registry stays byte-identical. Only exact path + original digest pairs
// are migrated. A modified registry, candidate file or unrelated digest never qualifies.
export function checkedAsset(ref:Ref,code:string):Buffer{
 // Program bindings pin the pre-quota build. Verify both the archive and its live replacement.
 if(ref.path==='packages/core/dist/execution/sessionRunner.js'
    &&ref.sha256==='0baf0de8b323bb9545d7ba90272343bc941718e2887082d3d5bfbc71e0f49b57'){
  checkedAsset({...ref,path:'data/execution/offline-scoring/execution/sessionRunner.js'},code);
  return checkedAsset({...ref,sha256:'0817282e24d9acb58b98750fdc09435aea00a0176eccb928c7a64e8e3c389f2c'},code);
 }
 const pin=pins[ref.path];
 const file=legacyMembership(ref)?runtimeResource(ref.path.replace('hidden-grader.json','hidden-grader-v5.json')):boundRuntimeResource(ref);
 const bytes=fs.readFileSync(file);
 const expected=pin?.original===ref.sha256?pin.portable:ref.sha256;
 if(hash(bytes)!==expected)throw Error(code+': '+ref.path);
 if(pin&&ref.path!==extractor&&ref.path.includes('/extract-next-original803-'))
  checkedAsset({path:extractor,sha256:pins[extractor].portable},code);
 return bytes;
}

export function preflightFrozenGraders(scenarios:readonly Scenario[],deployment=false){
 const registries=new Map<string,Map<string,Binding>>(),files=new Set<string>(),modules=new Set<string>();
 const verify=(ref:Ref)=>{
  const key=JSON.stringify([ref.path,ref.sha256]);
  if(files.has(key))return;
  const bytes=checkedAsset(ref,'FROZEN_ASSET_CHANGED');
  files.add(key);
  if(ref.path.endsWith('.mjs')){
   for(const [entry] of bytes.toString('utf8').matchAll(/packages\/core\/dist\/[\w/.-]+\.js/g))
    modules.add(runtimeResource(entry));
  }
  if(ref.path.endsWith('/host/contract.json')){
   const contract=JSON.parse(bytes.toString('utf8'));
   if(contract.originalScorer)for(const item of [contract.originalScorer,contract.originalContract,...contract.runtimeInputs])verify(item);
  }
 };
 const visit=(registry:Map<string,Binding>,id:string)=>{
  const b=registry.get(id);
  if(!b)throw Error('FROZEN_SOURCE_MISSING: '+id);
  for(const ref of b.requiredArtifacts){
   verify(ref);
   if(ref.path.endsWith('.mjs'))modules.add(boundRuntimeResource(ref));
  }
  if(b.runtime){
   verify(b.runtime);modules.add(boundRuntimeResource(b.runtime));
   const live=candidateRuntime(b.runtime);
   if(live){verify(live);modules.add(boundRuntimeResource(live));}
  }
  for(const part of b.independentParts??[])visit(registry,part);
  const cmd=b.graderCommand;
  if(!cmd)return;
  const entry=cmd[0]==='node'?cmd[1]:cmd.find(arg=>arg.endsWith('.py'));
  if(!entry)throw Error('FROZEN_GRADER_MISSING: '+id);
  const script=b.requiredArtifacts.find(ref=>ref.path===entry);
  const file=script?boundRuntimeResource(script):runtimeResource(entry);
  if(!fs.existsSync(file))throw Error('FROZEN_GRADER_MISSING: '+id);
  if(cmd[0]==='node')modules.add(file);
 };
 for(const s of scenarios){
  const requirements=s.requirements as Record<string,{binding?:Ref}>;
  for(const name of ['selectedStructured','selectedProgram','selectedJson','nativeSource','source11']){
   const ref=requirements?.[name]?.binding;
   if(!ref)continue;
   const key=JSON.stringify([ref.path,ref.sha256]);
   let registry=registries.get(key);
   if(!registry){
    const data=JSON.parse(checkedAsset(ref,'FROZEN_REGISTRY_CHANGED').toString('utf8').replace(/^\uFEFF/,''));
    registry=new Map<string,Binding>((data.sources??[data]).map((b:Binding)=>[b.sourceId,b]));
    registries.set(key,registry);
   }
   visit(registry,s.id);
  }
 }
 if(deployment)for(const [file,pin] of Object.entries(pins))verify({path:file,sha256:pin.portable});
 if(!deployment&&!registries.size&&!scenarios.some(s=>s.grader==='structured_contract'))return;
 const python=requireStructuredPython('grader',true);
 if(modules.size){
  const probe=spawnSync(process.execPath,['--experimental-vm-modules',fileURLToPath(new URL('../../../../scripts/link-graders.mjs',import.meta.url))],
   {input:JSON.stringify([...modules]),encoding:'utf8',windowsHide:true,timeout:30000});
  if(probe.error)throw probe.error;
  if(probe.status!==0)throw Error('GRADER_LINK_FAILED: '+probe.stderr.slice(0,1600));
 }
 return {registries:registries.size,assets:files.size,modules:modules.size,python};
}
