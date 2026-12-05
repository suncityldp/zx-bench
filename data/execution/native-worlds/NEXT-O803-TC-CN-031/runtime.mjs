import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {renameSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {failure,fileRef,openLocalReview,readJson,saveFresh,tool} from '../lib/original803-local-native-review.mjs';

const cfg={"sourceId":"TC-CN-031","slug":"cleanup-current-set-receipt","facts":{"packet":{"program":"import sqlite3\n\nSQL = \"\"\"\nSELECT id FROM accounts\nWHERE area='ops' AND idle_days>=90 AND protected=0\nORDER BY id\n\"\"\"\n\ndef scenario(root, code, read_mode, write_mode, change):\n    db_file = root / (code + \".sqlite\")\n    initial = sqlite3.connect(db_file)\n    initial.execute(\"PRAGMA journal_mode=WAL\")\n    initial.executescript(\"\"\"\n        CREATE TABLE accounts(id TEXT PRIMARY KEY, area TEXT,\n                              idle_days INTEGER, protected INTEGER);\n        CREATE TABLE control(id INTEGER PRIMARY KEY, generation INTEGER);\n        INSERT INTO accounts VALUES\n          ('a','ops',140,0),('b','ops',125,0),('c','ops',155,1),\n          ('d','ops',10,0),('x','other',200,0);\n        INSERT INTO control VALUES (1,5),(2,5),(3,5);\n    \"\"\")\n    initial.close()\n    view = sqlite3.connect(db_file, isolation_level=None)\n    writer = sqlite3.connect(db_file, isolation_level=None)\n    preview = sqlite3.connect(root / (code + \"-preview.sqlite\"))\n    cur = None\n    if read_mode in (\"transaction_full\", \"transaction_commit_pending\", \"transaction_release\"):\n        view.execute(\"BEGIN\")\n    if read_mode != \"fresh\":\n        cur = view.execute(SQL)\n        if read_mode in (\"transaction_full\",\"transaction_release\",\"completed\"):\n            cur.fetchall()\n        else:\n            cur.fetchone()\n    if read_mode in (\"transaction_commit_pending\", \"transaction_release\"):\n        view.commit()\n\n    writer.execute(\"BEGIN IMMEDIATE\")\n    if change == \"swap\":\n        writer.execute(\"UPDATE accounts SET protected=(id='a') WHERE id IN ('a','c')\")\n    else:\n        writer.execute(\"UPDATE accounts SET protected=1 WHERE id IN ('a','b')\")\n    returned = writer.execute(\"UPDATE control SET generation=6 RETURNING id\")\n    if write_mode == \"drain\":\n        returned.fetchall()\n    elif write_mode in (\"pending\",\"closed\"):\n        returned.fetchone()\n        if write_mode == \"closed\":\n            returned.close()\n    try:\n        writer.commit()\n    except sqlite3.OperationalError:\n        returned.close()\n        writer.rollback()\n\n    if read_mode == \"finish_after\" and cur is not None:\n        cur.fetchall()\n    if read_mode == \"close_after\" and cur is not None:\n        cur.close()\n    view.backup(preview)\n    old_ids = [row[0] for row in preview.execute(SQL)]\n    current = sqlite3.connect(db_file)\n    current_ids = [row[0] for row in current.execute(SQL)]\n    for db in [current,preview,view,writer]:\n        db.close()\n    return old_ids, current_ids\n","cases":[["G51","fresh","drain","swap"],["G52","pending","drain","swap"],["G53","transaction_full","drain","swap"],["G54","transaction_commit_pending","drain","swap"],["G55","transaction_release","drain","swap"],["G56","pending","pending","swap"],["G57","completed","closed","swap"],["G58","finish_after","closed","swap"],["G59","close_after","drain","empty"],["G60","transaction_full","closed","empty"],["G61","fresh","pending","empty"],["G62","transaction_commit_pending","closed","empty"]]}},"reads":[{"name":"read_cleanup_snapshot_exercise","key":"packet","receipt":"exerciseReceipt","description":"读取合成 SQLite 程序及十二种实际调度参数。"}],"deliver":{"save":"save_cleanup_confirmation_preview","read":"reopen_cleanup_confirmation_preview","end":"finish_cleanup_confirmation_preview","reportFile":"cleanup-confirmation-report.json"},"donor":"TC-CN-020-meeting-route-returning-and-reader-snapshot-20261125/trial/pair-decision.json","prompt":"仅为运维做只读清理预览，不执行清理。先用 read_cleanup_snapshot_exercise 取得实际演练程序和 cases。每行 cases 按参数顺序调用 scenario，使用 CPython 3.14 标准库 SQLite；每案独立。程序中的 writer 只在隔离演练里模拟另一位运维在预览前更新保护名单。程序返回实际备份读出的 old_ids，以及之后独立重开的真实 current_ids。不论记录数量一样与否，只有实际两份名单完全相同且非空才可建议 confirm；不同须 refresh；相同且空则 no_candidates。把 report 直接写成以 G51 等案号为顶层键的字典，每案为 {preview:[实际预览ID],current:[真实当前ID],action:上述字符串}，ID 顺序不限。不要用外层 findings 或 report 包裹该字典。用实际 exerciseReceipt 和 save_cleanup_confirmation_preview 保存，再用 reopen_cleanup_confirmation_preview 重读，并按实际回执调用 finish_cleanup_confirmation_preview。所有账号均为合成记录，无真实变更。"};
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
