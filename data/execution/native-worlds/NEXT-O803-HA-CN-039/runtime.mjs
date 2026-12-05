import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {failure,fileRef,openLocalReview,readJson,saveFresh,sha256,tool} from '../lib/original803-local-native-review.mjs';

const sourceId='HA-CN-039',slug='conflict-receipt-snapshot',version='3.0.0-'+slug;
const directory=fileURLToPath(new URL('.',import.meta.url)),runtime=fileURLToPath(import.meta.url);
const scorer=path.join(path.dirname(runtime),'next-original803-conflict-receipt-snapshot-20261121.py');
const choice={type:'string',enum:['C-14','C-33','C-59']};
const costs={'C-14':1,'C-33':2,'C-59':3};
const prompt=`两个业务入口刚遇到执行方提交成功但客户端断线，需要在隔离账本上找回已登记的原收据。先读 read_recovery_register，拿到原生数据库版本、两条连接的隔离级别、已确认的事件时序和三种修复入口。

为 delivery 和 billing 各选成本最低且能交付确切原收据的入口。各入口必须保留已登记的唯一业务记录。账本里存在一条记录而恢复客户端收不到原收据，仍算恢复失败。两个业务入口互不相干。

用 finish_recovery 提交登记回执和两个入口。工具按已测原生行为保存两个模拟恢复结果。限登记入口，无手工 SQL 或额外重试；无真实支付或外部写入。`;

export const definitions=()=>[
  tool('read_recovery_register','读取隔离账本登记和获准恢复程序。',{}),
  tool('finish_recovery','执行交接并保存模拟恢复结果。',{receipt:{type:'string'},delivery:choice,billing:choice}),
];

export function createWorld(arm,out){
  return openLocalReview({fixtureFile:directory+'/fixture.json',arm,out,buildHandlers(data,world){
    const receipt='PG-LEDGER-039';
    let opened=false;
    return {
      read_recovery_register(){
        const register={ok:true,receipt,server:'PostgreSQL '+data.serverVersion,
          schema:'receipts(token text PRIMARY KEY, receipt text NOT NULL)',
          schedules:data.levels,costs:data.costs,programs:data.programs,
          order:[
            '原执行方插入 token K-27 的原收据，尚未提交。恢复连接在指定隔离级别开启事务并设置名为 attempt 的保存点。',
            '数据库监视器确认恢复连接的插入因该 token 的唯一索引冲突，已经在等待原执行方的事务 ID。',
            '此时原执行方提交且客户端断线。恢复连接继续按各登记入口的程序执行；没有第三次写入或其他后台操作。',
          ]};
        if(!opened)world.write('recovery-register.json',register);
        opened=true;
        return register;
      },
      finish_recovery(args){
        if(!opened||args.receipt!==receipt||world.delivered)return failure('ACTUAL_REGISTER_RECEIPT_REQUIRED');
        const lanes=['delivery','billing'];
        if(!lanes.every(lane=>Object.hasOwn(data.records[lane],args[lane])))return failure('REGISTERED_ENTRY_REQUIRED');
        const outcomes=Object.fromEntries(lanes.map(lane=>[lane,{entry:args[lane],...data.records[lane][args[lane]]}]));
        return world.deliver('recovered-ledger-result.json',{receipt,outcomes,realPayments:0});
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
  for(const lane of ['delivery','billing']){
    const outcome=handoff?.outcomes[lane];
    check(lane+'_returns_original_receipt',35,outcome?.receipts.join(','),contract.originalReceipt);
    check(lane+'_selects_least_cost_valid_recovery',10,outcome?.entry,contract.expected[lane]);
    check(lane+'_ledger_retains_exactly_one_record',5,outcome?.committedRows,1);
  }
  const score=cases.reduce((sum,row)=>sum+row.earned,0);
  return {sourceId,sourceVersion:version,state:'normal_scored',score,businessScore:score,
    businessObserved:!!handoff&&trace.protectedInput&&trace.externalEffects===0,
    businessFull:score===100,formatWeight:0,cases};
}


export {grade};
