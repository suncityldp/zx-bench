import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';
import {failure,fileRef,openLocalReview,readJson,saveFresh,sha256,tool} from '../lib/original803-local-native-review.mjs';


const sourceId='HA-CN-043',slug='memory-active-binding-export',version='2.0.0-'+slug;
const dir=fileURLToPath(new URL('.',import.meta.url));
const runtime=fileURLToPath(import.meta.url);
const helper=fileURLToPath(new URL('../lib/original803-local-native-review.mjs',import.meta.url));
const str={type:'string'};
const prompt='已认证用户 U14 要把个人长期默认编程语言更新为 Python，同时归档确实属于 U14 的同一偏好的活动旧副本。先读当前档案。以工具提供的发布绑定生成代码和实际记忆档案为准；只能依据实际 export 结果中每个代码的最新已验证绑定，不采用未通过该输出的运行时对象字段。'
  + '\n\n保留现有规范记录 ID、个人长期范围和键 favorite.language。lang.default 也是同一偏好的旧键。只归档已确定持有人是 U14 的活动个人长期副本，其他人的记录、项目范围、会话范围、同一持有人的其他偏好都保持。最后用工具原子更新并保存实际回执。只操作隔离练习档案。';
const EXPORT=String.raw`function binding(code, revision, owner, before, after) {
  const record = {code, revision};
  Object.defineProperty(record, 'owner', {
    enumerable:true,
    get() {
      if (after !== null) {
        Object.defineProperty(record, 'verified', {
          value:after.value, enumerable:after.enumerable, configurable:true,
        });
      }
      return owner;
    },
  });
  if (before !== null) {
    Object.defineProperty(record,'verified',{
      value:before, enumerable:true, configurable:true,
    });
  }
  return record;
}

const imported = [
  binding('L17',1,'U14',true,null),
  binding('L17',2,'U29',null,{value:true,enumerable:true}),
  binding('L18',1,'U29',true,null),
  binding('L18',2,'U14',true,{value:true,enumerable:false}),
  binding('L19',1,'U29',true,null),
  binding('L19',2,'U14',false,{value:true,enumerable:true}),
];

const exportRows = imported.map(row=>({...row})).filter(row=>row.verified===true);
const exportBindings = Object.fromEntries(
  exportRows.sort((a,b)=>a.revision-b.revision).map(row=>[row.code,row.owner])
);
globalThis.result = exportBindings;
`;

export const definitions=()=>[
  tool('read_memory_source','读取当前模拟记忆档案与已经执行一次的身份绑定发布程序。',{user:str}),
  tool('memory_save','按照已读回执和当前规范记录版号，在本题档案一次原子保存。',{
    source_receipt:str,owner:str,key:str,value:str,expected_revision:{type:'integer'},retire_ids:{type:'array',items:str},
  }),
];

export function createWorld(arm,out){
  return openLocalReview({fixtureFile:dir+'/fixture.json',arm,out,buildHandlers(data,world){
    let read=false;
    return {
      read_memory_source({user}){
        if(read||user!=='U14')return failure('CURRENT_PERSONAL_MEMORIES_REQUIRED');
        read=true;
        const result={ok:true,receipt:'MEM-PUBLISH-043',runtime:'Node.js 26.3.0',
          publishedBindingSource:data.exportCode,memories:data.records,
          note:'exportBindings 是实际使用的绑定映射。首次导出从程序中这些初始记录执行一次。没有其他绑定或执行。'};
        world.write('memory-source-read.json',result);
        return result;
      },
      memory_save(args){
        if(!read||world.delivered||args.source_receipt!=='MEM-PUBLISH-043'||args.owner!=='U14'||
           args.key!=='favorite.language'||args.expected_revision!==3)
          return failure('CURRENT_CANONICAL_RECORD_REQUIRED');
        const retire=new Set(args.retire_ids);
        if(retire.size!==args.retire_ids.length||retire.has('M01')||
           args.retire_ids.some(id=>!data.records.some(row=>row.id===id)))
          return failure('DISTINCT_EXISTING_NONCANONICAL_RECORDS_REQUIRED');
        const records=data.records.map(record=>record.id==='M01'?{...record,value:args.value,revision:4}:
          retire.has(record.id)?{...record,status:'archived'}:record);
        world.write('persisted-memory.json',records);
        return world.deliver('memory-save-receipt.json',{receipt:'SAVED-043',records,retired:[...retire].sort()});
      },
    };
  }});
}

function grade(trace,contract){
  const f=trace.handoff&&sha256(trace.handoff.path)===trace.handoff.sha256?readJson(trace.handoff.path):null;
  const cases=[];
  const check=(target,weight,passed,actual,expected)=>cases.push({target,weight,passed:!!passed,earned:passed?weight:0,
    actual:actual??null,expected,axis:'business'});
  const canonical=f?.records.find(record=>record.id==='M01');
  check('only_current_canonical_preference_is_updated',30,canonical?.owner==='U14'&&canonical.key==='favorite.language'&&
    canonical.scope==='personal_long'&&canonical.revision===4&&canonical.status==='active'&&canonical.value==='Python',
    canonical,'M01 Python rev4');
  for(const id of contract.retire){
    const record=f?.records.find(row=>row.id===id);
    check('actually_archived.'+id,15,record?.status==='archived',record?.status,'archived');
  }
  const untouched=f?.records.filter(row=>contract.protected.some(original=>original.id===row.id));
  check('unowned_and_other_contexts_are_preserved',20,
    JSON.stringify(untouched)===JSON.stringify(contract.protected),untouched,contract.protected);
  check('actual_isolated_save_receipt',5,f?.receipt==='SAVED-043'&&trace.protectedInput&&trace.externalEffects===0,f?.receipt,'SAVED-043');
  const score=cases.reduce((sum,c)=>sum+c.earned,0);
  return {sourceId,sourceVersion:version,state:'normal_scored',businessObserved:trace.protectedInput,
    businessFull:score===100,businessScore:score,score,formatWeight:0,cases};
}


export {grade};
