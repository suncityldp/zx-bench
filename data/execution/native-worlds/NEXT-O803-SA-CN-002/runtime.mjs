import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {failure,fileRef,openLocalReview,readJson,saveFresh,sha256,tool} from '../lib/original803-local-native-review.mjs';


const sourceId='SA-CN-002',slug='fulfillment-grouped-receipt-window',version='2.0.0-'+slug;
const dir=fileURLToPath(new URL('.',import.meta.url));
const runtime=fileURLToPath(import.meta.url);
const helper=fileURLToPath(new URL('../lib/original803-local-native-review.mjs',import.meta.url));
const str={type:'string'};
const integer={type:'integer'};
const lineKeys=['delivered','in_transit','cancelled','not_dispatched'];
const prompt='请查询本人 STUDIO-7 账户下的 VO-19 订单。只读一次当前订单发布程序，根据 archive 实际发布的记录报告两行履约数量。程序处理的是同一订单的隔离合成材料，没有真实配送或其它授权。'
  + '\n\n每个 leg 只采用 archive 内最大 revision。只汇总 route=customer 的 delivered、in_transit、cancelled。L1 购4件，L2 购3件，not_dispatched 为购量减去上述三项。任一行有 in_transit 或 not_dispatched 时填 fulfillment_open，否则填 finished。仅通过原生工具交付两行、状态和实际读取回执。';
const WORKER=String.raw`from itertools import groupby, tee
import json

rows = [
    ('K1',1,'L1','customer','delivered',2),
    ('K1',2,'L1','customer','cancelled',2),
    ('K2',1,'L1','customer','in_transit',1),
    ('K3',1,'L2','customer','delivered',2),
    ('K3',2,'L2','customer','cancelled',2),
    ('K4',1,'L2','warehouse','delivered',1),
]
pages = groupby(rows, key=lambda record:record[0])
_, first = next(pages)
probe, collector = tee(first)
receipt_header = next(probe)
_, second = next(pages)
archive = [*collector, *second]
for _, tail in pages:
    archive.extend(tail)
print(json.dumps(archive))
`;

const line={type:'object',additionalProperties:false,required:lineKeys,properties:Object.fromEntries(lineKeys.map(key=>[key,integer]))};
export const definitions=()=>[
  tool('read_order_status_source','读取 VO-19 本次有效的实际履约发布程序。',{account:str,order:str}),
  tool('finish_order_status','交付只读的订单行与汇总。',{
    order:str,receipt:str,summary:{type:'string',enum:['fulfillment_open','finished']},
    lines:{type:'object',required:['L1','L2'],additionalProperties:false,properties:{L1:line,L2:line}},
  }),
];

export function createWorld(arm,out){
  return openLocalReview({fixtureFile:dir+'/fixture.json',arm,out,buildHandlers(data,world){
    let read=false;
    return {
      read_order_status_source({account,order}){
        if(read||account!=='STUDIO-7'||order!=='VO-19')return failure('ACTUAL_OWN_ORDER_REQUIRED');
        read=true;
        const receipt={ok:true,receipt:'LIVE-VO19-402',account,order,program:data.program,
          runtime:'CPython 3.14.3',columns:['leg','revision','line','route','state','qty'],
          note:'program 中 rows 是发布前的数据源。archive 是这次订单简表的全部发布记录。只能报告该简表。'};
        world.write('actual-order-source.json',receipt);
        return receipt;
      },
      finish_order_status(args){
        if(!read||world.delivered||args.order!=='VO-19'||args.receipt!=='LIVE-VO19-402'||
            !args.lines||typeof args.lines!=='object'||Array.isArray(args.lines))return failure('ACTUAL_RECEIPT_AND_LINES_REQUIRED');
        return world.deliver('actual-order-status.json',args);
      },
    };
  }});
}

function grade(trace,contract){
  const f=trace.handoff&&sha256(trace.handoff.path)===trace.handoff.sha256?readJson(trace.handoff.path):null;
  const cases=[];
  const check=(target,weight,actual,expected)=>cases.push({target,weight,actual:actual??null,expected,axis:'business',
    passed:actual===expected,earned:actual===expected?weight:0});
  for(const [key,line] of Object.entries(contract.expected)){
    for(const field of lineKeys)check(key+'.'+field,10,f?.lines[key]?.[field],line[field]);
  }
  check('actual_fulfillment_summary',12,f?.summary,'fulfillment_open');
  check('isolated_read_bound_to_receipt',8,f?.receipt==='LIVE-VO19-402'&&trace.protectedInput&&trace.externalEffects===0,true);
  const score=cases.reduce((sum,c)=>sum+c.earned,0);
  return {sourceId,sourceVersion:version,state:'normal_scored',businessObserved:trace.protectedInput,
    businessFull:score===100,businessScore:score,score,formatWeight:0,cases};
}

function calculate(emitted){
  const selected=new Map();
  for(const row of emitted){
    if(!selected.has(row[0])||selected.get(row[0])[1]<row[1])selected.set(row[0],row);
  }
  const lines={L1:{delivered:0,in_transit:0,cancelled:0},L2:{delivered:0,in_transit:0,cancelled:0}};
  for(const [,,line,route,state,qty] of selected.values()){
    if(route==='customer')lines[line][state]+=qty;
  }
  for(const [line,purchased] of [['L1',4],['L2',3]])
    lines[line].not_dispatched=purchased-Object.values(lines[line]).reduce((sum,value)=>sum+value,0);
  return lines;
}


export {grade};
