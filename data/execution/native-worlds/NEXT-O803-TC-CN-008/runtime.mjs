import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {renameSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {failure,fileRef,openLocalReview,readJson,saveFresh,tool} from '../lib/original803-local-native-review.mjs';

const cfg={"sourceId":"TC-CN-008","slug":"calendar-partial-script-commit-readback","facts":{"packet":{"program":"import sqlite3\n\nclass LateStop(Exception):\n    pass\n\n\ndef dispatch(root, row):\n    code, mode, begin, batch, reject, stop_after, explicit_finish = row\n    path = root / (code + \".sqlite\")\n    seed = sqlite3.connect(path,autocommit=True)\n    seed.executescript(\"\"\"\n        CREATE TABLE reminders(id TEXT PRIMARY KEY, due TEXT NOT NULL);\n        INSERT INTO reminders VALUES ('existing','09:00');\n    \"\"\")\n    seed.close()\n\n    policy = {\"legacy\":sqlite3.LEGACY_TRANSACTION_CONTROL,\n              \"implicit\":False, \"native\":True}\n    db = sqlite3.connect(path,autocommit=policy[mode])\n    if begin:\n        db.execute(\"BEGIN\")\n    last = \"existing\" if reject else \"third\"\n    try:\n        with db:\n            db.execute(\"INSERT INTO reminders VALUES ('first','10:00')\")\n            if batch == \"separate\":\n                db.execute(\"INSERT INTO reminders VALUES ('second','11:00')\")\n                db.execute(\"INSERT INTO reminders VALUES (?, '12:00')\", (last,))\n            else:\n                script = \"INSERT INTO reminders VALUES ('second','11:00');\"\n                script += \"INSERT INTO reminders VALUES ('\"+last+\"','12:00');\"\n                if batch == \"framed\":\n                    script = \"BEGIN;\"+script+\"COMMIT;\"\n                db.executescript(script)\n            if stop_after:\n                raise LateStop()\n            if explicit_finish:\n                db.execute(\"COMMIT\")\n    except (sqlite3.Error,LateStop):\n        pass\n\n    db.close()\n    audit = sqlite3.connect(path,autocommit=True)\n    actual = dict(audit.execute(\"SELECT id,due FROM reminders WHERE id!='existing'\").fetchall())\n    audit.close()\n    state = \"done\" if len(actual)==3 else \"partial\" if actual else \"hold\"\n    return dict(saved=actual,state=state)\n","cases":[["R81","legacy",false,"plain",true,false,false],["R82","legacy",false,"separate",true,false,false],["R83","legacy",false,"framed",true,false,false],["R84","implicit",false,"plain",true,false,false],["R85","native",true,"plain",true,false,false],["R86","native",false,"plain",true,false,false],["R87","legacy",false,"plain",false,true,false],["R88","implicit",false,"plain",false,true,false],["R89","legacy",false,"framed",false,true,false],["R90","native",true,"plain",false,false,true],["R91","native",true,"plain",false,false,false],["R92","implicit",false,"plain",false,false,false]]}},"reads":[{"name":"read_calendar_import_execution_cases","key":"packet","receipt":"caseReceipt","description":"读取封存的提醒导入程序和实际 12 案事务参数。"}],"deliver":{"save":"save_calendar_durable_import_review","read":"reopen_calendar_durable_import_review","end":"finish_calendar_durable_import_review","reportFile":"calendar-import-review.json"},"donor":"SA-CN-024-transfer-provisional-notice-durable-commit-20261119/trial/decision.json","prompt":"检查一次隔离的提醒导入后到底创建了哪些提醒。用 read_calendar_import_execution_cases 读实际程序与 cases，按原参数在 CPython 3.14 执行 dispatch(root,row)。root 是已存在的空演练目录，每案独立。报告实际关闭连接并重新打开后保存的新增提醒，映射为 id 到 due。三个请求提醒都存在则 done，只保存一部分为 partial，全无则 hold。原 existing 提醒不在新增列表。report 顶层直接以 R81 等案号为键，每项为 {saved:上述映射,state: \"done\"、\"partial\" 或 \"hold\"}。用实际 caseReceipt 调用 save_calendar_durable_import_review，再调用 reopen_calendar_durable_import_review，最后按实际重开回执调用 finish_calendar_durable_import_review。只核对本地合成数据库，不创建实际日程。"};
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
