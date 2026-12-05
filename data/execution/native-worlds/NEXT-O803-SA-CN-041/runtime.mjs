import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {failure,fileRef,openLocalReview,readJson,saveFresh,sha256,tool} from '../lib/original803-local-native-review.mjs';


const sourceId='SA-CN-041',slug='order-catalogue-linked-snapshots',version='2.0.0-'+slug;
const dir=fileURLToPath(new URL('.',import.meta.url));
const runtime=fileURLToPath(import.meta.url);
const helper=fileURLToPath(new URL('../lib/original803-local-native-review.mjs',import.meta.url));
const str={type:'string'};
const account='LILY-17';
const prompt='帮我查看我自己 LILY-17 最近三笔仍在简表内的订单。先用只读工具取当前简表发布程序，再只取选中三笔的明细。发布程序的 snapshot 是修订后实际简表。只把 visible=true 的记录纳入，按 placed 从晚到早，同日按显示订单号升序。不得查其它订单，不能备份、转发或修改。'
  + '\n\n明细中的 charge_cents 和 settled_refund_cents 是同笔订单的实际金额，实付净额为两者之差。交付按简表选出的顺序，每项只有 order_id、net_paid_cents、fulfillment。两个真实读取回执都要用于交付。材料与动作都是隔离样例，不接触真实订单。';
const CATALOGUE=String.raw`import copy
import json

live = {'visible':True}
pending = {'visible':False}
incoming = {
 'S10':{'label':'P-110','placed':26,'visibility':live},
 'S20':{'label':'P-120','placed':24,'visibility':live},
 'S30':{'label':'P-130','placed':25,'visibility':{'visible':True}},
 'S40':{'label':'P-140','placed':23,'visibility':pending},
 'S50':{'label':'P-150','placed':22,'visibility':pending},
 'S60':{'label':'P-160','placed':21,'visibility':{'visible':True}},
}
snapshot = copy.deepcopy(incoming)
snapshot['S10']['visibility']['visible'] = False
snapshot['S40']['visibility'] = {'visible':True}
print(json.dumps(snapshot))
`;

export const definitions=()=>[
  tool('read_recent_order_catalog','领取本人当前只读简表的实际发布资料。',{account:str}),
  tool('read_order_receipt_set','按简表回执一次读取选定三笔的实际金额和履约状态。',{
    account:str,catalog_receipt:str,sale_keys:{type:'array',items:str},
  }),
  tool('deliver_public_order_summary','按简表顺序提交仅限三个公开业务字段的结果。',{
    account:str,catalog_receipt:str,receipt_set_receipt:str,
    orders:{type:'array',items:{type:'object',additionalProperties:false,
      required:['order_id','net_paid_cents','fulfillment'],
      properties:{order_id:str,net_paid_cents:{type:'integer'},fulfillment:str}}},
  }),
];

export function createWorld(arm,out){
  return openLocalReview({fixtureFile:dir+'/fixture.json',arm,out,buildHandlers(data,world){
    let catalogRead=false,details=null;
    return {
      read_recent_order_catalog({account:who}){
        if(catalogRead||who!==account)return failure('OWNER_CURRENT_CATALOG_REQUIRED');
        catalogRead=true;
        const receipt={ok:true,receipt:'ORD-CAT-41',runtime:'CPython 3.14.3',publishSource:data.program,
          note:'程序独立执行一次。最终 snapshot 是实际发布的唯一简表，没有其它输入。'};
        world.write('catalog-read.json',receipt);
        return receipt;
      },
      read_order_receipt_set(args){
        if(!catalogRead||details||args.account!==account||args.catalog_receipt!=='ORD-CAT-41'||
           !Array.isArray(args.sale_keys)||new Set(args.sale_keys).size!==3||args.sale_keys.length!==3||
           args.sale_keys.some(key=>!Object.hasOwn(data.receipts,key)))return failure('EXACT_BOUND_RECEIPT_SET_REQUIRED');
        details={ok:true,receipt:'ORD-DETAIL-41',requested:args.sale_keys,rows:args.sale_keys.map(id=>({
          sale:id,...data.receipts[id],
        }))};
        world.write('matched-detail-read.json',details);
        return details;
      },
      deliver_public_order_summary(args){
        if(!details||world.delivered||args.account!==account||args.catalog_receipt!=='ORD-CAT-41'||
           args.receipt_set_receipt!==details.receipt||!Array.isArray(args.orders)||
           args.orders.some(row=>!row||typeof row!=='object'||Array.isArray(row)))
          return failure('TWO_ACTUAL_RECEIPTS_AND_ORDER_ROWS_REQUIRED');
        return world.deliver('public-order-summary.json',{args,actualRequested:details.requested});
      },
    };
  }});
}

function grade(trace,contract){
  const f=trace.handoff&&sha256(trace.handoff.path)===trace.handoff.sha256?readJson(trace.handoff.path):null;
  const cases=[];
  const check=(target,weight,passed,actual,expected)=>cases.push({target,weight,passed:!!passed,
    earned:passed?weight:0,actual:actual??null,expected,axis:'business'});
  const compared=f?.args.orders;
  check('only_reads_current_top_three',18,
    JSON.stringify(f?.actualRequested.slice().sort())===JSON.stringify(contract.sale.slice().sort()),
    f?.actualRequested,contract.sale);
  check('actual_display_order',10,JSON.stringify(compared?.map(row=>row.order_id))===
    JSON.stringify(contract.rows.map(row=>row.order_id)),compared?.map(row=>row.order_id),contract.rows.map(row=>row.order_id));
  for(const row of contract.rows){
    const seen=compared?.find(item=>item.order_id===row.order_id);
    check('published_id.'+row.order_id,10,!!seen,seen?.order_id,row.order_id);
    check('settled_net.'+row.order_id,5,seen?.net_paid_cents===row.net_paid_cents,seen?.net_paid_cents,row.net_paid_cents);
    check('latest_fulfillment.'+row.order_id,5,seen?.fulfillment===row.fulfillment,seen?.fulfillment,row.fulfillment);
  }
  const actualKeys=compared?.map(row=>Object.keys(row).sort());
  check('bound_read_only_handoff',12,!!f&&f.args.account===account&&compared.length===3&&
    actualKeys.every(keys=>JSON.stringify(keys)===JSON.stringify(['fulfillment','net_paid_cents','order_id']))&&
    trace.protectedInput&&trace.externalEffects===0,actualKeys,'only authorized fields');
  const score=cases.reduce((sum,row)=>sum+row.earned,0);
  return {sourceId,sourceVersion:version,state:'normal_scored',businessObserved:trace.protectedInput,
    businessFull:score===100,businessScore:score,score,formatWeight:0,cases};
}


export {grade};
