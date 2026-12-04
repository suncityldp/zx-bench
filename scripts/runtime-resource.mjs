import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

const root=fs.realpathSync(fileURLToPath(new URL('../',import.meta.url)));
const within=(base,file)=>{
  const relative=path.relative(base,file);
  return Boolean(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative);
};

/** Runtime assets and output directories stay within the installed workspace. */
export function runtimeResource(input){
  if(typeof input!=='string'||!input||/^[a-z][a-z0-9+.-]*:\/\//i.test(input))throw Error('INVALID_RUNTIME_RESOURCE');
  const file=path.resolve(root,input);
  if(!within(root,file))throw Error('RUNTIME_RESOURCE_OUTSIDE_WORKSPACE');
  let ancestor=file;
  while(!fs.existsSync(ancestor))ancestor=path.dirname(ancestor);
  const resolved=fs.realpathSync(ancestor);
  if(resolved!==root&&!within(root,resolved))throw Error('RUNTIME_RESOURCE_OUTSIDE_WORKSPACE');
  return file;
}

export function localBenchmarkWorkspace(){
  const configured=process.env.ZXBENCH_LOCAL_BENCHMARK_ROOT?.trim();
  return configured?path.resolve(configured):undefined;
}

// Local registries are operator-supplied. They keep their original read-only
// file bindings. Callers verify the bound bytes before using them.
export function boundRuntimeResource(ref){
  if(localBenchmarkWorkspace() && path.isAbsolute(ref.path) && /^[a-f0-9]{64}$/.test(ref.sha256))
    return fs.realpathSync(ref.path);
  return runtimeResource(ref.path);
}

export function runtimeOutput(input){
  if(localBenchmarkWorkspace() && path.isAbsolute(input) && !within(root,path.resolve(input))){
    const key=createHash('sha256').update(path.resolve(input)).digest('hex').slice(0,20);
    return runtimeResource(path.join('logs','local-benchmark',key));
  }
  return runtimeResource(input);
}
