import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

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
