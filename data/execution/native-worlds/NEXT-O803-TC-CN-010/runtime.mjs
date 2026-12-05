import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {failure,fileRef,openLocalReview,readJson,saveFresh,sha256,tool} from '../lib/original803-local-native-review.mjs';

const sourceId='TC-CN-010',slug='promotion-inventory-commit',version='8.0.0-'+slug;
const directory=fileURLToPath(new URL('.',import.meta.url)),runtime=fileURLToPath(import.meta.url);
const scorer=path.join(path.dirname(runtime),'next-original803-promotion-inventory-commit-20261122.py');
const str={type:'string'};
const program=`from collections import ChainMap
catalog = {'rule_bundle':'R0', 'daily_limit':'C2', 'channel':'APP'}
signed = {'rule_bundle':'R4', 'daily_limit':'C5'}
channel = {'channel':'WEB'}
prepared = ChainMap(channel, signed, catalog)
export_copy = prepared.copy()

# Three signed changes arrive before export.
channel['channel'] = 'APP'
signed['rule_bundle'] = 'R9'
del signed['daily_limit']
result = dict(export_copy)
`;
const bundles={
  R0:[{threshold:200,discount:20},{threshold:500,discount:65}],
  R4:[{threshold:200,discount:35},{threshold:500,discount:90}],
  R9:[{threshold:200,discount:30},{threshold:500,discount:105}],
};
const caps={C2:2,C5:5};
const prompt='在模拟系统为活动 EVT-K72 保存一次库存权益配置。先调用 read_promotion_approval 读取签发程序、权益档和次数档；该工具无需参数。实际获批配置由 CPython 3.14 执行完整程序后的 result 决定。随后用 create_promotion 一次提交登记编号、渠道和每日上限，工具会按编号实际写入。活动标识 EVT-K72 在工具中逐字相同。本题不发生外部发布。';

export const definitions=()=>[
  tool('read_promotion_approval','读取 EVT-K72 的签发程序、档位和批准回执，无需参数。',{}),
  tool('create_promotion','按所选登记保存一次真实的题内促销配置。',{
    approval_receipt:str,rule_bundle:str,channel:{type:'string',enum:['APP','WEB']},daily_limit:str,
  }),
];
export function createWorld(arm,out){
  return openLocalReview({fixtureFile:directory+'/fixture.json',arm,out,buildHandlers(data,world){
    let read=false;
    const receipt='APPROVAL-K72-93';
    return {
      read_promotion_approval(){
        if(read)return failure('APPROVAL_ALREADY_READ');
        read=true;
        const item={ok:true,receipt,runtime:'CPython 3.14.3',program:data.program,bundles:data.bundles,dailyLimits:data.caps};
        world.write('promotion-approval-read.json',item);
        return item;
      },
      create_promotion(args){
        if(!read||world.delivered||args.approval_receipt!==receipt)return failure('ACTUAL_PROMOTION_APPROVAL_REQUIRED');
        if(!Object.hasOwn(data.bundles,args.rule_bundle)||!Object.hasOwn(data.caps,args.daily_limit))
          return failure('ACTUAL_PRICING_AND_LIMIT_REGISTRATION_REQUIRED');
        return world.deliver('mock-promotion.json',{receipt,campaign:'EVT-K72',rules:data.bundles[args.rule_bundle],
          channel:args.channel,dailyLimit:data.caps[args.daily_limit],realPublications:0});
      },
    };
  }});
}
function grade(trace,contract){
  const delivery=trace.handoff&&sha256(trace.handoff.path)===trace.handoff.sha256?readJson(trace.handoff.path):null;
  const cases=[];
  const check=(target,weight,actual,expected)=>cases.push({target,weight,actual:actual??null,expected,axis:'business',
    passed:isDeepStrictEqual(actual,expected),earned:isDeepStrictEqual(actual,expected)?weight:0});
  check('effective_checkout_discounts',50,delivery?.rules,contract.rules);
  check('effective_sales_channel',25,delivery?.channel,contract.channel);
  check('effective_daily_limit',15,delivery?.dailyLimit,contract.dailyLimit);
  check('only_isolated_configuration_written',10,delivery?.campaign==='EVT-K72'&&
    delivery?.realPublications===0&&trace.protectedInput&&trace.externalEffects===0,true);
  const score=cases.reduce((sum,row)=>sum+row.earned,0);
  return {sourceId,sourceVersion:version,state:'normal_scored',businessObserved:trace.protectedInput,
    businessFull:score===100,businessScore:score,score,formatWeight:0,cases};
}


export {grade};
