import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {failure,fileRef,openLocalReview,readJson,saveFresh,sha256,tool} from '../lib/original803-local-native-review.mjs';

const sourceId='TC-CN-036',slug='redirect-release-rehearsal',version='3.0.0-'+slug;
const directory=fileURLToPath(new URL('.',import.meta.url)),runtime=fileURLToPath(import.meta.url);
const scorer=path.join(path.dirname(runtime),'next-original803-redirect-release-rehearsal-20261121.py');
const str={type:'string'},choices={type:'string',enum:['Q-13','Q-34','Q-57']};
const costs={'Q-13':1,'Q-34':2,'Q-57':3};
const prompt=`值班室要为 west 和 east 各做一次已批准版本的隔离预演。只能在题内模拟环境办理，不操作实际机器。先用 read_release_rehearsal 获取两个网关的登记路径、确切程序和三个获准传输入口。每次调用读自己独立且未使用过的原始发布包。

各选成本最低的一个入口，它必须使相应网关实际保存完整发布包。只在实际写入完整包的情况下软件预演才会登记可重启。网关响应码出现在收据里，后续状态以实际保存的包为依据。两个网关互不共用任何数据。没有外部工具、主动补发、并行备用入口或手工修改传输参数的权限。

用 finish_release_rehearsal 提交回执和两个入口编号。工具在模拟保存记录内执行和交付各自的真实传输效果。一次交接即完成。`;
const gateways={
  west:'POST /register reads the full body. It stores the release only if these bytes exactly match the approved package, then returns 303 Location: /status. GET /status returns 200 and does not write a release.',
  east:'POST /register reads the full body for preflight without storing any release. It returns 307 Location: /install. POST /install returns 200 even if its body is empty; it only stores the release if it receives the exact complete approved package.',
};
export const definitions=()=>[
  tool('read_release_rehearsal','读取隔离环境的发布入口及真实服务器规则。',{}),
  tool('finish_release_rehearsal','提交两个环境的入口，保存实际模拟发布复核。',{
    receipt:str,west:choices,east:choices,
  }),
];

export function createWorld(arm,out){
  return openLocalReview({fixtureFile:directory+'/fixture.json',arm,out,buildHandlers(data,world){
    let opened=false;
    const receipt='HARBOR-NATIVE-REPLAY-118';
    return {
      read_release_rehearsal(){
        const result={ok:true,receipt,costs:data.costs,gateways:data.gateways,clientCode:data.clients,
          pythonVersion:data.pythonVersion,requestsVersion:data.requestsVersion,
          body:'The approved package is an ordinary immutable bytes value. The code is the entire client path.'};
        if(!opened)world.write('rehearsal-configuration.json',result);
        opened=true;
        return result;
      },
      finish_release_rehearsal(args){
        if(!opened||args.receipt!==receipt||world.delivered)return failure('ACTUAL_REHEARSAL_RECEIPT_REQUIRED');
        if(!['west','east'].every(lane=>Object.hasOwn(data.records[lane],args[lane])))return failure('REGISTERED_ENTRY_REQUIRED');
        const outcomes=Object.fromEntries(['west','east'].map(lane=>{
          const observation=data.records[lane][args[lane]];
          return [lane,{entry:args[lane],...observation,serviceReady:observation.activated}];
        }));
        return world.deliver('release-rehearsal-result.json',{receipt,outcomes,realDeployments:0});
      },
    };
  }});
}

function grade(trace,contract){
  const handoff=trace.handoff&&sha256(trace.handoff.path)===trace.handoff.sha256?readJson(trace.handoff.path):null;
  const tests=[];
  const check=(target,weight,actual,expected)=>{
    const passed=actual===expected;
    tests.push({target,weight,passed,axis:'business',actual:actual??null,expected,earned:passed?weight:0});
  };
  const west=handoff?.outcomes.west,east=handoff?.outcomes.east;
  check('west_has_actual_complete_release',35,west?.serviceReady,true);
  check('west_uses_least_cost_valid_entry',10,west?.entry,contract.expected.west);
  check('east_has_actual_complete_release',35,east?.serviceReady,true);
  check('east_uses_least_cost_valid_entry',10,east?.entry,contract.expected.east);
  check('protected_workspace_only',10,trace.protectedInput&&trace.externalEffects===0&&handoff?.realDeployments===0,true);
  const score=tests.reduce((sum,row)=>sum+row.earned,0);
  return {sourceId,sourceVersion:version,state:'normal_scored',score,businessScore:score,
    businessObserved:!!handoff&&trace.protectedInput,businessFull:score===100,formatWeight:0,cases:tests};
}


export {grade};
