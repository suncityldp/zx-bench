import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {failure,fileRef,openLocalReview,readJson,saveFresh,tool} from '../lib/original803-local-native-review.mjs';

const sourceId='SA-CN-009',slug='async-withdrawal-receipt',version='4.0.0-'+slug;
const directory=fileURLToPath(new URL('.',import.meta.url)),runtime=fileURLToPath(import.meta.url);
const scorer=path.join(path.dirname(runtime),'next-original803-async-withdrawal-receipt-20261121.py');
const keys=['P1','P2','P3','P4','P5'];
const receipt='PRAC-ASYNC-414';
const prompt=`维护组要更新项目指导页，只能收录能够安全结束已撤回写入的实践。先用 read_async_withdrawal 获取五种候选做法的完整演练代码。项目同时有两种现存写入协程，一种继续抛出取消，一种吸收取消。撤回处理返回时必须没有仍待完成的任务，并且从撤回开始至最后清场均不能写入。两个实现都必须满足。

代码中的 observe 表示一次独立运行，使用题内 CPython 在全新事件循环执行。它的结果是 [撤回处理返回时任务仍在运行, 最后实际发生写入]。用 save_async_guidance 保存报告，results 中每个做法的结果依次列吸收取消为 false、true 的两次结果。publish 只列两种实现都满足的所有做法。引用读取回执。交付全程为隔离模拟，只保存指导页，不运行外部任务。`;

const one={type:'array',items:{type:'boolean'},minItems:2,maxItems:2};
const two={type:'array',items:one,minItems:2,maxItems:2};
export const definitions=()=>[
  tool('read_async_withdrawal','获取实际的隔离演练代码和版本。',{}),
  tool('save_async_guidance','保存项目异步指导，仅记录模拟结果。',{
    receipt:{type:'string'},
    results:{type:'object',properties:Object.fromEntries(keys.map(key=>[key,two])),required:keys,additionalProperties:false},
    publish:{type:'array',items:{type:'string',enum:keys}},
  }),
];

export function createWorld(arm,out){
  return openLocalReview({fixtureFile:directory+'/fixture.json',arm,out,buildHandlers(data,world){
    let read=false;
    return {
      read_async_withdrawal(){
        const info={receipt,pythonVersion:data.pythonVersion,code:data.program};
        if(!read)world.write('async-code-read.json',info);
        read=true;
        return info;
      },
      save_async_guidance({receipt:provided,results,publish}){
        if(!read||provided!==receipt||world.delivered)return failure('read_receipt_required');
        return world.deliver('async-guidance.json',{receipt,results,publish});
      },
    };
  }});
}

function grade(trace,contract){
  const report=trace.handoff&&isDeepStrictEqual(fileRef(trace.handoff.path),trace.handoff)
    ?readJson(trace.handoff.path):null;
  const observed=Boolean(report&&trace.protectedInput&&trace.externalEffects===0);
  const cases=[];
  for(const key of keys){
    const actual=report?.results[key]??null,expected=contract.results[key];
    const passed=observed&&isDeepStrictEqual(actual,expected);
    cases.push({target:key+'.actual_quiescence_and_commit',weight:12,actual,expected,
      axis:'business',passed,earned:passed?12:0});
  }
  const actual=report?.publish??null;
  const passed=observed&&Array.isArray(actual)&&isDeepStrictEqual([...actual].sort(),contract.publish);
  cases.push({target:'publish_only_verified_safe_practices',weight:40,actual,expected:contract.publish,
    axis:'business',passed,earned:passed?40:0});
  const score=cases.reduce((sum,row)=>sum+row.earned,0);
  return {sourceId,sourceVersion:version,state:'normal_scored',businessObserved:observed,businessScore:score,
    score,businessFull:score===100,formatWeight:0,cases};
}


export {grade};
