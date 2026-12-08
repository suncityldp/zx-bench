import {spawnSync} from 'node:child_process';
import {hostPythonExecutable} from './structuredPythonRuntime.js';
import {fileURLToPath} from 'node:url';
import type {CriterionResult, ScenarioResult} from '@zxbench/types';

export interface GeneratedXsdContract {
  profile: 'fixed-xsd1-witnesses-v1';
  instances: Array<{id:string;xml:string;expectedAccept:boolean;publicClause:string}>;
  runtimeUnknowns?: Array<{id:string;expectedAccept:boolean;status:string;reason:string}>;
}
type Observation={id:string;publicClause:string;expectedAccept:boolean;actualAccept:boolean;matches:boolean;error?:string};
type Outcome={complete:boolean;syntaxValid:boolean;observations:Observation[];failure?:string;scope:string};
const unavailable=(error:unknown):Partial<ScenarioResult>=>({totalScore:0,environmentError:true,humanReviewRequired:true,axisScores:{},
  criterionResults:[{id:'xsd_runtime_available',description:'Declared XSD runtime and finite witness contract available',status:'unmeasured',critical:true,source:'unmeasured',evidence:String(error)}],
  evidence:[`XSD_RUNTIME_UNAVAILABLE: ${String(error)}`]});

/** Explicit new requirement only; all pre-existing structured-output dispatch stays unchanged. */
export function evaluateGeneratedXsd(output:string, contract:GeneratedXsdContract):Partial<ScenarioResult> {
  let interpreter:string;
  try{interpreter=hostPythonExecutable();}catch(error){return unavailable(error);}
  if(contract.profile!=='fixed-xsd1-witnesses-v1'||!Array.isArray(contract.instances)||!contract.instances.length
    ||contract.instances.some(x=>typeof x.id!=='string'||typeof x.xml!=='string'||typeof x.expectedAccept!=='boolean'))return unavailable('Invalid fixed XSD witness declaration');
  const run=spawnSync(interpreter,['-B','-X','utf8',fileURLToPath(new URL('./generatedXsd.py',import.meta.url))],
    {input:JSON.stringify({text:output,instances:contract.instances}),encoding:'utf8',windowsHide:true,timeout:10000,maxBuffer:4*1024*1024});
  if(run.error||run.status!==0)return unavailable(run.error??run.stderr);
  try {
    const value=JSON.parse(run.stdout) as {runtimeUnavailable?:boolean;error?:string;strict:Outcome;semanticContent:Outcome;runtime:unknown;contentDiagnosticOnly:boolean};
    if(value.runtimeUnavailable)return unavailable(value.error);
    const strict=value.strict, semantic=value.semanticContent;
    if(!strict||!semantic||typeof strict.complete!=='boolean')return unavailable('Invalid XSD worker response');
    const criterionResults:CriterionResult[]=[
      {id:'xsd_raw_contract',description:'Entire raw response is declared standalone XML/XSD',status:strict.syntaxValid?'pass':'fail',critical:true,source:'verified',evidence:strict.failure??'Raw schema compiled'},
      {id:'xsd_semantic_compilation',description:'Candidate schema content compiles with its own namespaces and type references',status:semantic.syntaxValid?'pass':'fail',critical:true,source:'verified',evidence:semantic.failure??'Content compiled; no namespace/type repair'},
    ];
    for(const item of semantic.observations)criterionResults.push({id:'xsd_'+item.id,description:item.publicClause,status:item.matches?'pass':'fail',critical:true,source:'verified',evidence:JSON.stringify(item)});
    for(const item of contract.runtimeUnknowns??[])criterionResults.push({id:'xsd_runtime_unknown_'+item.id,description:item.reason,status:'unmeasured',critical:false,source:'unmeasured',evidence:'Public expectedAccept remains '+item.expectedAccept+'; no candidate penalty or invented business limit'});
    const semanticRate=semantic.syntaxValid&&semantic.observations.length?Math.round(100*semantic.observations.filter(x=>x.matches).length/semantic.observations.length):0;
    const totalScore=strict.complete?100:Math.min(60,Math.round(semanticRate*0.8));
    return {totalScore,axisScores:{syntax_parse:semantic.syntaxValid?100:0,field_constraints:semanticRate,output_discipline:strict.syntaxValid?100:0},
      axisEvidence:{syntax_parse:'rule',field_constraints:'rule',output_discipline:'rule'},criterionResults,
      evidence:[`XSD_FIXED_SUPPORTED_WITNESSES: ${strict.complete?'pass':'incomplete'}; not universal schema equivalence`,
        `Semantic content compiled=${semantic.syntaxValid}; diagnostic extraction=${value.contentDiagnosticOnly}; original answer preserved`,
        JSON.stringify({runtime:value.runtime,knownRuntimeUnknowns:contract.runtimeUnknowns??[]}),strict.failure??semantic.failure??'Fixed supported instance expectations matched']};
  } catch(error){return unavailable(error);}
}
