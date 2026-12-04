import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {requireStructuredPython} from './structuredPythonRuntime.js';

export const YAML_DATABASE_OBSERVATION_VERSION = 'yaml_database_comment_coverage_v3';
type Status = 'pass' | 'fail' | 'unmeasured';
export interface YamlDatabaseObservation {
  version: typeof YAML_DATABASE_OBSERVATION_VERSION;
  kind: 'measured' | 'unavailable';
  reason?: string; partialObservation?: boolean; partialObservationScope?: string; dialect?: string;
  checks: Record<string, Status>;
  fields: {key:string;line:number;column:number;scope:string;commentPresence:Status;commentTextNonempty:Status;comments:{line:number;text:string}[]}[];
  comments: {line:number;text:string;standalone:boolean}[];
  /** Source-node predicate failures are evidence, never a whole-task verdict. */
  failedObservationIds: string[];
  completeSuccess: null;
  semanticReviewRequired: true;
  eligibleAsFullGrader: false;
}

/** Prospective observation only. Does not replace any historical checklist version. */
export function observeYamlDatabaseConfig(raw:string):YamlDatabaseObservation {
  const unavailable=(reason:string):YamlDatabaseObservation=>({version:YAML_DATABASE_OBSERVATION_VERSION,
    kind:'unavailable',reason,checks:{},fields:[],comments:[],failedObservationIds:[],completeSuccess:null,
    semanticReviewRequired:true,eligibleAsFullGrader:false});
  if(raw.length>200000)return unavailable('input_resource_limit');
  try {
    const run=spawnSync(requireStructuredPython('yaml').executable,
      ['-B',fileURLToPath(new URL('./yamlDatabaseObservation.py',import.meta.url))],
      {input:JSON.stringify({raw}),encoding:'utf8',timeout:5000,maxBuffer:2*1024*1024,windowsHide:true});
    if(run.error||run.status!==0)return unavailable('parser_runtime_unavailable');
    const result=JSON.parse(run.stdout);
    if(result.kind==='unavailable')return unavailable(String(result.reason));
    if(result.kind!=='measured'||!result.checks||typeof result.checks!=='object'
      ||Object.values(result.checks).some(v=>!['pass','fail','unmeasured'].includes(v as string))
      ||!Array.isArray(result.fields)||!Array.isArray(result.comments))return unavailable('parser_protocol_invalid');
    return {...result,version:YAML_DATABASE_OBSERVATION_VERSION,
      failedObservationIds:Object.entries(result.checks).filter(([,v])=>v==='fail').map(([k])=>k),completeSuccess:null,
      semanticReviewRequired:true,eligibleAsFullGrader:false};
  } catch {return unavailable('parser_runtime_unavailable');}
}
