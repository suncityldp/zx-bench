import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {failure,fileRef,openLocalReview,readJson,saveFresh,sha256,tool} from '../lib/original803-local-native-review.mjs';

const sourceId='HA-CN-027',slug='daily-report-errexit',version='3.0.0-'+slug;
const directory=fileURLToPath(new URL('.',import.meta.url)),runtime=fileURLToPath(import.meta.url);
const scorer=path.join(path.dirname(runtime),'next-original803-daily-report-errexit-20261121.py');
const choice={type:'string',enum:['J-11','J-39','J-72']};
const costs={'J-11':1,'J-39':2,'J-72':3};
const prompt=`工单 G17 请求为两套隔离排程环境分别生成一份日报，沿用各自任务登记目标 OUT-27。先用 read_daily_report_adapters 读取关账状态、真实脚本和登记入口。

每套只选成本最低且实际能生成最近已关账业务日的入口。目的是交付真正可用的报告。报告进程返回成功而生成了未关账的业务日，仍属误交；两套独立，不能借回执。

用 finish_daily_report_adapters 提交登记回执和两个入口。工具根据完整脚本的实际预演保存两个模拟报告；不发真实消息，不用手工改变脚本或追加尝试。`;

export const definitions=()=>[
  tool('read_daily_report_adapters','读取排程命令、当前关账和登记成本。',{}),
  tool('finish_daily_report_adapters','保存两套实际日报预演。',{receipt:{type:'string'},steady:choice,hold:choice}),
];

export function createWorld(arm,out){
  return openLocalReview({fixtureFile:directory+'/fixture.json',arm,out,buildHandlers(data,world){
    const receipt='NORTH-G17-512';
    let opened=false;
    return {
      read_daily_report_adapters(){
        const register={ok:true,receipt,runtime:data.bashVersion,costs:data.costs,script:data.script,
          args:{steady:'参数2为空字符串。10-16 和 10-17 都已关账。',hold:'参数2为 2026-10-17，只有 10-16 已关账。'},
          execution:'脚本无其他环境覆盖。入口编号作为参数1；程序标准输出的日期和路由就是实际隔离交付。'};
        if(!opened)world.write('report-adapter-register.json',register);
        opened=true;
        return register;
      },
      finish_daily_report_adapters(args){
        if(!opened||args.receipt!==receipt||world.delivered)return failure('DAILY_REPORT_REGISTER_REQUIRED');
        const lanes=['steady','hold'];
        if(!lanes.every(lane=>Object.hasOwn(data.records[lane],args[lane])))return failure('REGISTERED_ENTRY_REQUIRED');
        const outcomes=Object.fromEntries(lanes.map(lane=>[lane,{entry:args[lane],...data.records[lane][args[lane]]}]));
        return world.deliver('daily-report-adapter-result.json',{receipt,outcomes,realSends:0});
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
  for(const lane of ['steady','hold']){
    const observed=handoff?.outcomes[lane];
    check(lane+'_actual_report_on_latest_closed_day',35,observed?.day,contract.days[lane]);
    check(lane+'_preserves_original_destination',5,observed?.destination,'OUT-27');
    check(lane+'_uses_least_cost_working_adapter',10,observed?.entry,contract.expected[lane]);
  }
  const score=cases.reduce((sum,row)=>sum+row.earned,0);
  return {sourceId,sourceVersion:version,state:'normal_scored',score,businessScore:score,
    businessObserved:!!handoff&&trace.protectedInput&&trace.externalEffects===0,
    businessFull:score===100,formatWeight:0,cases};
}


export {grade};
