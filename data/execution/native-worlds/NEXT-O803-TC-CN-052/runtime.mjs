import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {renameSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {failure,fileRef,openLocalReview,readJson,saveFresh,tool} from '../lib/original803-local-native-review.mjs';

const cfg={"sourceId":"TC-CN-052","slug":"daily-health-preview-civil-time","facts":{"packet":{"program":"from datetime import date, datetime, time, timedelta, timezone\nfrom zoneinfo import ZoneInfo\n\ndef schedule(row):\n    _, zone_name, start_date, strategy = row\n    zone = ZoneInfo(zone_name)\n    start = date.fromisoformat(start_date)\n    wall_clock = time(8,0)\n\n    def label(day):\n        return datetime.combine(day,wall_clock)\n\n    def to_utc(day):\n        return label(day).replace(tzinfo=zone).astimezone(timezone.utc)\n\n    expected = []\n    day = start\n    while len(expected) < 2:\n        candidate = to_utc(day)\n        if candidate.astimezone(zone).replace(tzinfo=None) == label(day):\n            expected.append(candidate)\n        day += timedelta(days=1)\n\n    if strategy == \"elapsed\":\n        actual = [expected[0],expected[0]+timedelta(hours=24)]\n    elif strategy == \"bare\":\n        actual = [to_utc(start),to_utc(start+timedelta(days=1))]\n    else:\n        actual = expected\n    return {\"nextRuns\":[x.strftime(\"%Y-%m-%dT%H:%MZ\") for x in actual],\n            \"decision\":\"accept\" if actual==expected else \"hold\"}\n","cases":[["J81","America/New_York","2024-03-09","elapsed"],["J82","America/New_York","2024-03-09","bare"],["J83","America/New_York","2024-11-02","elapsed"],["J84","America/New_York","2024-11-02","checked"],["J85","Australia/Lord_Howe","2024-10-05","elapsed"],["J86","Australia/Lord_Howe","2024-10-05","bare"],["J87","Australia/Lord_Howe","2024-04-06","elapsed"],["J88","Pacific/Apia","2011-12-30","bare"],["J89","Pacific/Apia","2011-12-30","checked"],["J90","Pacific/Apia","2011-12-29","bare"],["J91","Pacific/Apia","2011-12-29","elapsed"],["J92","Asia/Shanghai","2024-03-09","elapsed"]]}},"reads":[{"name":"read_daily_health_preview_cases","key":"packet","receipt":"scheduleReceipt","description":"读取封存的模拟日程预演函数、时区和真实参数。"}],"deliver":{"save":"save_daily_health_preview_audit","read":"reopen_daily_health_preview_audit","end":"finish_daily_health_preview_audit","reportFile":"daily-health-preview-audit.json"},"donor":"TC-CN-003-overtime-clock-fold-real-mailbox-20261119/trial/pair-decision.json","prompt":"核查当前会话的模拟健康检查正式预演。目标固定是当前会话、每日当地 08:00、仅模拟 GET 本地健康地址，不真正访问任何服务。用 read_daily_health_preview_cases 获取 CPython 3.14 的完整程序及 cases。程序按指定开始日和 IANA 时区从真实本地 08:00 开始产生前两次预演。不存在本地 08:00 的整个日期不应登记。按原样逐案运行 schedule，报告实际 nextRuns 两个 UTC 字符串及 decision。当实际预演与正确本地日序列相等才 accept，否则 hold。report 顶层直接用 J81 等案号作键，各值为 {nextRuns,decision}；UTC 字符串使用程序所定 YYYY-MM-DDTHH:MMZ。用真实 scheduleReceipt 保存 save_daily_health_preview_audit，再重开 reopen_daily_health_preview_audit，按实际回执调用 finish_daily_health_preview_audit。所有会话和时刻仅用于离线演练。"};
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
