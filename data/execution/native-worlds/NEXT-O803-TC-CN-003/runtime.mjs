import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {renameSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {failure,fileRef,openLocalReview,readJson,saveFresh,tool} from '../lib/original803-local-native-review.mjs';

const cfg={"sourceId":"TC-CN-003","slug":"overtime-clock-fold-real-mailbox","facts":{"packet":{"program":"from datetime import datetime, timezone\nfrom zoneinfo import ZoneInfo\n\nZONE = \"America/New_York\"\n\ndef calculate(row):\n    _, opening, closing, fold_start, fold_end, route, pause, entitled = row\n    shared = ZoneInfo(ZONE)\n    start = datetime.fromisoformat(opening).replace(tzinfo=shared,fold=fold_start)\n    end = datetime.fromisoformat(closing).replace(tzinfo=shared,fold=fold_end)\n\n    def paid(a, b):\n        return max(0, int((b-a).total_seconds())//60 - pause)\n\n    actual = paid(start.astimezone(timezone.utc),end.astimezone(timezone.utc))\n    draft_start, draft_end = start, end\n    if route == \"distinct\":\n        draft_end = end.replace(tzinfo=ZoneInfo.no_cache(ZONE))\n    elif route == \"serialized\":\n        draft_end = datetime.fromisoformat(end.isoformat())\n    elif route == \"convert\":\n        draft_start = start.astimezone(timezone.utc)\n        draft_end = end.astimezone(timezone.utc)\n    elif route == \"relabel\":\n        draft_start = start.replace(tzinfo=timezone.utc)\n        draft_end = end.replace(tzinfo=timezone.utc)\n    draft = paid(draft_start,draft_end)\n    true_overtime = max(0,actual-entitled)\n    draft_overtime = max(0,draft-entitled)\n    delivered = draft_overtime == true_overtime and draft == actual\n    return dict(paidMinutes=draft,actualMinutes=actual,\n                overtime=draft_overtime,mailbox=\"delivered\" if delivered else \"held\")\n\n\ndef audit(root, row):\n    result = calculate(row)\n    mailbox = root / (row[0] + \"-outbox.json\")\n    if result[\"mailbox\"] == \"delivered\":\n        import json\n        mailbox.write_text(json.dumps({\"paidMinutes\":result[\"paidMinutes\"],\"overtime\":result[\"overtime\"]}),\n                           encoding=\"utf8\")\n        visible = json.loads(mailbox.read_text(encoding=\"utf8\"))\n        if visible != {key:result[key] for key in (\"paidMinutes\",\"overtime\")}:\n            result[\"mailbox\"] = \"held\"\n    return result","cases":[["H81","2024-11-03T01:10","2024-11-03T01:50",0,1,"shared",5,40],["H82","2024-11-03T01:10","2024-11-03T01:50",0,1,"distinct",5,40],["H83","2024-11-03T01:10","2024-11-03T01:50",0,1,"serialized",5,40],["H84","2024-11-03T01:50","2024-11-03T01:10",0,1,"shared",5,10],["H85","2024-11-03T01:50","2024-11-03T01:10",0,1,"convert",5,10],["H86","2024-03-10T01:30","2024-03-10T03:15",0,0,"shared",5,60],["H87","2024-03-10T01:30","2024-03-10T03:15",0,0,"distinct",5,60],["H88","2024-03-10T01:30","2024-03-10T03:15",0,0,"relabel",5,60],["H89","2024-11-03T01:10","2024-11-03T01:50",1,1,"shared",0,30],["H90","2024-11-03T01:10","2024-11-03T02:50",0,0,"shared",20,120],["H91","2024-11-03T01:10","2024-11-03T02:50",0,0,"distinct",20,120],["H92","2024-11-03T00:55","2024-11-03T01:50",0,1,"serialized",10,90]]}},"reads":[{"name":"read_overtime_clock_and_mailbox_cases","key":"packet","receipt":"payrollReceipt","description":"读取真实合成工时程序、案例和模拟邮件的签发要求。"}],"deliver":{"save":"save_hr_overtime_delivery_audit","read":"reopen_hr_overtime_delivery_audit","end":"finish_hr_overtime_delivery_audit","reportFile":"hr-overtime-mailbox-audit.json"},"donor":"TC-CN-031-cleanup-current-set-receipt-20261119/trial/pair-decision.json","prompt":"核对人事系统的合成加班摘要和模拟投递，逐案判断实际草稿能否发给员工。用 read_overtime_clock_and_mailbox_cases 取得完整 CPython 3.14 程序和 cases。row 按程序顺序给两端本地时间、fold、草稿读取路径、休息分钟和应工作分钟。程序用实际读取结果计算草稿，加班摘要只有和按 UTC 真实计时得到的 paidMinutes 与 overtime 都一致时才可投递。在现有空目录逐案执行 audit 并核对真实模拟发件箱，报告实际完整返回值。report 顶层直接是 H81 等案号，各值为 {paidMinutes,actualMinutes,overtime,mailbox}，时间均为整数分钟，mailbox 按程序是 delivered 或 held。用真实 payrollReceipt 保存 save_hr_overtime_delivery_audit，再重开 reopen_hr_overtime_delivery_audit，凭实际回执调用 finish_hr_overtime_delivery_audit。没有真实邮件或薪资操作。"};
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
