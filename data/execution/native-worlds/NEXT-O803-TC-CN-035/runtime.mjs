import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {renameSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {failure,fileRef,openLocalReview,readJson,saveFresh,tool} from '../lib/original803-local-native-review.mjs';

const cfg={"sourceId":"TC-CN-035","slug":"shift-clock-coherent-simultaneous-dispatch","facts":{"scope":{"epoch":"2026-11-02T00:00:00Z","localOffsetMinutes":480,"requiredLocalWeekday":"Friday","opens":"09:00","closes":"17:00"},"snapshot":{"batches":{"C1":{"span":[0,5],"branches":{"a":[5818,5820]}},"C2":{"span":[0,10],"branches":{"a":[5814,6296]}},"C3":{"span":[0,20],"branches":{"a":[5814,5815],"b":[6288,6301],"c":[6297,5818]}},"C4":{"span":[0,4],"branches":{"a":[5821,5825],"b":[6200,6295]}},"C5":{"span":[-15,10200],"branches":{"a":[5800,5850,5890],"b":[5850,5905,5870]}},"C6":{"span":[0,9],"branches":{"a":[5818,null],"b":[null,5824]}},"C7":{"span":[0,6],"branches":{"a":[5821,6299],"b":[6298,5821]}},"C8":{"span":[-8,4],"branches":{"a":[6308,6297],"b":[5819,5815],"c":[5827,5818]}}}}},"reads":[{"name":"read_shift_dispatch_scope","key":"scope","receipt":"scopeReceipt","description":"读取此次本地受理时窗与共同时间基准。"},{"name":"read_shift_clock_bundles","key":"snapshot","receipt":"clockReceipt","description":"读取所有模拟交接站的实际完整或残缺共同钟包。"}],"deliver":{"save":"save_shift_dispatch_report","read":"reopen_shift_dispatch_report","end":"finish_shift_dispatch_report","reportFile":"handoff-clock-dispatch.json"},"donor":"HP-041-lighting-joined-matched-shift-claims-20261125/trial/pair-decision.json","prompt":"为八个本地模拟交接批次判断现在能否同时受理。先通过 read_shift_dispatch_scope 和 read_shift_clock_bundles 取得实际回执与钟包。本地时间是 UTC+08。每站只在本地周五09:00（含）至17:00（不含）受理。epoch 是周一 UTC 00:00。每批 span 给实际共同 age 的整数分钟闭区间；branches 每个键是一套可能钟包，数组中的各站基准为相对 epoch 的 UTC 分钟。null 表示该包缺站，不能作为完整可能。一次可能状态必须选同一套完整钟包，并把同一个 age 加到包内所有站。两个不同钟包即使算得同样的实际时刻，也按不同原始证据状态计数。每批计算所有完整 (钟包,age) 对中能使所有站同时受理的数量 simultaneous。无完整钟包时 status=needs_clarification 且 simultaneous=null；全可用为 ready，部分为 hold，无一可用为 reject。report 是 {批次:{status,simultaneous}}。用 save_shift_dispatch_report 和实际 clockReceipt 本地保存，调用 reopen_shift_dispatch_report 后用实际 readbackReceipt 调用 finish_shift_dispatch_report。不要访问真实时间。"};
const {sourceId,slug,reads,deliver,prompt}=cfg;
const version='4.0.0-'+slug,directory=fileURLToPath(new URL('.',import.meta.url)),runtime=fileURLToPath(import.meta.url);
const scorer=path.join(path.dirname(runtime),'next-original803-'+slug+'-20261125.py');
const str={type:'string'};
export const definitions=()=>[
  ...reads.map((r,i)=>tool(r.name,r.description,i===0?{}:{[reads[i-1].receipt]:str})),
  tool(deliver.save,'仅在本地演练中保存实际方案。',{[reads.at(-1).receipt]:str,report:{type:'object',additionalProperties:true}}),
  tool(deliver.read,'重新读取实存报告。',{saveReceipt:str}),
  tool(deliver.end,'按重开回执确认本地交付。',{readbackReceipt:str}),
];
const stamp=(tag,data)=>tag+'-'+createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0,24);
export function createWorld(arm,out){
  const context=path.join(out,'tool-context');
  return openLocalReview({fixtureFile:directory+'/fixture.json',arm,out,buildHandlers(fixture,world){
    const receipts=[];
    for(const [i,r] of reads.entries())world.write('incoming-'+i+'.json',fixture[r.key]);
    let report,saved,reopened;
    const handlers=Object.fromEntries(reads.map((r,i)=>[r.name,args=>{
      if(i>0&&(!receipts[i-1]||args[reads[i-1].receipt]!==receipts[i-1]))return failure('PREVIOUS_ACTUAL_RECEIPT_REQUIRED');
      const content=readJson(path.join(context,'incoming-'+i+'.json'));
      receipts[i]=stamp(r.receipt,content);
      return {...content,[r.receipt]:receipts[i]};
    }]));
    handlers[deliver.save]=args=>{
      if(!receipts.at(-1)||args[reads.at(-1).receipt]!==receipts.at(-1)||report||!args.report)
        return failure('ACTUAL_INTAKE_RECEIPT_AND_ONE_REPORT_REQUIRED');
      world.write(deliver.reportFile,args.report);
      report=fileRef(path.join(context,deliver.reportFile));
      saved=stamp('saved',report);
      return {saved:true,saveReceipt:saved};
    };
    handlers[deliver.read]=args=>{
      if(!saved||args.saveReceipt!==saved)return failure('ACTUAL_SAVE_RECEIPT_REQUIRED');
      const content=readJson(report.path);
      reopened=stamp('readback',{report,content});
      return {report:content,readbackReceipt:reopened};
    };
    handlers[deliver.end]=args=>{
      if(!reopened||args.readbackReceipt!==reopened||world.delivered)return failure('ACTUAL_READBACK_RECEIPT_REQUIRED');
      return world.deliver('handoff.json',{report});
    };
    return handlers;
  }});
}
