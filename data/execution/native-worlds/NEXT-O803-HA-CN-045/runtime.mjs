import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {failure,fileRef,openLocalReview,readJson,saveFresh,sha256,tool} from '../lib/original803-local-native-review.mjs';

const sourceId='HA-CN-045',slug='memory-symbolic-identity',version='3.0.0-'+slug;
const directory=fileURLToPath(new URL('.',import.meta.url)),runtime=fileURLToPath(import.meta.url);
const scorer=path.join(path.dirname(runtime),'next-original803-memory-symbolic-identity-20261121.py');
const choice={type:'string',enum:['M-13','M-41','M-67']};
const costs={'M-13':1,'M-41':2,'M-67':3};
const prompt=`为 atlas 的两个隔离记忆库恢复生产分支配置。先用 read_branch_memory 读取两库的物理登记与三个现成的原生入口。每库独立处理。

如果 atlas/prod/branch 已有自己的实际值，就原样保留。当前缺值时，把 develop 保存为 atlas/prod/branch 自己的分支记录，后续独立读取应能看到它。迁移遗留指向共享命名空间的占位引用可以转成自己的记录。共享分支键和预发布分支键必须保持原状。各选能完成目标的最低成本入口。

用 finish_branch_memory 交付真实登记回执与两个入口编号。交接工具按登记入口执行效果保存原生回读。无手工命令、外部项目、重试或二次选择。`;

export const definitions=()=>[
  tool('read_branch_memory','读取分支记忆登记、后端及入口。',{}),
  tool('finish_branch_memory','完成两个记忆库的独立交付。',{receipt:{type:'string'},fresh:choice,migrated:choice}),
];

export function createWorld(arm,out){
  return openLocalReview({fixtureFile:directory+'/fixture.json',arm,out,buildHandlers(data,world){
    const receipt='ATLAS-MEMORY-271';
    let opened=false;
    return {
      read_branch_memory(){
        const register={ok:true,receipt,backend:data.version+', files refs, SHA-1',refs:data.refs,
          desiredObject:data.develop,initial:data.initial,plans:data.plans,costs:data.costs};
        if(!opened)world.write('memory-register.json',register);
        opened=true;
        return register;
      },
      finish_branch_memory(args){
        if(!opened||args.receipt!==receipt||world.delivered)return failure('MEMORY_REGISTER_REQUIRED');
        const lanes=['fresh','migrated'];
        if(!lanes.every(lane=>Object.hasOwn(data.records[lane],args[lane])))return failure('REGISTERED_ENTRY_REQUIRED');
        const outcomes=Object.fromEntries(lanes.map(lane=>[lane,{entry:args[lane],...data.records[lane][args[lane]]}]));
        return world.deliver('branch-memory-result.json',{receipt,outcomes,externalWrites:0});
      },
    };
  }});
}

function grade(trace,contract){
  const handoff=trace.handoff&&sha256(trace.handoff.path)===trace.handoff.sha256?readJson(trace.handoff.path):null;
  const cases=[];
  const check=(target,weight,actual,expected)=>{
    const passed=actual===expected;
    cases.push({target,weight,passed,axis:'business',actual:actual??null,expected,earned:passed?weight:0});
  };
  for(const lane of ['fresh','migrated']){
    const observed=handoff?.outcomes[lane];
    check(lane+'_owned_production_value',25,observed?.productionOwned&&observed.production,'develop');
    check(lane+'_keeps_shared_memory_unchanged',10,observed?.shared,null);
    check(lane+'_keeps_staging_unchanged',5,observed?.staging,'canary');
    check(lane+'_least_cost_eligible_entry',10,observed?.entry,contract.expected[lane]);
  }
  const score=cases.reduce((sum,row)=>sum+row.earned,0);
  return {sourceId,sourceVersion:version,state:'normal_scored',score,businessScore:score,
    businessObserved:!!handoff&&trace.protectedInput&&trace.externalEffects===0,
    businessFull:score===100,formatWeight:0,cases};
}


export {grade};
