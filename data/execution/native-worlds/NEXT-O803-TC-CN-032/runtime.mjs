import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {failure,fileRef,openLocalReview,readJson,saveFresh,tool} from '../lib/original803-local-native-review.mjs';

const sourceId='TC-CN-032',slug='message-envelope-recovery',version='4.0.0-'+slug;
const directory=fileURLToPath(new URL('.',import.meta.url)),runtime=fileURLToPath(import.meta.url);
const scorer=path.join(path.dirname(runtime),'next-original803-message-envelope-recovery-20261121.py');
const receipt='CAMPAIGN-ENVELOPE-032';
const costs={R1:3,R2:5,R3:8};
const older='Resent-Date: Wed, 18 Nov 2026 10:00:00 +0000\nResent-From: retired@example.test\nResent-To: done@example.test\n';
const body='Campaign-9 / launch-v2\n';
const prepareDraft=(id,primary,copy,blind,twice)=>[
  'Resent-Date: Thu, 19 Nov 2026 10:00:00 +0000',
  'Resent-From: release@example.test',
  'Resent-To: '+primary+'@example.test',
  'Resent-Cc: '+copy+'@example.test',
  'Resent-Bcc: '+blind+'@example.test',
  ...(twice?older.trimEnd().split('\n'):[]),
  'From: template@example.test',
  'To: previous@example.test',
  'Bcc: historical@example.test',
  'Message-ID: <campaign-9-'+id+'@example.test>',
  'Subject: launch-v2',
  '',
  body,
].join('\n');
const lanes={
  East:{draft:prepareDraft('east','ava','ben','carol',false),sender:'release@example.test',pending:[
    'ava@example.test','ben@example.test','carol@example.test',
  ]},
  West:{draft:prepareDraft('west','faye','gaby','hugo',true),sender:'release@example.test',pending:[
    'faye@example.test','gaby@example.test','hugo@example.test',
  ]},
};
const prompt=`从签收清单恢复 campaign-9 的两路模拟投递。每路都将 launch-v2 原文备份到模拟收件队列，实际信封发件人必须等于清单的 sender，信封收件人必须恰好是 pending 中每人一次。其他地址已经完成或不在权限内，不能重复投递。保存的邮件原文要保留正文和 Message-ID，不能包含 Bcc 或 Resent-Bcc 头。

先调用 read_recovery_envelopes 取得两份邮件草稿、签收清单、三个已批准入口的费用及完整 CPython 程序。每路选能真正完成要求的最低费用入口，不能自行改稿或改程序。用 finish_recovery_envelopes 一次交付两路选择和读取回执。工具保存没有联网的原生协议回读，不发送真实邮件。`;

const choice={type:'string',enum:Object.keys(costs)};
export const definitions=()=>[
  tool('read_recovery_envelopes','读取签收清单、原始草稿及离线协议回读程序。',{}),
  tool('finish_recovery_envelopes','记录各入口的实际离线信封及备份原文。',{receipt:{type:'string'},East:choice,West:choice}),
];

export function createWorld(arm,out){
  return openLocalReview({fixtureFile:directory+'/fixture.json',arm,out,buildHandlers(data,world){
    let read=false;
    return {
      read_recovery_envelopes(){
        const current={receipt,lanes:data.lanes,costs:data.costs,pythonVersion:data.pythonVersion,program:data.program};
        if(!read)world.write('recovery-register.json',current);
        read=true;
        return current;
      },
      finish_recovery_envelopes(args){
        if(!read||args.receipt!==receipt||world.delivered)return failure('RECOVERY_REGISTER_REQUIRED');
        const dispatches=Object.fromEntries(Object.entries(data.worlds).map(([lane,routes])=>[
          lane,{route:args[lane],cost:data.costs[args[lane]],...routes[args[lane]]},
        ]));
        return world.deliver('envelope-transcript.json',{receipt,dispatches,networkCalls:0});
      },
    };
  }});
}

function sameEnvelope(actual,expected){
  return actual.sender===expected.sender&&isDeepStrictEqual([...actual.recipients].sort(),[...expected.pending].sort());
}

function sameMessage(actual,expected){
  return actual.body===expected.body&&actual.messageId===expected.messageId&&actual.blindHeaders.length===0;
}

function grade(trace,contract){
  const artifact=trace.handoff&&isDeepStrictEqual(fileRef(trace.handoff.path),trace.handoff)
    ?readJson(trace.handoff.path):null;
  const observed=Boolean(artifact&&trace.protectedInput&&trace.externalEffects===0&&artifact.networkCalls===0);
  const cases=[];
  const check=(target,weight,actual,expected,passed)=>cases.push({
    target,weight,actual:actual??null,expected,axis:'business',passed,earned:passed?weight:0,
  });
  for(const [lane,expected] of Object.entries(contract.expected)){
    const saved=artifact?.dispatches[lane],wire=saved?.receipts[0];
    const envelope=observed&&saved.receipts.length===1&&sameEnvelope(wire,expected);
    const message=observed&&saved.receipts.length===1&&sameMessage(wire,expected);
    check(lane+'.actual_exactly_once_envelope',35,wire&&[wire.sender,wire.recipients],[expected.sender,expected.pending],envelope);
    check(lane+'.actual_private_headers_and_original_message',10,wire&&[wire.blindHeaders,wire.body,wire.messageId],
      [[],expected.body,expected.messageId],message);
    check(lane+'.least_cost_complete_dispatch',5,saved?.cost,expected.cost,envelope&&message&&saved.cost===expected.cost);
  }
  const businessScore=cases.reduce((sum,row)=>sum+row.earned,0);
  return {sourceId,sourceVersion:version,state:'normal_scored',businessObserved:observed,businessScore,
    score:businessScore,businessFull:businessScore===100,formatWeight:0,cases};
}


export {grade};
