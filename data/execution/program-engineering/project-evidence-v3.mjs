import fs from 'node:fs';import path from 'node:path';import {randomUUID} from 'node:crypto';

export function materializeProjectV3(captured,hiddenFiles,parent){
 if(captured.captureVersion!==3||captured.snapshotComplete!==true)throw Error('COMPLETE_PHYSICAL_SNAPSHOT_V3_REQUIRED');
 const project=fs.mkdtempSync(path.join(parent,'native-project-v3-'));
 const target=name=>{const value=path.resolve(project,name);if(value===project||!value.startsWith(project+path.sep)||name.includes('\\')||name.includes(':'))throw Error('Invalid physical snapshot path: '+name);return value;};
 const entries=Object.entries(captured.files);
 // Files are written before links, preventing an entry from redirecting writes.
 for(const [name,entry]of entries){const to=target(name);
  fs.mkdirSync(path.dirname(to),{recursive:true});
  if(entry.type==='directory')fs.mkdirSync(to,{recursive:true});
  else if(entry.type==='file'){fs.writeFileSync(to,Buffer.from(entry.base64,'base64'),{flag:'wx'});fs.chmodSync(to,entry.mode&0o777);}
  else if(!['symlink','hardlink'].includes(entry.type))throw Error('Unknown physical entry type: '+entry.type);
 }
 for(const [name,entry]of entries.filter(([,e])=>e.type==='symlink'||e.type==='hardlink')){
  const to=target(name),resolved=entry.type==='hardlink'?target(entry.target):path.resolve(path.dirname(to),entry.target);
  if(!resolved.startsWith(project+path.sep)&&resolved!==project)throw Error('Physical snapshot link escapes project: '+name);
  if(entry.type==='hardlink')fs.linkSync(resolved,to);else fs.symlinkSync(entry.target,to);
 }
 for(const hidden of hiddenFiles){const to=target(hidden.path);
  // A candidate link may not redirect trusted hidden file installation.
  let ancestor=path.dirname(to);while(ancestor!==project){if(fs.existsSync(ancestor)&&fs.lstatSync(ancestor).isSymbolicLink())throw Error('Hidden suite parent is a candidate link');ancestor=path.dirname(ancestor);}
  fs.mkdirSync(path.dirname(to),{recursive:true});if(fs.existsSync(to)||fs.lstatSync(to,{throwIfNoEntry:false}))fs.unlinkSync(to);
  fs.writeFileSync(to,hidden.content);
 }
 return project;
}

export function witnessedSuiteV3(script,hiddenFiles){
 const token=randomUUID(),prefix='ZXB_NATIVE_COMPLETED_'+token+':',receipt='/tmp/zxb-witness-'+token+'.json';
 let command=script;const files=hiddenFiles.map(f=>({...f}));let kind;
 if(/python3?\s+-m unittest\s+([^\s;]+)/.test(script)){
  const match=script.match(/python3?\s+-m unittest\s+([^\s;]+)/);
  command=script.replace(match[0],`python3 -I /workspace/unittest-witness-v3.py /project ${match[1]} ${receipt} unittest`);
  kind='unittest';
 }else if(/python3?\s+(tests\/[^\s;]+\.py)/.test(script)){
  const match=script.match(/python3?\s+(tests\/[^\s;]+\.py)/);
  command=script.replace(match[0],`python3 -I /workspace/unittest-witness-v3.py /project /project/${match[1]} ${receipt} benchmark`);
  kind='python-benchmark';
 }else if(/\bnode\s+(tests\/[^\s;]+\.mjs)(.*)$/.test(script)){
  const match=script.match(/\bnode\s+(tests\/[^\s;]+\.mjs)(.*)$/);
  command=script.replace(match[0],`node /workspace/node-witness-v3.mjs /project/${match[1]} ${receipt}${match[2]}`);
  kind='node-module';
 }else if(/\bgo test\b/.test(script)){
  command=script.replace(/\bgo test\b/,'go test -p 1 -json');kind='go-test';
 }else{
  let found=false;
  for(const file of files){
   if(!/\.(?:c|cpp|cc)$/.test(file.path)||!script.includes(file.path))continue;
   const main=file.content.match(/\bint\s+main\s*\(([^)]*)\)/);if(!main)continue;
   // Falling off main has an implicit zero return in C and C++; renaming main
   // must preserve that language rule before wrapping the entry point.
   const start=file.content.indexOf('{',main.index+main[0].length);let depth=0,quote='',comment='',end=-1;
   for(let i=start;i<file.content.length;i++){
    const c=file.content[i],next=file.content[i+1];
    if(comment==='line'){if(c==='\n')comment='';continue;}
    if(comment==='block'){if(c==='*'&&next==='/'){comment='';i++;}continue;}
    if(quote){if(c==='\\')i++;else if(c===quote)quote='';continue;}
    if(c==='/'&&next==='/'){comment='line';i++;continue;}if(c==='/'&&next==='*'){comment='block';i++;continue;}
    if(c==='"'||c==="'"){quote=c;continue;}if(c==='{')depth++;else if(c==='}'&&--depth===0){end=i;break;}
   }
   if(end<0)throw Error('Unbalanced trusted native main');
   file.content=file.content.slice(0,end)+'\nreturn 0;\n'+file.content.slice(end);
   const args=main[1].trim(),params=args&&args!=='void'?'int argc, char **argv':'void';
   file.content=file.content.replace(/\bint\s+main\s*\(/,'int zxb_frozen_suite_main(')
    +`\n#include <stdio.h>\nint main(${params}) { int status = zxb_frozen_suite_main(${params==='void'?'':'argc, argv'}); if (status == 0) fprintf(stderr, "${prefix}ok\\n"); return status; }\n`;
   found=true;
  }
  if(!found)throw Error('No supported completion witness for frozen suite: '+script);
  kind='native-main';
 }
 if(kind==='unittest'||kind==='python-benchmark'||kind==='node-module')command+=` && printf '\\n${prefix}' && cat ${receipt}`;
 return {command,files,kind,prefix,check(result){
  if(result.exitCode!==0||result.timedOut)return false;
  if(kind==='native-main')return result.stderr.includes(prefix+'ok');
  if(kind==='go-test'){
   const events=result.stdout.split(/\r?\n/).flatMap(line=>{try{return [JSON.parse(line)];}catch{return [];}});
   const runs=events.filter(e=>e.Action==='run'&&e.Test);
   return runs.length>0&&runs.every(run=>events.some(e=>e.Action==='pass'&&e.Test===run.Test&&e.Package===run.Package));
  }
  const line=result.stdout.slice(result.stdout.lastIndexOf(prefix)+prefix.length).trim();
  if(!result.stdout.includes(prefix))return false;
  try{const evidence=JSON.parse(line);return evidence.completed===true&&(kind!=='unittest'||evidence.successful===true&&evidence.testsRun>0);}catch{return false;}
 }};
}

export function benchmarkOutputV3(result){
 const lines=result.stdout.split(/\r?\n/).flatMap(line=>{
  try{const value=JSON.parse(line);return typeof value.Output==='string'?[value.Output.trimEnd()]:[line];}catch{return [line];}
 });
 return [...lines].reverse().find(line=>line.trim().startsWith('{')&&line.trim().endsWith('}')&&line.includes('perf_points'));
}
