// Link only. Evaluating grader entrypoints here would run them without a submission.
import vm from 'node:vm';
import fs from 'node:fs';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {isBuiltin,createRequire} from 'node:module';
const modules=new Map();
async function link(specifier,parent){
 const external=parent&&!specifier.startsWith(".")&&!isBuiltin(specifier);
 const id=external?pathToFileURL(createRequire(parent.identifier).resolve(specifier)).href:isBuiltin(specifier)?specifier:new URL(specifier,parent?.identifier).href;
 if(modules.has(id))return modules.get(id);
 let mod;
 if(isBuiltin(id)||external){
  const exports=await import(id);
  mod=new vm.SyntheticModule(Object.keys(exports),()=>{},{identifier:id});
 }else{
  const source=fs.readFileSync(fileURLToPath(id),'utf8');
  if(source.includes('createRequire(')&&source.includes("('typescript')"))
   createRequire(new URL('../packages/core/package.json',import.meta.url)).resolve('typescript');
  mod=new vm.SourceTextModule(source,{identifier:id});
 }
 modules.set(id,mod);
 return mod;
}
for(const file of JSON.parse(fs.readFileSync(0,'utf8'))){
 const mod=await link(pathToFileURL(file).href);
 if(mod.status==='unlinked')await mod.link(link);
}
