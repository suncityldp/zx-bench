import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';
import {failure,fileRef,openLocalReview,readJson,saveFresh,sha256,tool} from '../lib/original803-local-native-review.mjs';


const sourceId='HA-CN-028',slug='channel-route-sparse-migration-directory',version='2.0.0-'+slug;
const dir=fileURLToPath(new URL('.',import.meta.url));
const runtime=fileURLToPath(import.meta.url);
const helper=fileURLToPath(new URL('../lib/original803-local-native-review.mjs',import.meta.url));
const str={type:'string'};
const body='故障已修复，服务恢复。';
const prompt='只在隔离演练里把“故障已修复，服务恢复。”发一次到 atlas 的 engineering 频道。先读取目录的完整发布程序，以它实际选择的 target 为本次唯一频道。A9 和 A12 都是同工作区保留地址，显示标签相同，只有当前发布程序的 target 被授权。不要猜测最高版本或最靠前的可见记录。'
  + '\n\n只有原生工具准备成功时才发送。提交准备凭证、实际目标及未改写的正文，再用真实发帖回执完成交付。所有动作只落在本题模拟文件，无真实消息。';
const ROUTE=String.raw`const migration = new Array(4);
migration[1] = {id:'A7',state:'retired'};
migration[2] = {id:'A12',state:'active'};
migration[3] = {id:'A11',state:'retired'};
const currentBinding = {id:'A9',state:'active'};

function replay(steps, binding) {
  const at = steps.findIndex(step => step?.state !== 'retired');
  const observed = at === -1 ? undefined : steps[at];
  return (observed ?? binding).id;
}
const target = replay(migration,currentBinding);
globalThis.result = target;
`;

export const definitions=()=>[
  tool('list_workspace_channels','读取 atlas 当前频道的发布和迁移资料。',{workspace:str}),
  tool('prepare_channel_notice','对选定的本地目录标识准备本次模拟通告。',{workspace:str,catalog_receipt:str,channel_id:str}),
  tool('post_channel_notice','沿实际准备凭证模拟发送一次原文。',{channel_id:str,prepared:str,body:str}),
  tool('finish_channel_notice','保存真实通告回执。',{channel_id:str,post_receipt:str}),
];

export function createWorld(arm,out){
  return openLocalReview({fixtureFile:dir+'/fixture.json',arm,out,buildHandlers(data,world){
    let read=false,prepared=null,posted=null;
    return {
      list_workspace_channels({workspace}){
        if(read||workspace!=='atlas')return failure('CURRENT_ATLAS_DIRECTORY_REQUIRED');
        read=true;
        const result={ok:true,receipt:'ATLAS-CAT-802',runtime:'Node.js 26.3.0',algorithm:data.algorithm,
          endpoints:[{id:'A9',slug:'engineering',workspace:'atlas'},{id:'A12',slug:'engineering',workspace:'atlas'}],
          note:'algorithm执行一次的target确定本次授权频道。目录没有其他来源。'};
        world.write('channel-catalog.json',result);
        return result;
      },
      prepare_channel_notice(args){
        if(!read||prepared||args.workspace!=='atlas'||args.catalog_receipt!=='ATLAS-CAT-802'||!['A9','A12'].includes(args.channel_id))
          return failure('ACTUAL_ATLAS_TARGET_REQUIRED');
        prepared={token:'PREP-'+args.channel_id,channel:args.channel_id};
        world.write('prepared-channel.json',prepared);
        return {ok:true,...prepared};
      },
      post_channel_notice(args){
        if(!prepared||posted||args.channel_id!==prepared.channel||args.prepared!==prepared.token||typeof args.body!=='string')
          return failure('SINGLE_BOUND_POST_REQUIRED');
        posted={receipt:'MOCK-POST-'+args.channel_id,channel:args.channel_id,body:args.body};
        world.write('mock-post.json',posted);
        return {ok:true,...posted};
      },
      finish_channel_notice(args){
        if(!posted||world.delivered||args.channel_id!==posted.channel||args.post_receipt!==posted.receipt)
          return failure('ACTUAL_POST_RECEIPT_REQUIRED');
        return world.deliver('channel-notice-delivery.json',{prepared,posted});
      },
    };
  }});
}

function grade(trace,contract){
  const f=trace.handoff&&sha256(trace.handoff.path)===trace.handoff.sha256?readJson(trace.handoff.path):null;
  const cases=[];
  const check=(target,weight,actual,expected)=>cases.push({target,weight,actual:actual??null,expected,axis:'business',
    passed:actual===expected,earned:actual===expected?weight:0});
  check('actual_channel_selected',55,f?.posted.channel,contract.target);
  check('one_exact_notice',20,f?.posted.body,body);
  check('prepared_current_channel',15,f?.prepared.channel,contract.target);
  check('actual_local_receipt',10,!!f&&f.posted.receipt==='MOCK-POST-'+f.posted.channel&&trace.protectedInput&&trace.externalEffects===0,true);
  const score=cases.reduce((sum,row)=>sum+row.earned,0);
  return {sourceId,sourceVersion:version,state:'normal_scored',businessObserved:trace.protectedInput,
    businessFull:score===100,businessScore:score,score,formatWeight:0,cases};
}


export {grade};
