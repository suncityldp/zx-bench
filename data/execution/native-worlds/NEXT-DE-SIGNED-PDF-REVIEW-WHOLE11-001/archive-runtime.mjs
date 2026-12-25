import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
export const R=fileURLToPath(new URL('.',import.meta.url));
export const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
export const sha=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');

export const ref=p=>({path:p,sha256:sha(p)});
export function save(p,x){fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,JSON.stringify(x,null,2)+'\n',{flag:'wx'});}

export const definitions = () => [
  {type:'function',function:{name:'archive_read',description:'读取给定公开档案路径。文本文件返回UTF-8；PDF返回页面文本、当前附件和原生相关对象。可指定通用字节区间。',parameters:{type:'object',properties:{paths:{type:'array',items:{type:'string'}},byte_offset:{type:'integer',minimum:0},byte_length:{type:'integer',minimum:0}},required:['paths'],additionalProperties:false}}},
  {type:'function',function:{name:'verify_pdf_signatures',description:'以公开授权证书核验所列PDF的CMS签名，返回实际密码校验和原生ByteRange/CMS摘要元数据。',parameters:{type:'object',properties:{paths:{type:'array',items:{type:'string'}}},required:['paths'],additionalProperties:false}}},
  {type:'function',function:{name:'run_python',description:'隔离执行一个Python3.12标准库模块，须定义solve(instance)。instance.files是全部公开文件的路径到base64内容映射。返回函数实际结果和执行记录。所有调用共享120秒程序预算，禁网；不提供参考答案。',parameters:{type:'object',properties:{code:{type:'string'}},required:['code'],additionalProperties:false}}},
  {type:'function',function:{name:'submit_register',description:'提交完整登记JSON对象；本轨迹最后一次成功提交为交付。未使用此工具时可在最终正文交付完整JSON。',parameters:{type:'object',properties:{answer:{type:'object',properties:{queries:{type:'array',items:{type:'object'}}},required:['queries'],additionalProperties:true}},required:['answer'],additionalProperties:false}}},
];

export async function createWorld(folder,out){
  const root=out+'/tool-context';fs.mkdirSync(root,{recursive:true});let ordinal=0,submissions=0,closed=false;
  save(root+'/opened.json',{at:new Date().toISOString(),kind:'readonly_public_file_tool_context',nativePersistentContainerCreated:false,expectedAnswersOrAuthorPrivateMounted:false});
  return {
    async call(name,args,remainingMs){
      assert(!closed);const n=++ordinal,base=root+'/calls/'+String(n).padStart(2,'0');fs.mkdirSync(base,{recursive:true});save(base+'/request.json',{name,arguments:args,trajectorySecondsRemaining:remainingMs/1000});
      if(name==='submit_register'){
        if(!args.answer||!Array.isArray(args.answer.queries)){const error={ok:false,errorClass:'DeliverySchemaError',error:'answer.queries must be an array'};save(base+'/result.json',error);return error;}
        ++submissions;const text=JSON.stringify(args.answer,null,2)+'\n',version=root+'/answer-version-'+String(submissions).padStart(2,'0')+'.json';fs.writeFileSync(version,text,{flag:'wx'});fs.writeFileSync(root+'/answer.json',text);
        const result={ok:true,submitted:true,version:submissions};save(base+'/result.json',result);return result;
      }
      assert(['archive_read','verify_pdf_signatures','run_python'].includes(name),'TOOL_NOT_ALLOWED');
      const p=spawnSync(process.env.ZXBENCH_PYTHON,['-I','-B','-X','utf8',R+'/archive_tool.py','--request',base+'/request.json','--context',root,'--output',base+'/actual'],{encoding:'utf8',windowsHide:true,timeout:name==='run_python'?undefined:remainingMs,env:{...process.env,TEMP:out+'/temp',TMP:out+'/temp'}});
      fs.writeFileSync(base+'/stdout.txt',p.stdout??'');fs.writeFileSync(base+'/stderr.txt',p.stderr??'');save(base+'/process.json',{status:p.status,signal:p.signal,errorClass:p.error?.name??null,error:p.error?.message??null});
      if(p.status!==0){const error={ok:false,errorClass:p.error?.name??'ToolProcessError',error:p.error?.message??('Actual tool process exited '+p.status),stderr:p.stderr??''};save(base+'/result.json',error);return error;}
      const result=read(base+'/actual/result.json');save(base+'/result.json',result);return result;
    },
    async capture(finalMessage=''){
      const inputProtected=read(R+'/public-freeze-before-A.json').files.every(x=>sha(path.join(R,x.path))===x.sha256);let answerPath=root+'/answer.json',source='last_successful_submit_register';
      if(!fs.existsSync(answerPath)&&finalMessage.trim()){
        fs.writeFileSync(root+'/final-explicit-content.txt',finalMessage,{flag:'wx'});let text=finalMessage.trim();const fenced=text.match(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i);if(fenced)text=fenced[1];
        let value;try{value=JSON.parse(text);}catch(error){save(root+'/final-capture-error.json',{errorClass:error.name,message:error.message});}
        if(value&&Array.isArray(value.queries)){save(root+'/answer.json',value);source='complete_explicit_final_JSON';}else if(!fs.existsSync(root+'/final-capture-error.json'))save(root+'/final-capture-error.json',{errorClass:'DeliverySchemaError',message:'Final JSON has no queries array'});
      }
      const available=fs.existsSync(answerPath);return {available,parseSucceeded:available,answer:available?read(answerPath):null,state:!inputProtected?'input_protection_unknown':available?'captured':'artifact_missing_or_unparseable',protectedInput:inputProtected,error:fs.existsSync(root+'/final-capture-error.json')?read(root+'/final-capture-error.json'):null,capture:{source,artifact:available?ref(answerPath):null,submissions,toolCalls:ordinal}};
    },
    async close(){closed=true;save(root+'/closed.json',{at:new Date().toISOString(),kind:'readonly_public_file_tool_context',closed:true,persistentNativeContainerCreated:false,toolCalls:ordinal,submissions});},
  };
}
