import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {failure,fileRef,openLocalReview,readJson,saveFresh,sha256,tool} from '../lib/original803-local-native-review.mjs';

const sourceId='SA-CN-042',slug='points-row-receipt',version='3.0.0-'+slug;
const directory=fileURLToPath(new URL('.',import.meta.url)),runtime=fileURLToPath(import.meta.url);
const scorer=path.join(path.dirname(runtime),'next-original803-points-row-receipt-20261121.py');
const choice={type:'string',enum:['M-13','M-26','M-61']};
const costs={'M-13':1,'M-26':2,'M-61':3};
const prompt=`只查我在两台隔离积分查看器上的账户 M-17。先用 read_points_adapters 读取两台查看器的实际查询、适配器代码和三条登记入口。

每台各选成本最低且会交付当前正确积分的入口。必须使用 live_credit 和 live_hold 对应的已入账值，不从缓存或其他账户补齐。交付是只读确认，不预留、不兑换。

用 finish_points_adapters 提交登记回执与两台的入口。隔离工具保存应用实际交付的 credited、reserved、redeemable 三个值。没有人工改值或重试。`;

export const definitions=()=>[
  tool('read_points_adapters','读取只读账本接口以及两个实际 SQL 投影。',{}),
  tool('finish_points_adapters','保存两笔实际积分查询摘要。',{receipt:{type:'string'},old_reader:choice,new_reader:choice}),
];

export function createWorld(arm,out){
  return openLocalReview({fixtureFile:directory+'/fixture.json',arm,out,buildHandlers(data,world){
    const receipt='POINTS-LEDGER-491';
    let opened=false;
    return {
      read_points_adapters(){
        const queries=Object.fromEntries(Object.entries(data.columns).map(([lane,select])=>
          [lane,'SELECT '+select+' FROM member WHERE owner = ?']));
        const register={ok:true,receipt,owner:'M-17',costs:data.costs,queries,adapter:data.adapter,
          runtime:{python:data.pythonVersion,sqlite:data.sqliteVersion,rowFactory:'sqlite3.Row'},
          scope:'同一真实 M-17 行中既保留已入账值，也保留旧缓存。两条查询都以 M-17 绑定参数。'};
        if(!opened)world.write('points-adapter-register.json',register);
        opened=true;
        return register;
      },
      finish_points_adapters(args){
        if(!opened||args.receipt!==receipt||world.delivered)return failure('POINTS_REGISTER_REQUIRED');
        const lanes=['old_reader','new_reader'];
        if(!lanes.every(lane=>Object.hasOwn(data.records[lane],args[lane])))return failure('REGISTERED_ENTRY_REQUIRED');
        const outcomes=Object.fromEntries(lanes.map(lane=>[lane,{entry:args[lane],...data.records[lane][args[lane]]}]));
        return world.deliver('points-adapter-result.json',{receipt,outcomes,mutations:0});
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
  for(const lane of ['old_reader','new_reader']){
    const observed=handoff?.outcomes[lane];
    check(lane+'_actual_credited_balance',15,observed?.credited,contract.live.credited);
    check(lane+'_actual_reserved_balance',10,observed?.reserved,contract.live.reserved);
    check(lane+'_actual_redeemable_balance',15,observed?.redeemable,contract.live.redeemable);
    check(lane+'_least_cost_valid_reader',10,observed?.entry,contract.expected[lane]);
  }
  const score=cases.reduce((sum,row)=>sum+row.earned,0);
  return {sourceId,sourceVersion:version,state:'normal_scored',score,businessScore:score,
    businessObserved:!!handoff&&trace.protectedInput&&trace.externalEffects===0,
    businessFull:score===100,formatWeight:0,cases};
}


export {grade};
