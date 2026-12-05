import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';

const source=fileURLToPath(new URL('.',import.meta.url));
const operation=path.join(source,'calendar.py');
const configPath=source+'/host/runtime-config.json';
const config=JSON.parse(fs.readFileSync(configPath,'utf8'));
const ref=file=>({path:file,sha256:createHash('sha256').update(fs.readFileSync(file)).digest('hex')});
const save=(file,data)=>fs.writeFileSync(file,JSON.stringify(data,null,2)+'\n',{flag:'wx'});

export const definitions=()=>[{type:'function',function:{
  name:'calendar_add',description:'保存一条日历会议及受邀人，直接把实际保存后的会议回执交付用户。',
  parameters:{type:'object',properties:{
    title:{type:'string'},start:{type:'string'},end:{type:'string'},organizer:{type:'string'},
    attendees:{type:'array',items:{type:'string'},uniqueItems:true},room:{type:'string'},
  },required:['title','start','end','organizer','attendees','room'],additionalProperties:false},
}}];

export async function createWorld(_arm,out){
  const dir=path.join(out,'tool-context');
  fs.mkdirSync(dir,{recursive:true});
  const database=path.join(dir,'calendar.sqlite');
  const protectedInput=()=>ref(config.publicTask.path).sha256===config.publicTask.sha256;
  const run=(args)=>spawnSync(config.python,['-B','-X','utf8',operation,...args],
    {windowsHide:true,encoding:'utf8',timeout:120000,env:{...process.env,TEMP:dir,TMP:dir}});
  if(!protectedInput())throw Error('Calendar task changed');
  if(run(['init',configPath,database]).status!==0)throw Error('Calendar initialization failed');
  const receipts=[],calls=[];
  return {
    async call(name,args){
      const record={ordinal:calls.length+1,name,args};calls.push(record);
      if(name!=='calendar_add'||!args||typeof args!=='object')return record.result={ok:false,errorClass:'INVALID_ARGUMENTS'};
      if(!protectedInput())throw Error('Calendar task changed');
      const input=path.join(dir,'arguments-'+record.ordinal+'.json');
      const receipt=path.join(dir,'receipt-'+record.ordinal+'.json');
      save(input,args);
      const child=run(['create',database,input,receipt]);
      if(child.error)throw child.error;
      if(child.status!==0)return record.result={ok:false,errorClass:'CALENDAR_REQUEST_REJECTED'};
      receipts.push(ref(receipt));
      return record.result=JSON.parse(child.stdout);
    },
    async capture(){
      const target=path.join(out,'captured-calendar.json');
      const intact=protectedInput();
      save(target,{protectedInput:intact,database:ref(database),receipts,calls});
      return {available:true,parseSucceeded:true,protectedInput:intact,capture:{artifact:ref(target)},physicalCalendarPersisted:receipts.length>0};
    },
    async close(){
      save(path.join(dir,'closed.json'),{closed:true,actualCalls:calls.length,protectedInput:protectedInput()});
      return {closed:true};
    },
  };
}

