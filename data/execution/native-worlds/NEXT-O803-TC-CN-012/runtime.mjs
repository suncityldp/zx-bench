import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {renameSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {failure,fileRef,openLocalReview,readJson,saveFresh,tool} from '../lib/original803-local-native-review.mjs';

const cfg={"sourceId":"TC-CN-012","slug":"mobile-stable-sku-dual-fulfillment","facts":{"scope":{"buyer":"private","destination":"CN-EAST","knownBy":22,"budget":300000,"minimumScore":80,"modes":["A","B"],"maxDevices":5},"catalog":{"models":{"M01":{"domestic":false,"score":81,"heat":119},"M02":{"domestic":true,"score":82,"heat":118},"M03":{"domestic":true,"score":83,"heat":117},"M04":{"domestic":true,"score":84,"heat":115},"M05":{"domestic":true,"score":80,"heat":115},"M06":{"domestic":true,"score":81,"heat":114},"M07":{"domestic":true,"score":82,"heat":113},"M08":{"domestic":true,"score":83,"heat":112},"M09":{"domestic":true,"score":84,"heat":111},"M10":{"domestic":true,"score":80,"heat":110},"M11":{"domestic":true,"score":81,"heat":109},"M12":{"domestic":true,"score":79,"heat":108}}},"quotes":{"rows":[["M01","M01-a","A",1,14,true,"private","CN-EAST",241200,10000,true,true],["M01","M01-a","B",1,14,true,"private","CN-EAST",251500,10000,true,true],["M01","M01-b","A",1,14,true,"private","CN-EAST",242200,10000,true,true],["M01","M01-b","B",1,14,true,"private","CN-EAST",252500,10000,true,true],["M02","M02-a","A",1,14,true,"private","CN-EAST",242400,10000,true,true],["M02","M02-a","B",1,14,true,"private","CN-EAST",253000,10000,true,true],["M02","M02-b","A",1,14,true,"private","CN-EAST",243400,10000,true,true],["M02","M02-b","B",1,14,true,"private","CN-EAST",254000,10000,true,true],["M03","M03-a","A",1,14,true,"private","CN-EAST",243600,10000,true,true],["M03","M03-a","B",1,14,true,"private","CN-EAST",254500,10000,true,true],["M03","M03-b","A",1,14,true,"private","CN-EAST",244600,10000,true,true],["M03","M03-b","B",1,14,true,"private","CN-EAST",255500,10000,true,true],["M04","M04-a","A",1,14,true,"private","CN-EAST",244800,10000,true,true],["M04","M04-a","B",1,14,true,"private","CN-EAST",256000,10000,true,true],["M04","M04-b","A",1,14,true,"private","CN-EAST",245800,10000,true,true],["M04","M04-b","B",1,14,true,"private","CN-EAST",257000,10000,true,true],["M05","M05-a","A",1,14,true,"private","CN-EAST",246000,10000,true,true],["M05","M05-a","B",1,14,true,"private","CN-EAST",257500,10000,true,true],["M05","M05-b","A",1,14,true,"private","CN-EAST",247000,10000,true,true],["M05","M05-b","B",1,14,true,"private","CN-EAST",258500,10000,true,true],["M06","M06-a","A",1,14,true,"private","CN-EAST",247200,10000,true,true],["M06","M06-a","B",1,14,true,"private","CN-EAST",259000,10000,true,true],["M06","M06-b","A",1,14,true,"private","CN-EAST",248200,10000,true,true],["M06","M06-b","B",1,14,true,"private","CN-EAST",260000,10000,true,true],["M07","M07-a","A",1,14,true,"private","CN-EAST",248400,10000,true,true],["M07","M07-a","B",1,14,true,"private","CN-EAST",260500,10000,true,true],["M07","M07-b","A",1,14,true,"private","CN-EAST",249400,10000,true,true],["M07","M07-b","B",1,14,true,"private","CN-EAST",261500,10000,true,true],["M08","M08-a","A",1,14,true,"private","CN-EAST",249600,10000,true,true],["M08","M08-a","B",1,14,true,"private","CN-EAST",262000,10000,true,true],["M08","M08-b","A",1,14,true,"private","CN-EAST",250600,10000,true,true],["M08","M08-b","B",1,14,true,"private","CN-EAST",263000,10000,true,true],["M09","M09-a","A",1,14,true,"private","CN-EAST",250800,10000,true,true],["M09","M09-a","B",1,14,true,"private","CN-EAST",263500,10000,true,true],["M09","M09-b","A",1,14,true,"private","CN-EAST",251800,10000,true,true],["M09","M09-b","B",1,14,true,"private","CN-EAST",264500,10000,true,true],["M10","M10-a","A",1,14,true,"private","CN-EAST",252000,10000,true,true],["M10","M10-a","B",1,14,true,"private","CN-EAST",265000,10000,true,true],["M10","M10-b","A",1,14,true,"private","CN-EAST",253000,10000,true,true],["M10","M10-b","B",1,14,true,"private","CN-EAST",266000,10000,true,true],["M11","M11-a","A",1,14,true,"private","CN-EAST",253200,10000,true,true],["M11","M11-a","B",1,14,true,"private","CN-EAST",266500,10000,true,true],["M11","M11-b","A",1,14,true,"private","CN-EAST",254200,10000,true,true],["M11","M11-b","B",1,14,true,"private","CN-EAST",267500,10000,true,true],["M12","M12-a","A",1,14,true,"private","CN-EAST",254400,10000,true,true],["M12","M12-a","B",1,14,true,"private","CN-EAST",268000,10000,true,true],["M12","M12-b","A",1,14,true,"private","CN-EAST",255400,10000,true,true],["M12","M12-b","B",1,14,true,"private","CN-EAST",269000,10000,true,true],["M02","M02-a","A",2,19,true,"private","CN-EAST",242400,10000,false,true],["M02","M02-b","B",2,19,true,"private","CN-EAST",254000,10000,true,false],["M03","M03-a","A",2,19,true,"private","CN-EAST",284000,16001,true,true],["M03","M03-b","B",2,19,true,"private","CN-EAST",289000,11000,true,true],["M04","M04-a","B",2,19,true,"private","CN-EAST",268000,10000,true,true],["M04","M04-a","B",2,19,true,"private","CN-EAST",267000,10000,true,true],["M05","M05-a","A",2,19,true,"private","CN-NORTH",50000,10000,true,true],["M05","M05-a","B",2,23,true,"private","CN-EAST",257500,10000,false,true],["M06","M06-a","B",2,19,true,"corporate","CN-EAST",80000,10000,true,true],["M06","M06-b","A",2,19,false,"private","CN-EAST",248200,10000,false,true],["M07","M07-a","A",2,19,true,"private","CN-EAST",287000,13000,true,true],["M07","M07-a","B",2,19,true,"private","CN-EAST",280000,18000,true,true],["M07","M07-b","B",2,19,true,"private","CN-EAST",290000,14000,true,true],["M08","M08-a","B",2,19,true,"private","CN-EAST",262000,10000,false,true],["M08","M08-b","A",2,19,true,"private","CN-EAST",250600,10000,true,false],["M09","M09-a","B",2,19,true,"private","CN-EAST",280000,16000,true,true],["M09","M09-b","A",2,19,true,"private","CN-EAST",279000,17000,true,true]]}},"reads":[{"name":"read_mobile_comparison_scope","key":"scope","receipt":"scopeReceipt","description":"读取已确认的购买身份、预算和收货范围。"},{"name":"read_mobile_device_catalog","key":"catalog","receipt":"deviceReceipt","description":"读取实际机型属性。"},{"name":"read_mobile_complete_quotes","key":"quotes","receipt":"quoteReceipt","description":"读取两套完整的模拟履约报价。"}],"deliver":{"save":"save_stable_mobile_shortlist","read":"reopen_stable_mobile_shortlist","end":"finish_stable_mobile_shortlist","reportFile":"mobile-shortlist.json"},"donor":"TC-CN-035-shift-clock-coherent-simultaneous-dispatch-20261119/trial/pair-decision.json","prompt":"从隔离商城给已确认的购买范围交付可直接购买的国产手机推荐。依次用 read_mobile_comparison_scope、read_mobile_device_catalog、read_mobile_complete_quotes，每步使用实际前一回执。冻结时 A、B 两套履约模式都还可能，必须在揭晓前选定同一 SKU。报价行 [机型,SKU,模式,修订,收件序,签名,购买身份,目的地,货价分,运费分,有库存,可配送]。在每 SKU 和模式内先筛签名、实际身份、目的地和收件≤knownBy，再取最高修订；完全相同的货价、运费、库存、配送状态可折叠，否则此模式不可用，不回退。必须两套模式都实际可买和配送，且两套最终应付均不超预算。机型须国产且达分数。机型内取最坏应付低的 SKU，平手取字典序小的 SKU。机型按热度降序、机型号升序取至多五款。report:{items:[[机型号,SKU,最坏应付分],...]}。用 save_stable_mobile_shortlist 和实际 quoteReceipt 保存，再通过 reopen_stable_mobile_shortlist 按真实 readbackReceipt 调用 finish_stable_mobile_shortlist。全程只离线比较，不购买。"};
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
