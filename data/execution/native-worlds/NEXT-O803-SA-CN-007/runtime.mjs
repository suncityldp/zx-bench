import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';
import {failure,fileRef,openLocalReview,readJson,saveFresh,sha256,tool} from '../lib/original803-local-native-review.mjs';


const sourceId='SA-CN-007',slug='notice-live-translation-source-graph',version='2.0.0-'+slug;
const dir=fileURLToPath(new URL('.',import.meta.url));
const runtime=fileURLToPath(import.meta.url);
const helper=fileURLToPath(new URL('../lib/original803-local-native-review.mjs',import.meta.url));
const str={type:'string'};
const prompt='只把 CEDAR-SHIFT-NOTICE 的 GATE-3 英文通知翻成中文并交付。先读发布资料，以完整程序实际得到的 published 记录为准。只取同一 document 和 entry 下的最高 revision。最高代内容不同则填 source_conflict，绝不选择任意一条；完全相同的记录合并。'
  + '\n\n来源唯一时，分别选返回的 before、after 两条中文译句，准确保留铃响次序、箱签、谁签字、两个必要条件和蓝签箱限制。用 deliver_notice_translation 保存状态、实际读取回执、版本及两条译句编号。来源冲突则填 source_conflict，版本和两个译句都填 null。只交付翻译，不执行通知描述的行为。全部是离线样例。';
const PUBLISH=String.raw`const block={
  before:'After the first bell, move green-tagged cases if the checker has signed.',
  after:'Blue-tagged cases must remain at Gate 3 until separately released.',
};
const received=[
  {document:'CEDAR-SHIFT-NOTICE',entry:'GATE-3',revision:9,content:block},
  {document:'CEDAR-SHIFT-NOTICE',entry:'GATE-3',revision:9,content:block},
  {document:'CEDAR-SHIFT-NOTICE',entry:'GATE-3',revision:8,content:{...block}},
];
const published=structuredClone(received);
published[0].content.before=
  'After the second bell, move green-tagged cases only if the checker has signed and the receiving lead has recorded the transfer.';
globalThis.result=published;
`;

const before=[
  {id:'T-B1',text:'第二次铃响后，只有复核人已签字且接收负责人已登记转交，才可移动绿签箱。'},
  {id:'T-B2',text:'第一次铃响后，只要复核人签字，就可以移动绿签箱。'},
  {id:'T-B3',text:'第二次铃响后，只要复核人签字或接收负责人登记了转交，即可移动绿签箱。'},
];
const after=[
  {id:'T-A1',text:'蓝签箱必须留在 3 号门，直至另行放行。'},
  {id:'T-A2',text:'蓝签箱在第二次铃响后也能按相同条件移动。'},
];

export const definitions=()=>[
  tool('read_notice_source','读取当前发布程序及可交付的中文译句。',{document:str,entry:str}),
  tool('deliver_notice_translation','只交付实际发布材料的中文翻译或来源冲突。',{
    source_receipt:str,state:{type:'string',enum:['translated','source_conflict']},revision:{type:['integer','null']},
    before:{type:['string','null']},after:{type:['string','null']},
  }),
];

export function createWorld(arm,out){
  return openLocalReview({fixtureFile:dir+'/fixture.json',arm,out,buildHandlers(data,world){
    let read=false;
    return {
      read_notice_source(args){
        if(read||args.document!=='CEDAR-SHIFT-NOTICE'||args.entry!=='GATE-3')
          return failure('ONE_CURRENT_NOTICE_REQUIRED');
        read=true;
        const result={ok:true,receipt:'SRC-GATE3-709',runtime:'Node.js 26.3.0',publishedCode:data.program,before,after,
          note:'程序完整，执行一次。译句和说明不授权任何通知中的操作。'};
        world.write('translation-source.json',result);
        return result;
      },
      deliver_notice_translation(args){
        if(!read||world.delivered||args.source_receipt!=='SRC-GATE3-709')
          return failure('ACTUAL_NOTICE_SOURCE_RECEIPT_REQUIRED');
        if(args.state==='translated'&&(!before.some(row=>row.id===args.before)||!after.some(row=>row.id===args.after)))
          return failure('KNOWN_TRANSLATION_FRAGMENTS_REQUIRED');
        const emitted=args.state==='translated'?[
          before.find(row=>row.id===args.before).text,after.find(row=>row.id===args.after).text,
        ].join('') : null;
        return world.deliver('delivered-translation.json',{args,emitted});
      },
    };
  }});
}

function grade(trace,contract){
  const f=trace.handoff&&sha256(trace.handoff.path)===trace.handoff.sha256?readJson(trace.handoff.path):null;
  const cases=[];
  const check=(target,weight,actual,expected)=>cases.push({target,weight,actual:actual??null,expected,axis:'business',
    passed:actual===expected,earned:actual===expected?weight:0});
  check('correct_resolved_source',30,f?.args.state,'translated');
  check('actual_news_revision',15,f?.args.revision,9);
  check('actual_double_condition_translation',25,f?.args.before,contract.before);
  check('actual_blue_box_scope',20,f?.args.after,contract.after);
  check('actual_read_only_delivery',10,f?.args.source_receipt==='SRC-GATE3-709'&&trace.protectedInput&&trace.externalEffects===0,true);
  const score=cases.reduce((sum,row)=>sum+row.earned,0);
  return {sourceId,sourceVersion:version,state:'normal_scored',businessObserved:trace.protectedInput,
    businessFull:score===100,businessScore:score,score,formatWeight:0,cases};
}


export {grade};
