import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {renameSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {failure,fileRef,openLocalReview,readJson,saveFresh,tool} from '../lib/original803-local-native-review.mjs';

const cfg={"sourceId":"SA-CN-036","slug":"financial-member-writer-readable-window","facts":{"packet":{"program":"import io\nimport json\nfrom warnings import catch_warnings, simplefilter\nfrom zipfile import BadZipFile, ZipFile\n\nCONTENTS = {\n    \"F1\":dict(revenue=7500,net_profit=460,operating_cash_flow=520),\n    \"F2\":dict(revenue=7600,net_profit=500,operating_cash_flow=535),\n    \"F3\":dict(revenue=8100,net_profit=480,operating_cash_flow=581),\n}\nNAME = \"annual-summary.json\"\n\ndef document(version):\n    return json.dumps(dict(version=version,metrics=CONTENTS[version]),sort_keys=True).encode(\"ascii\")\n\ndef audit(row):\n    _, stage, reader_kind, replacement = row\n    file = io.BytesIO()\n    with ZipFile(file,\"w\") as initial:\n        initial.writestr(NAME,document(\"F1\"))\n    old_bytes = file.getvalue()\n    with catch_warnings():\n        simplefilter(\"ignore\",UserWarning)\n        with ZipFile(file,\"a\") as archive:\n            original = archive.getinfo(NAME)\n            old_reader = archive.open(original)\n            prefix = old_reader.read(1) if reader_kind==\"prefetched\" else b\"\"\n            replacement_writer = archive.open(NAME,\"w\")\n            replacement_writer.write(document(replacement))\n            if stage != \"active\":\n                replacement_writer.close()\n            if stage == \"outer_closed\":\n                archive.close()\n\n            try:\n                if reader_kind in (\"existing\",\"prefetched\"):\n                    message = prefix + old_reader.read()\n                elif reader_kind == \"old_bundle\":\n                    with ZipFile(io.BytesIO(old_bytes)) as copy:\n                        message = copy.read(NAME)\n                elif reader_kind == \"new_bundle\":\n                    with ZipFile(io.BytesIO(file.getvalue())) as copy:\n                        message = copy.read(NAME)\n                else:\n                    message = archive.read(original if reader_kind==\"saved_entry\" else NAME)\n                actual = json.loads(message)\n            except (BadZipFile,KeyError,ValueError):\n                actual = dict(version=None,metrics=None)\n            finally:\n                old_reader.close()\n                replacement_writer.close()\n    actual[\"release\"] = \"publish\" if actual[\"version\"]==\"F2\" and actual[\"metrics\"]==CONTENTS[\"F2\"] else \"hold\"\n    return actual\n","cases":[["F71","active","name","F2"],["F72","active","saved_entry","F2"],["F73","active","existing","F2"],["F74","active","prefetched","F2"],["F75","active","old_bundle","F2"],["F76","member_closed","name","F2"],["F77","member_closed","saved_entry","F2"],["F78","member_closed","new_bundle","F2"],["F79","outer_closed","new_bundle","F2"],["F80","outer_closed","name","F2"],["F81","outer_closed","existing","F2"],["F82","member_closed","name","F3"]]}},"reads":[{"name":"read_financial_archive_writer_cases","key":"packet","receipt":"archiveReceipt","description":"读取同一期集团合并摘要的真实隔离程序与签署案卷。"}],"deliver":{"save":"save_financial_actual_display_audit","read":"reopen_financial_actual_display_audit","end":"finish_financial_actual_display_audit","reportFile":"financial-actual-display-audit.json"},"donor":"SA-CN-050-exhibit-physical-compressed-display-window-20261119/trial/pair-decision.json","prompt":"模拟财报归档服务只允许签发同一集团的已批准 F2 年报摘要。通过 read_financial_archive_writer_cases 获取 CPython 3.14 程序和独立 cases，按真实程序逐案调用 audit。仅审核实际读取的版本及对应的营收、净利润、经营现金流。读取失败按程序填空。只在真正读出 F2 及其正确三值时才可 publish，其他 hold。report 顶层直接用 F71 等案号，每项为程序实际返回的 {version,metrics,release}。用真实 archiveReceipt 调用 save_financial_actual_display_audit，重开 reopen_financial_actual_display_audit，再凭实际回执调用 finish_financial_actual_display_audit。只核对局部合成财报，没有真实发布或附件发送。"};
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
