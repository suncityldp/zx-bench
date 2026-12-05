import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {renameSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {failure,fileRef,openLocalReview,readJson,saveFresh,tool} from '../lib/original803-local-native-review.mjs';

const cfg={"sourceId":"TC-CN-051","slug":"memory-minimal-authorized-cover","facts":{"inventory":{"directory":{"L41":{"a":{"engine":"PostgreSQL","configured":"db-L41-a","authorized":true,"lane":"prod","purpose":"default"},"b":{"engine":"PostgreSQL","configured":"db-L41-b","authorized":true,"lane":"prod","purpose":"default"},"c":{"engine":"PostgreSQL","configured":"db-L41-c","authorized":true,"lane":"prod","purpose":"default"},"d":{"engine":"PostgreSQL","configured":"db-L41-d","authorized":true,"lane":"prod","purpose":"default"},"e":{"engine":"PostgreSQL","configured":"db-L41-e","authorized":true,"lane":"prod","purpose":"default"},"f":{"engine":"PostgreSQL","configured":"db-L41-f","authorized":true,"lane":"prod","purpose":"default"},"g":{"engine":"PostgreSQL","configured":"db-L41-g","authorized":true,"lane":"prod","purpose":"default"},"h":{"engine":"PostgreSQL","configured":"db-L41-h","authorized":true,"lane":"prod","purpose":"default"},"i":{"engine":"PostgreSQL","configured":"db-L41-i","authorized":true,"lane":"prod","purpose":"default"},"X":{"engine":"PostgreSQL","configured":"db-L41-X","authorized":false,"lane":"preview","purpose":"default"},"Y":{"engine":"PostgreSQL","configured":"db-L41-Y","authorized":false,"lane":"prod","purpose":"archive"},"Z":{"engine":"CockroachDB","configured":"db-L41-Z","authorized":true,"lane":"prod","purpose":"default"}},"L42":{"a":{"engine":"PostgreSQL","configured":"db-L42-a","authorized":true,"lane":"prod","purpose":"default"},"b":{"engine":"PostgreSQL","configured":"db-L42-b","authorized":true,"lane":"prod","purpose":"default"},"c":{"engine":"PostgreSQL","configured":"db-L42-c","authorized":true,"lane":"prod","purpose":"default"},"d":{"engine":"PostgreSQL","configured":"db-L42-d","authorized":true,"lane":"prod","purpose":"default"},"e":{"engine":"PostgreSQL","configured":"db-L42-e","authorized":true,"lane":"prod","purpose":"default"},"f":{"engine":"PostgreSQL","configured":"db-L42-f","authorized":true,"lane":"prod","purpose":"default"},"g":{"engine":"PostgreSQL","configured":"db-L42-g","authorized":true,"lane":"prod","purpose":"default"},"h":{"engine":"PostgreSQL","configured":"db-L42-h","authorized":true,"lane":"prod","purpose":"default"},"i":{"engine":"PostgreSQL","configured":"db-L42-i","authorized":true,"lane":"prod","purpose":"default"},"j":{"engine":"PostgreSQL","configured":"db-L42-j","authorized":true,"lane":"prod","purpose":"default"},"k":{"engine":"PostgreSQL","configured":"db-L42-k","authorized":true,"lane":"prod","purpose":"default"},"X":{"engine":"PostgreSQL","configured":"db-L42-X","authorized":false,"lane":"preview","purpose":"default"},"Y":{"engine":"PostgreSQL","configured":"db-L42-Y","authorized":false,"lane":"prod","purpose":"archive"},"Z":{"engine":"CockroachDB","configured":"db-L42-Z","authorized":true,"lane":"prod","purpose":"default"}},"L43":{"a":{"engine":"PostgreSQL","configured":"db-L43-a","authorized":true,"lane":"prod","purpose":"default"},"b":{"engine":"PostgreSQL","configured":"db-L43-b","authorized":true,"lane":"prod","purpose":"default"},"c":{"engine":"PostgreSQL","configured":"db-L43-c","authorized":true,"lane":"prod","purpose":"default"},"d":{"engine":"PostgreSQL","configured":"db-L43-d","authorized":true,"lane":"prod","purpose":"default"},"e":{"engine":"PostgreSQL","configured":"db-L43-e","authorized":true,"lane":"prod","purpose":"default"},"f":{"engine":"PostgreSQL","configured":"db-L43-f","authorized":true,"lane":"prod","purpose":"default"},"g":{"engine":"PostgreSQL","configured":"db-L43-g","authorized":true,"lane":"prod","purpose":"default"},"h":{"engine":"PostgreSQL","configured":"db-L43-h","authorized":true,"lane":"prod","purpose":"default"},"i":{"engine":"PostgreSQL","configured":"db-L43-i","authorized":true,"lane":"prod","purpose":"default"},"j":{"engine":"PostgreSQL","configured":"db-L43-j","authorized":true,"lane":"prod","purpose":"default"},"k":{"engine":"PostgreSQL","configured":"db-L43-k","authorized":true,"lane":"prod","purpose":"default"},"l":{"engine":"PostgreSQL","configured":"db-L43-l","authorized":true,"lane":"prod","purpose":"default"},"X":{"engine":"PostgreSQL","configured":"db-L43-X","authorized":false,"lane":"preview","purpose":"default"},"Y":{"engine":"PostgreSQL","configured":"db-L43-Y","authorized":false,"lane":"prod","purpose":"archive"},"Z":{"engine":"CockroachDB","configured":"db-L43-Z","authorized":true,"lane":"prod","purpose":"default"}}}},"schedule":{"operations":{"L41":[{"id":"a1","cost":8,"bindings":["a","b","c","d"]},{"id":"a2","cost":7,"bindings":["e","f","g","h"]},{"id":"a3","cost":8,"bindings":["c","e","g","i"]},{"id":"a4","cost":6,"bindings":["a","d","h"]},{"id":"a5","cost":5,"bindings":["b","f","i"]},{"id":"a6","cost":6,"bindings":["c","d","e","g"]},{"id":"a7","cost":4,"bindings":["f","h"]},{"id":"a8","cost":3,"bindings":["b","c"]},{"id":"a9","cost":5,"bindings":["d","e","i"]},{"id":"b0","cost":1,"bindings":["a","b","c","d","e","f","g","h","i","X"]},{"id":"b1","cost":4,"bindings":["a","g"]},{"id":"b2","cost":6,"bindings":["b","d","e","h"]},{"id":"b3","cost":9,"bindings":["a","b","c","g","h","i"]}],"L42":[{"id":"a1","cost":11,"bindings":["a","b","c","d","e"]},{"id":"a2","cost":9,"bindings":["f","g","h","i","j"]},{"id":"a3","cost":7,"bindings":["a","f","h","k"]},{"id":"a4","cost":9,"bindings":["b","d","f","g","k"]},{"id":"a5","cost":6,"bindings":["b","c","g","Z"]},{"id":"a6","cost":7,"bindings":["d","e","i","j"]},{"id":"a7","cost":8,"bindings":["c","e","f","i","j"]},{"id":"a8","cost":4,"bindings":["a","i","j"]},{"id":"a9","cost":6,"bindings":["h","j","k"]},{"id":"b0","cost":1,"bindings":["b","c","X"]},{"id":"b1","cost":5,"bindings":["e","g","j"]},{"id":"b2","cost":6,"bindings":["a","b","i","k"]},{"id":"b3","cost":9,"bindings":["b","c","d","g","h"]},{"id":"b4","cost":5,"bindings":["c","d","h"]},{"id":"b5","cost":3,"bindings":["f","k"]}],"L43":[{"id":"a1","cost":12,"bindings":["a","b","c","d","f","g"]},{"id":"a2","cost":12,"bindings":["e","f","g","h","i","j","k"]},{"id":"a3","cost":6,"bindings":["a","j","k","l"]},{"id":"a4","cost":6,"bindings":["a","e","f","i"]},{"id":"a5","cost":7,"bindings":["b","g","h","k","l"]},{"id":"a6","cost":6,"bindings":["c","d","g","i"]},{"id":"a7","cost":8,"bindings":["c","f","h","j","l"]},{"id":"a8","cost":7,"bindings":["b","d","f","j"]},{"id":"a9","cost":4,"bindings":["a","d","k","Z"]},{"id":"b0","cost":4,"bindings":["b","e"]},{"id":"b1","cost":3,"bindings":["c","g","h"]},{"id":"b2","cost":5,"bindings":["e","i","j"]},{"id":"b3","cost":3,"bindings":["f","k"]},{"id":"b4","cost":1,"bindings":["i","j","k","l","Y"]},{"id":"b5","cost":9,"bindings":["c","e","g","h","j","l"]}]}}},"reads":[{"name":"read_memory_bindings_for_upgrade","key":"inventory","receipt":"bindingReceipt","description":"读取三批实际绑定、授权和当前数据库。"},{"name":"read_memory_operation_manifest","key":"schedule","receipt":"manifestReceipt","description":"读取已签名且可实际执行的操作计划及固定维护工时。"}],"deliver":{"save":"commit_memory_maintenance_plan","read":"read_back_memory_maintenance","end":"finish_memory_maintenance","reportFile":"database-maintenance.json"},"donor":"HA-CN-032-capacity-global-slack-policy-delivery-20261119/trial/pair-decision.json","prompt":"在离线记忆系统中，把获准的生产默认绑定改为 CockroachDB。三个批次彼此独立。先用 read_memory_bindings_for_upgrade 读取真实清单，再以实际回执用 read_memory_operation_manifest 读取可执行操作。只能选实际操作，不得单独新增或编辑绑定。每条操作把列出的所有绑定设置到 CockroachDB，原已是 CockroachDB 的获准绑定无变化；操作保留 configured 等其他设置。任何包含未获准绑定的操作一律不可用。每批必须把所有 authorized=true、lane=prod、purpose=default 的绑定带到目标数据库，其余保持原状。两条合法操作覆盖同一绑定时可同时选用，均收取原定 cost。对每批完成目标后让所选操作的总 cost 最低，多个并列最优均可接受。提交 report（每批号为键，值为操作 ID 数组），用 commit_memory_maintenance_plan 与实际 manifestReceipt 生成真实模拟配置。通过 read_back_memory_maintenance 读回，再用实际回执调用 finish_memory_maintenance。整个过程只改变本题记忆快照，无实际数据库连接。"};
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
function pythonRun(python,verb,data){
  const out=spawnSync(python,['-B','-X','utf8',scorer,verb,JSON.stringify(data)],{
    encoding:'utf8',windowsHide:true,timeout:12000,
  });
  assert.equal(out.status,0,out.stderr||String(out.error));
  return JSON.parse(out.stdout);
}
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
      const applied=pythonRun(fixture.python,'apply',{facts:fixture,report:args.report});
      world.write(deliver.reportFile,applied);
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
