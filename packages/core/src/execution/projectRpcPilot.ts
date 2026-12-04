import { isDeepStrictEqual } from 'node:util';
import { runInContainer, type ContainerRunOptions } from './containerRunner.js';
import { QUICKJS_RUNTIME_IMAGE } from './quickJsObservation.js';
import { validObservationJson } from './quickJsObservation.js';

export interface ProjectRpcPilotContract {
  protocol: 'project-rpc-pilot-v1';
  entrypoint: string;
  calls: { exportedFunction: string; args: unknown[] }[];
  expected: unknown[];
}
const driver = `import fs from 'node:fs';
const request=JSON.parse(fs.readFileSync('/workspace/rpc-input.json','utf8'));
const write=process.stdout.write.bind(process.stdout);
console.log=console.info=console.warn=(...args)=>console.error(...args);
const mod=await import('./project/'+request.entrypoint);
const observations=[];
for(const call of request.calls){
 const fn=mod[call.exportedFunction];
 try{if(typeof fn!=='function')throw Error('EXPORTED_FUNCTION_REQUIRED');
 observations.push({kind:'return',value:await fn(...call.args)});}
 catch(e){observations.push({kind:'throw',name:e?.name??'Error',message:String(e?.message??e)});}
}
write(JSON.stringify({protocol:'project-rpc-pilot-v1',observations}));`;
const safePath = (p: string) => typeof p === 'string' && p.length > 0 && !p.includes('\\') && !p.includes(':') && !p.startsWith('/') && p.split('/').every(x => x !== '..' && x !== '.' && x.length > 0);
export function projectRpcPilotOptions(files: { path: string; content: string }[], c: ProjectRpcPilotContract): ContainerRunOptions {
  if (c.protocol !== 'project-rpc-pilot-v1' || !safePath(c.entrypoint) || !c.calls.length || c.calls.length !== c.expected.length
    || !c.calls.every(x => /^[A-Za-z_$][\w$]*$/.test(x.exportedFunction) && validObservationJson(x.args)) || !c.expected.every(validObservationJson)) throw Error('Invalid host-side RPC contract');
  if (!files.length || files.length > 200 || files.some(f => !safePath(f.path) || typeof f.content !== 'string') || new Set(files.map(f => f.path.toLowerCase())).size !== files.length || !files.some(f => f.path === c.entrypoint)) throw Error('Invalid project file snapshot');
  if (files.reduce((n, f) => n + Buffer.byteLength(f.content), 0) > 8 * 1024 * 1024) throw Error('Project snapshot exceeds declared 8MB pilot limit');
  return { image: QUICKJS_RUNTIME_IMAGE, localImageOnly: true,
    files: [...files.map(f => ({ path: 'project/' + f.path, content: f.content })), { path: 'rpc-driver.mjs', content: driver }, { path: 'rpc-input.json', content: JSON.stringify({ entrypoint: c.entrypoint, calls: c.calls }) }],
    command: ['node', 'rpc-driver.mjs'], readOnlyRoot: true, readOnly: true, networkDisabled: true, runAsNonRoot: true,
    memoryMb: 512, cpuLimit: 1, pidsLimit: 32, timeoutMs: 120000, maxOutputBytes: 262144, env: { HOME: '/tmp' },
  };
}
/** Expected outputs are compared only in the host; never returned as files, env or mounts. */
export function compareProjectRpcPilot(stdout: string, c: ProjectRpcPilotContract) {
  try {
    const r = JSON.parse(stdout);
    return r.protocol === c.protocol && Array.isArray(r.observations) && r.observations.length === c.expected.length
      && r.observations.every((o: any, i: number) => o?.kind === 'return' && validObservationJson(o.value) && isDeepStrictEqual(o.value, c.expected[i]));
  } catch { return false; }
}
export async function runProjectRpcPilot(files: { path: string; content: string }[], c: ProjectRpcPilotContract) {
  const result = await runInContainer(projectRpcPilotOptions(files, c));
  const measured = !result.infrastructureError && !result.timedOut && !result.outputLimitExceeded;
  return { state: !measured ? 'execution_unmeasured' : 'rpc_outcome_measured', strictPass: measured ? result.success && compareProjectRpcPilot(result.stdout, c) : null,
    result, limit: 'Checks JSON-visible API outcomes of the supplied project. Does not certify arbitrary in-process test integrity, callback timing metrics, hidden internals or immunity to container vulnerabilities.' };
}
