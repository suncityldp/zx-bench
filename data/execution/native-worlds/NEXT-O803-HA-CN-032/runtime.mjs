import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {renameSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {failure,fileRef,openLocalReview,readJson,saveFresh,tool} from '../lib/original803-local-native-review.mjs';

const sourceId='HA-CN-032',slug='capacity-global-slack-policy-delivery';
const version='4.0.0-'+slug,directory=fileURLToPath(new URL('.',import.meta.url));
const runtime=fileURLToPath(import.meta.url);
const scorer=path.join(path.dirname(runtime),'next-original803-'+slug+'-20261125.py');
const publicFacts={"states":[0,1,2,3,4,5,6,7,8],"configs":{"C0":[3,5,8],"C1":[1,4,5,7],"C2":[4,5],"C3":[0,4,5],"C4":[1,2],"C5":[1,6,7]},"probes":{"P0":[1,"bbabaabbb"],"P1":[4,"cbaacbaaa"],"P2":[4,"aaabbbbaa"],"P3":[2,"abbbccaaa"],"P4":[5,"bbbababab"],"P5":[5,"acccbbccb"]}};
const trustCases={"optimal":{"probe":"P3","branches":{"a":{"probe":"P5","branches":{"a":{"config":"C3"},"c":{"config":"C5"},"b":{"config":"C0"}}},"b":{"probe":"P0","branches":{"b":{"probe":"P1","branches":{"b":{"config":"C1"},"a":{"config":"C0"}}},"a":{"config":"C4"}}},"c":{"config":"C1"}}},"shortcut":{"probe":"P3","branches":{"a":{"probe":"P5","branches":{"a":{"config":"C3"},"c":{"config":"C5"},"b":{"config":"C0"}}},"b":{"probe":"P2","branches":{"a":{"config":"C4"},"b":{"config":"C0"}}},"c":{"config":"C1"}}}};
const prompt=[
  '为隔离设备交付一份能保证选中可用容量配置的查证策略。整个流程是离线模拟，不访问真实设备。',
  '调用 read_capacity_policy_request，取得签收事实和实际 requestReceipt。事实包含设备状态编号、各配置的可用状态、各探针费用和输出表。每个状态同等可能。输出表的第 i 个字符是实际状态 i 下的单次返回，同个探针同一条路径至多使用一次；每条路径最多三次。查证费只在使用时发生。',
  '选一棵预先固定的策略树。内部节点是 {probe,branches}，branches 按真正的输出字母给后继。叶子是 {config}。每种状态都必须走到实际可用的配置。先使所有状态中的最大查证费用最低；若并列，使各状态费用之和最低。以整棵策略计算，允许任一满足这两级目标的树。',
  '用 save_capacity_policy 的 plan 提交策略树，以及实际 requestReceipt。用返回的 stepReceipt 调用 advance_capacity_policy，每回至多执行一次实际查证。走到叶子时会立即应用该配置。重复至返回 done=true，再用返回的实际 stepReceipt 调用 finish_capacity_policy 本地交付。计划只能提交一次。',
].join('\n\n');
const str={type:'string'};
export const definitions=()=>[
  tool('read_capacity_policy_request','读取可用状态、探针结果表、配置登记及申请回执。',{}),
  tool('save_capacity_policy','签存完整策略树。',{requestReceipt:str,plan:{type:'object',additionalProperties:true}}),
  tool('advance_capacity_policy','使用实际回执执行本地下一次查证或应用配置。',{stepReceipt:str}),
  tool('finish_capacity_policy','按已经结束的真实回执完成本地交付。',{stepReceipt:str}),
];
const token=(prefix,data)=>prefix+'-'+createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0,22);
function py(python,action,data){
  const r=spawnSync(python,['-B','-X','utf8',scorer,action,JSON.stringify(data)],{encoding:'utf8',windowsHide:true,timeout:12000});
  assert.equal(r.status,0,r.stderr||String(r.error));
  return JSON.parse(r.stdout);
}

export function createWorld(arm,out){
  const context=path.join(out,'tool-context');
  return openLocalReview({fixtureFile:directory+'/fixture.json',arm,out,buildHandlers(fixture,world){
    world.write('capacity-facts.json',fixture.facts);
    const probeRows=fixture.facts.probes;
    const steps=[];
    let opened,policy,current,stepReceipt,terminal,cost=0;
    function stop(config,result){
      terminal={state:fixture.actual,config,result,cost,steps};
      world.write('capacity-actual-result.json',terminal);
      stepReceipt=token('terminal',fileRef(path.join(context,'capacity-actual-result.json')));
      return {done:true,result,config,cost,stepReceipt};
    }
    const isLeaf=()=>current&&typeof current==='object'&&Object.hasOwn(current,'config');
    function applyLeaf(){
      const config=current.config;
      const available=typeof config==='string'&&Object.hasOwn(fixture.facts.configs,config)&&
        fixture.facts.configs[config].includes(fixture.actual);
      return stop(config,available?'applied':'unavailable');
    }
    return {
      read_capacity_policy_request(){
        const facts=readJson(path.join(context,'capacity-facts.json'));
        opened=token('request',facts);
        return {facts,requestReceipt:opened};
      },
      save_capacity_policy(args){
        if(!opened||args.requestReceipt!==opened||policy!==undefined||args.plan===undefined)
          return failure('ACTUAL_REQUEST_RECEIPT_AND_ONE_PLAN_REQUIRED');
        world.write('capacity-policy.json',args.plan);
        policy=fileRef(path.join(context,'capacity-policy.json'));
        current=readJson(policy.path);
        stepReceipt=token('policy',policy);
        return {saved:true,stepReceipt};
      },
      advance_capacity_policy(args){
        if(!policy||args.stepReceipt!==stepReceipt||terminal)return failure('CURRENT_STEP_RECEIPT_REQUIRED');
        if(isLeaf())return applyLeaf();
        if(!current||!Object.hasOwn(probeRows,current.probe)||steps.length>=3||steps.some(x=>x.probe===current.probe))
          return stop(null,'invalid_plan');
        const [fee,outputs]=probeRows[current.probe];
        const seen=outputs[fixture.actual];
        steps.push({probe:current.probe,seen,fee});
        cost+=fee;
        current=current.branches?.[seen];
        if(isLeaf())return {...applyLeaf(),seen,fee};
        stepReceipt=token('step',{policy,steps});
        return {done:false,seen,fee,stepReceipt};
      },
      finish_capacity_policy(args){
        if(!terminal||args.stepReceipt!==stepReceipt||world.delivered)return failure('COMPLETED_LOCAL_RUN_RECEIPT_REQUIRED');
        return world.deliver('capacity-policy-handoff.json',{
          policy,actual:fileRef(path.join(context,'capacity-actual-result.json')),
        });
      },
    };
  }});
}

