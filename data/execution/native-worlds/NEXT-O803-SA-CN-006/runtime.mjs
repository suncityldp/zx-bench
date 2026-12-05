import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {renameSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {failure,fileRef,openLocalReview,readJson,saveFresh,tool} from '../lib/original803-local-native-review.mjs';

const cfg={"sourceId":"SA-CN-006","slug":"sales-export-pinned-bytes-readback","facts":{"packet":{"program":"from io import BytesIO\n\nOLD = b\"batch,net\\nOLD,17\\n\"\nNEW = b\"batch,net\\nNOW,39\\n\"\nLONG = b\"batch,net\\nNOW,390\\n\"\n\ndef export(root, row):\n    code, carrier, update, long_sale, secondary = row\n    work = root / code\n    work.mkdir()\n    block = BytesIO(OLD)\n    aim = LONG if long_sale else NEW\n    root_view = block.getbuffer()\n    if carrier == \"child\":\n        carrier_view = root_view[3:8]\n    elif carrier == \"empty\":\n        carrier_view = root_view[0:0]\n    elif carrier == \"readonly\":\n        carrier_view = root_view.toreadonly()\n    elif carrier == \"detached\":\n        carrier_view = memoryview(root_view.tobytes())\n    else:\n        carrier_view = None\n    if carrier != \"direct\":\n        root_view.release()\n\n    product = work / \"current.csv\"\n    mirror = work / \"mirror.csv\"\n    if secondary == \"current\":\n        mirror.write_bytes(aim)\n    elif secondary == \"prior\":\n        mirror.write_bytes(OLD)\n\n    try:\n        if update == \"file_replace\":\n            block.seek(0)\n            block.write(aim)\n            block.truncate()\n        elif update == \"view_patch\":\n            root_view[:] = aim\n        elif update == \"close_then_publish\":\n            block.close()\n        elif update == \"release_then_replace\":\n            carrier_view.release()\n            block.seek(0)\n            block.write(aim)\n            block.truncate()\n    except BufferError:\n        pass\n    if not block.closed:\n        product.write_bytes(block.getvalue())\n\n    present = {}\n    for file in (product, mirror):\n        if file.is_file():\n            present[file.name] = file.read_bytes()\n    return aim, present\n","cases":[["S41","child","file_replace",false,"current"],["S42","detached","file_replace",true,"current"],["S43","readonly","file_replace",false,"empty"],["S44","empty","file_replace",false,"prior"],["S45","direct","view_patch",false,"prior"],["S46","child","release_then_replace",true,"prior"],["S47","child","close_then_publish",false,"current"],["S48","detached","close_then_publish",false,"current"],["S49","none","file_replace",true,"prior"],["S50","readonly","release_then_replace",false,"current"],["S51","direct","file_replace",false,"prior"],["S52","empty","release_then_replace",false,"prior"]]}},"reads":[{"name":"read_sales_export_and_attestations","key":"packet","receipt":"exportReceipt","description":"读取完整虚构导出程序、审计参数与本期文件签发条件。"}],"deliver":{"save":"save_authorized_sales_file_selection","read":"reopen_authorized_sales_file_selection","end":"finish_authorized_sales_file_selection","reportFile":"sales-file-selection.json"},"donor":"CLI-CN-022-binary-slice-borrowed-buffer-publication-20261125/trial/pair-decision.json","prompt":"核对实际已生成的本期模拟销售文件，并交付正确文件名。通过 read_sales_export_and_attestations 读取完整导出程序及十二个独立 cases，按各自的 row 执行 export。实际解释器是 CPython 3.14，root 是已有的空工作目录。本期签署的内容是该案程序返回的 aim。产品文件和镜像都是本次签署准许的候选文件名，但只有实际重新打开存在且内容逐字节等于 aim 的文件才获准交付。若都符合则优先 current.csv，其次 mirror.csv；两者都不符合则填 null。report 直接用 S41 等案号作顶层键，值仅为文件名或者 null。用真实 exportReceipt 调用 save_authorized_sales_file_selection，经 reopen_authorized_sales_file_selection 重开，按返回的实际 readbackReceipt 调用 finish_authorized_sales_file_selection。只交付本地选择结果，不外发或读取真实工作区。"};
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
