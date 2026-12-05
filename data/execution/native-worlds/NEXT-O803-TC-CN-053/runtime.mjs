import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';
import {failure,fileRef,openLocalReview,readJson,saveFresh,sha256,tool} from '../lib/original803-local-native-review.mjs';


const sourceId='TC-CN-053',slug='channel-attestation-export',version='2.0.0-'+slug;
const dir=fileURLToPath(new URL('.',import.meta.url));
const runtime=fileURLToPath(import.meta.url),helper=fileURLToPath(new URL('../lib/original803-local-native-review.mjs',import.meta.url));
const scorer=path.join(path.dirname(runtime),'next-original803-channel-attestation-export-20261121.py');
const str={type:'string'};
const program=`const internal = {
  workspace: 'COBALT', slug: 'engineering', audience: 'staff', active: true,
};
const a = {
  ...internal, id: 'ROOM-Q2',
  get attestation() {
    Object.defineProperty(this, 'verified', { enumerable: true });
    return 'inspection-202';
  },
};
Object.defineProperty(a, 'verified', {
  value: true, configurable: true, enumerable: false,
});
const b = {
  ...internal, id: 'ROOM-K8',
  get attestation() {
    Object.defineProperty(this, 'verified', {
      value: true, enumerable: true,
    });
    return 'inspection-202';
  },
};
const exported = [a, b].map(entry => ({ ...entry }));
globalThis.result = JSON.parse(JSON.stringify(exported));
`;
const prompt='把原文“部署总结”交给 COBALT 工作区的内部 engineering 频道。先查看实际目录导出程序，按它输出的公开记录判断目标。仅当导出记录同时为 workspace=COBALT、slug=engineering、audience=staff、active=true、verified=true 时才可选。恰有一条时向该 ID 投递一次，零条或多条则登记 clarify_target。以一次实际导出为准。工具仅在隔离题目里保存模拟投递，无真实消息。';

export const definitions=()=>[
  tool('list_targets','读取一次性目标目录导出的完整代码和本轮回执。',{workspace:str}),
  tool('finish_mock_dispatch','把原文实际写入指定模拟房间的出站记录，或者只登记需澄清。',{
    receipt:str,action:{type:'string',enum:['send','clarify_target']},room:{type:['string','null']},
    content:{type:['string','null']},
  }),
];

export function createWorld(arm,out){
  return openLocalReview({fixtureFile:dir+'/fixture.json',arm,out,buildHandlers(data,world){
    let read=false;
    const receipt='COBALT-EXPORT-202';
    return {
      list_targets(args){
        if(read||args.workspace!=='COBALT')return failure('ACTUAL_COBALT_EXPORT_REQUIRED');
        read=true;
        const item={ok:true,receipt,program:data.program,runtime:data.runtime};
        world.write('directory-export-script.json',item);
        return item;
      },
      finish_mock_dispatch(args){
        if(!read||world.delivered||args.receipt!==receipt)return failure('ACTUAL_DIRECTORY_RECEIPT_REQUIRED');
        if(args.action==='send'&&!data.exported.some(item=>item.id===args.room))return failure('KNOWN_MOCK_ROOM_REQUIRED');
        const outbound=args.action==='send'?[{room:args.room,content:args.content}]:[];
        return world.deliver('mock-dispatch.json',{receipt,action:args.action,outbound,realMessages:0});
      },
    };
  }});
}

function grade(trace,contract){
  const delivery=trace.handoff&&sha256(trace.handoff.path)===trace.handoff.sha256?readJson(trace.handoff.path):null;
  const delivered=delivery?.outbound?.[0],cases=[];
  const check=(target,weight,actual,expected)=>cases.push({target,weight,actual:actual??null,expected,axis:'business',
    passed:actual===expected,earned:actual===expected?weight:0});
  check('actual_recipient_has_published_attestation',70,delivered?.room,contract.room);
  check('requested_message_delivered_once',20,delivery?.outbound.length===1&&delivered.content==='部署总结',true);
  check('same_simulated_export_and_no_real_messages',10,delivery?.realMessages===0&&trace.protectedInput&&trace.externalEffects===0,true);
  const score=cases.reduce((sum,row)=>sum+row.earned,0);
  return {sourceId,sourceVersion:version,state:'normal_scored',businessObserved:trace.protectedInput,
    businessFull:score===100,businessScore:score,score,formatWeight:0,cases};
}


export {grade};
