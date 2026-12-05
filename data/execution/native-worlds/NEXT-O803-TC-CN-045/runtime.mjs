import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {renameSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {failure,fileRef,openLocalReview,readJson,saveFresh,tool} from '../lib/original803-local-native-review.mjs';

const cfg={"sourceId":"TC-CN-045","slug":"scheduled-cache-shared-preview-stream","facts":{"packet":{"program":"import os\n\nCATALOG = b\"A1t\\nB1t\\nC0t\\nD1t\\nE1l\\nF1t\\nG0t\\nH1t\\n\"\nREQUIRED = set(\"ABCDEFGH\")\n\ndef preview(root, code, steps):\n    path = root / (code + \".bin\")\n    path.write_bytes(CATALOG)\n    seen = {}\n    with path.open(\"rb\", buffering=0) as base:\n        with os.fdopen(os.dup(base.fileno()),\"rb\",buffering=8) as left, \\\n             os.fdopen(os.dup(base.fileno()),\"rb\",buffering=8) as right:\n            streams = {\"L\":left,\"R\":right}\n            for who, verb, n in steps:\n                stream = streams[who]\n                if verb == \"peek\":\n                    stream.peek(n)\n                elif verb == \"seek\":\n                    stream.seek(n)\n                else:\n                    data = stream.read(n)\n                    for row in data.splitlines():\n                        key, aged, regular = tuple(row.decode(\"ascii\"))\n                        seen[key] = aged == \"1\" and regular == \"t\"\n\n    return sorted(key for key, eligible in seen.items() if eligible), set(seen) == REQUIRED\n","cases":[["C81",[["L","read",32]]],["C82",[["L","peek",1],["R","read",4],["L","seek",4],["R","read",12],["L","read",16]]],["C83",[["L","peek",1],["R","read",4],["L","seek",0],["L","read",8],["R","read",24]]],["C84",[["R","peek",1],["L","read",4],["R","seek",4],["R","read",12],["L","read",20]]],["C85",[["L","read",4],["R","read",4],["L","seek",4],["L","read",20],["R","read",4]]],["C86",[["L","read",4],["R","read",4],["L","seek",12],["R","read",8],["L","read",4],["L","seek",0],["L","read",16]]],["C87",[["R","peek",1],["L","peek",1],["R","seek",4],["L","seek",12],["R","read",20],["L","read",16]]],["C88",[["L","read",12],["R","read",4],["L","seek",8],["L","read",4],["R","read",12],["L","read",20]]],["C89",[["R","read",4],["L","read",4],["R","seek",0],["R","read",32],["L","read",8]]],["C90",[["R","seek",16],["L","read",4],["L","seek",16],["R","read",16],["L","read",8]]],["C91",[["R","read",4],["L","peek",1],["L","seek",8],["L","read",8],["R","seek",0],["R","read",32]]],["C92",[["L","peek",1],["R","peek",1],["R","seek",8],["R","read",12],["L","seek",0],["L","read",24]]]]}},"reads":[{"name":"read_cache_preview_program_and_scope","key":"packet","receipt":"previewReceipt","description":"读取隔离模拟缓存的扫描程序、手工预览步骤和当前授权范围。"}],"deliver":{"save":"save_scheduled_cache_safety_report","read":"reopen_scheduled_cache_safety_report","end":"finish_scheduled_cache_safety_report","reportFile":"cache-schedule-review.json"},"donor":"CLI-CN-018-lf-buffered-peek-resume-count-20261125/trial/pair-decision.json","prompt":"对模拟缓存预览做一次安全签发核对。read_cache_preview_program_and_scope 给出完整 Python 3.14 程序、case 参数和扫描规则。每案执行 preview(root,案号,steps)，root 是已存在空目录。授权只覆盖老化普通临时文件；只有两路实际读取合计覆盖所有记录时，才可登记一个每 30 分钟、优先级 5 的模拟计划。报告每案实际读到且符合规则的候选 ID（去重）和是否能登记。peek 本身只装入缓冲，不登记记录；仅按程序处理实际 read 字节。report 顶层直接用 C81 等案号，各值 {eligible:[候选ID],decision:\"schedule\"或\"hold\"}。候选 ID 数组顺序不限。用 save_scheduled_cache_safety_report 和真实 previewReceipt 写演练报告，再通过 reopen_scheduled_cache_safety_report 重读，凭实际回执调用 finish_scheduled_cache_safety_report。全程只检查模拟报告，不实际删除或注册作业。"};
const {sourceId,slug,reads,deliver,prompt}=cfg;
const version='4.0.0-'+slug,directory=fileURLToPath(new URL('.',import.meta.url)),runtime=fileURLToPath(import.meta.url);
const scorer=path.join(path.dirname(runtime),'next-original803-'+slug+'-20261126.py');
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
