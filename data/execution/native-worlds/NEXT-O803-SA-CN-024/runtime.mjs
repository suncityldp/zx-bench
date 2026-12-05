import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {renameSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {failure,fileRef,openLocalReview,readJson,saveFresh,tool} from '../lib/original803-local-native-review.mjs';

const cfg={"sourceId":"SA-CN-024","slug":"transfer-provisional-notice-durable-commit","facts":{"packet":{"program":"import sqlite3\n\ndef review(root, row):\n    code, transaction, drain, method, recovery, recipient = row\n    path = root / (code + \".sqlite\")\n    initial = sqlite3.connect(path, autocommit=True)\n    initial.executescript(\"\"\"\n      CREATE TABLE ledger(tenant TEXT, transfer TEXT, recipient TEXT,\n                          leg INTEGER, posted INTEGER,\n                          PRIMARY KEY(tenant,transfer,leg));\n      INSERT INTO ledger VALUES\n       ('main','R71','lan',1,0),('main','R71','lan',2,0),\n       ('other','R71','mei',1,1),('other','R71','mei',2,1);\n    \"\"\")\n    initial.close()\n    modes = {\"explicit_autocommit\":True, \"managed\":False,\n             \"legacy\":sqlite3.LEGACY_TRANSACTION_CONTROL}\n    db = sqlite3.connect(path, autocommit=modes[transaction])\n    if transaction != \"managed\":\n        db.execute(\"BEGIN\")\n    cursor = db.execute(\"\"\"\n      UPDATE ledger SET posted=1\n      WHERE tenant='main' AND transfer='R71' AND recipient=?\n      RETURNING leg\n    \"\"\", (recipient,))\n    notice = cursor.fetchone() is not None\n    if drain == \"all\":\n        cursor.fetchall()\n    elif drain == \"close\":\n        cursor.close()\n    try:\n        if method == \"connection\":\n            db.commit()\n        else:\n            db.execute(\"COMMIT\")\n    except sqlite3.OperationalError:\n        if recovery:\n            cursor.close()\n            db.execute(\"COMMIT\")\n        else:\n            cursor.close()\n            db.execute(\"ROLLBACK\")\n    db.close()\n    with sqlite3.connect(path, autocommit=True) as fresh:\n        hits, confirmed = fresh.execute(\"\"\"\n          SELECT COUNT(*), SUM(posted) FROM ledger\n          WHERE tenant='main' AND transfer='R71' AND recipient='lan'\n        \"\"\").fetchone()\n    fresh.close()\n    return dict(notice=notice, status=\"confirmed\" if hits==2 and confirmed==2 else \"unconfirmed\")\n","cases":[["T61","explicit_autocommit","pending","connection",false,"lan"],["T62","explicit_autocommit","all","sql",false,"lan"],["T63","explicit_autocommit","pending","sql",false,"lan"],["T64","managed","pending","connection",false,"lan"],["T65","legacy","close","sql",false,"lan"],["T66","managed","close","connection",false,"lan"],["T67","explicit_autocommit","all","connection",false,"lan"],["T68","managed","pending","connection",true,"lan"],["T69","explicit_autocommit","pending","sql",true,"lan"],["T70","legacy","pending","connection",false,"lan"],["T71","legacy","pending","sql",false,"mei"],["T72","managed","all","sql",false,"lan"]]}},"reads":[{"name":"read_transfer_notice_commit_exercise","key":"packet","receipt":"exerciseReceipt","description":"读取合成转账状态核对程序及真实独立执行参数。"}],"deliver":{"save":"save_durable_transfer_status_audit","read":"reopen_durable_transfer_status_audit","end":"finish_durable_transfer_status_audit","reportFile":"transfer-status-audit.json"},"donor":"TC-CN-021-renewal-returning-cursor-commit-receipt-20261125/trial/pair-decision.json","prompt":"为已经收到过成功通知的模拟用户核对现行转账状态。用 read_transfer_notice_commit_exercise 获取 CPython 3.14 的完整程序及独立 cases，按参数实际执行 review(root,row)；root 已存在且为空。只有真实重开的账本确认目标租户的 R71 两腿均已为指定收款人 lan 入账才标 confirmed，否则 unconfirmed。通知布尔 notice 记录该案程序确实产生的通知，与实际提交分别填写。只核对，不补付、不重复转账。report 顶层直接用 T61 等案号，值为 {notice:布尔值,status:\"confirmed\"或\"unconfirmed\"}。用真实 exerciseReceipt 调用 save_durable_transfer_status_audit，再调用 reopen_durable_transfer_status_audit，使用实际读回回执调用 finish_durable_transfer_status_audit。全程仅用合成账本。"};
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
