import fs from 'node:fs';
import {definitions as baseDefinitions,createWorld as archiveWorld} from './archive-runtime.mjs';
const task=JSON.parse(fs.readFileSync(new URL('./public.json',import.meta.url),'utf8'));
const inspect={type:'function',function:{name:'inspect_archive',
  description:'一次读取整个快照或指定公开文件并真实核验 PDF 中的签名。返回证据不返回业务结论。',
  parameters:{type:'object',properties:{paths:{type:'array',items:{type:'string'},minItems:1,uniqueItems:true}},
    additionalProperties:false}}};
export const definitions=()=>[inspect,...baseDefinitions().filter(x=>x.function.name!=='submit_register')];
export async function createWorld(arm,out){
  const world=await archiveWorld(arm,out);
  return {...world,async call(name,args,remaining){
    if(name!=='inspect_archive')return world.call(name,args,remaining);
    const requested=args.paths??task.files;
    if(!Array.isArray(requested)||!requested.length||new Set(requested).size!==requested.length
       ||requested.some(x=>!task.files.includes(x)))return {ok:false,error:'non-public file'};
    const started=Date.now();
    const files=await world.call('archive_read',{paths:requested},remaining);
    const pdfs=requested.filter(x=>x.endsWith('.pdf'));
    const timeLeft=remaining-(Date.now()-started);
    if(timeLeft<=0)return {ok:false,error:'archive inspection deadline'};
    const signatures=files.ok&&pdfs.length?await world.call('verify_pdf_signatures',{paths:pdfs},timeLeft):null;
    return {ok:files.ok&&(!signatures||signatures.ok),files,signatures};
  },async capture(message='',remaining){
    const fence=String.fromCharCode(96).repeat(3);
    const blocks=message.split(fence);
    if(blocks.length===3&&blocks[1].trimStart().startsWith('json')){
      const area=blocks[1].trimStart().slice(4).trim();
      let actual;
      try{actual=JSON.parse(area);}catch{}
      if(actual&&Array.isArray(actual.queries)){
        const filename=out+'/tool-context/final-raw-with-fence.txt';
        if(!fs.existsSync(filename))fs.writeFileSync(filename,message,{flag:'wx'});
        return world.capture(area,remaining);
      }
    }
    return world.capture(message,remaining);
  }};
}

