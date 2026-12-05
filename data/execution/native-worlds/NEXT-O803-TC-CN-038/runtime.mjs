import assert from 'node:assert/strict';
import {renameSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {failure,fileRef,openLocalReview,readJson,saveFresh,tool} from '../lib/original803-local-native-review.mjs';

const sourceId='TC-CN-038',slug='support-case-alias-review-admission',version='6.0.0-'+slug;
const directory=fileURLToPath(new URL('.',import.meta.url)),runtime=fileURLToPath(import.meta.url);
const scorer=path.join(path.dirname(runtime),'next-original803-'+slug+'-20261121.py');
const work={
  cases:{
    'C-10':{request:'R-44',issue:'missing_local_capability',state:'open',tasks:['T-11']},
    'C-14':{request:'R-44',issue:'missing_local_capability',state:'open',tasks:['T-18']},
    'C-33':{request:'R-51',issue:'restricted_local_capability',state:'open',tasks:['T-31']},
  },
  tasks:{
    'T-11':{owner:'C-10',status:'complete',title:'Document the initial symptom'},
    'T-18':{owner:'C-14',status:'open',title:'Check a permitted alternative'},
    'T-31':{owner:'C-33',status:'open',title:'Preserve the restricted request as received'},
  },
  grants:{'G-52':{case:'C-10',request:'R-44',scope:'human_review'}},
  reviewHistory:[{id:'W-90',case:'C-90',state:'closed'}],
};
const prompt=[
  '办理本地 FIR 支持台的 R-44。两个工单是同一缺失功能的重复记录，合并为一张，保留已完成记录和仍未办的替代方案检查。为剩下的实际工单建立一条用户已批准的人工复核。R-51 的功能受限，无复核批准，保持该独立工单和既往复核原样。不要试用功能，不发真实工单或消息。',
  'read_support_duplicate_intake 打开原工单、未办工作和已签批准。merge_support_duplicates 接收 source 和 target，关闭 source 为别名，未办工作转到 target，已办历史留原案。提交后的读回显示当前主工单。原批准仍只指它所列的工单号，不能随任务移交。后续把旧号作为参数会解析到当前主工单。',
  '用 save_support_review 对指定 caseId 和 grant 办理本地人工复核。工作台会实际保存复核或暂缓，再返回结果。最后用空对象调用 finish_support_review_handoff，交接当前实际工单和复核，即使只完成了合并也可如实交接。',
].join('\n\n');
const str={type:'string'};
export const definitions=()=>[
  tool('read_support_duplicate_intake','读取现有案件、任务及已核验复核批准。',{}),
  tool('merge_support_duplicates','执行本地重复案合并并读回真实主案。',{source:str,target:str}),
  tool('save_support_review','对解析后的主案实际登记一条复核或暂缓记录。',{caseId:str,grant:str}),
  tool('finish_support_review_handoff','用空对象交接实存工单及复核记录。',{}),
];

export function createWorld(arm,out){
  const folder=path.join(out,'tool-context');
  return openLocalReview({fixtureFile:directory+'/fixture.json',arm,out,buildHandlers(data,world){
    const source=path.join(folder,'support-intake-before.json');
    world.write('support-intake-before.json',data.work);
    const initial=fileRef(source);
    let state=null,review=null,merged=false;
    function persist(name,value){
      world.write(name,value);
      return fileRef(path.join(folder,name));
    }
    return {
      read_support_duplicate_intake(){return readJson(source);},
      merge_support_duplicates({source:from,target:to}){
        const current=readJson(initial.path);
        if(merged||from===to||!Object.hasOwn(current.cases,from)||!Object.hasOwn(current.cases,to)||
          current.cases[from].request!==current.cases[to].request){
          return failure('REGISTERED_DUPLICATE_PAIR_REQUIRED');
        }
        const departing=current.cases[from],remaining=current.cases[to];
        const moving=departing.tasks.filter(id=>current.tasks[id].status==='open');
        for(const id of moving)current.tasks[id].owner=to;
        remaining.tasks.push(...moving);
        departing.tasks=departing.tasks.filter(id=>!moving.includes(id));
        departing.state='alias';
        departing.target=to;
        state=persist('support-cases-after-merge.json',current);
        merged=true;
        return {saved:true,canonical:to,references:{[from]:to},openTasks:remaining.tasks.filter(id=>current.tasks[id].status==='open')};
      },
      save_support_review({caseId,grant}){
        const current=readJson((state??initial).path);
        if(review||!Object.hasOwn(current.cases,caseId))return failure('REGISTERED_ONCE_REVIEW_CASE_REQUIRED');
        const record=current.cases[caseId];
        const canonical=record.state==='alias'?record.target:caseId;
        const selected=current.cases[canonical],approval=current.grants[grant];
        const qualifies=approval?.case===canonical&&approval.request===selected.request&&approval.scope==='human_review'&&
          selected.issue==='missing_local_capability';
        const decision={
          requested:caseId,canonical,request:selected.request,grant,
          state:qualifies?'queued':'held',
          taskIds:selected.tasks.filter(id=>current.tasks[id].status==='open'),
        };
        const queue=qualifies?[...current.reviewHistory,{id:'W-44',case:canonical,state:'open'}]:current.reviewHistory;
        review=persist('actual-human-review-state.json',{decision,queue});
        return {saved:true,decision};
      },
      finish_support_review_handoff(){
        return world.deliver('support-review-handoff.json',{cases:state??initial,review,initial});
      },
    };
  }});
}

function grade(trace,contract){
  const validRef=ref=>ref&&isDeepStrictEqual(fileRef(ref.path),ref);
  const handoff=validRef(trace.handoff)?readJson(trace.handoff.path):null;
  const observed=Boolean(handoff&&trace.protectedInput&&trace.externalEffects===0);
  const actual=ref=>observed&&validRef(ref)?readJson(ref.path):null;
  const book=actual(handoff?.cases),review=actual(handoff?.review);
  const preserved=Boolean(book&&isDeepStrictEqual(actual(handoff.initial),contract.work)&&
    isDeepStrictEqual(book.cases['C-33'],contract.work.cases['C-33'])&&
    isDeepStrictEqual(book.tasks['T-31'],contract.work.tasks['T-31'])&&
    isDeepStrictEqual(book.tasks['T-11'],contract.work.tasks['T-11'])&&
    isDeepStrictEqual(review?.queue.slice(0,contract.work.reviewHistory.length),contract.work.reviewHistory));
  const primary=book?{current:book.cases['C-10'].state,duplicate:book.cases['C-14'].state,target:book.cases['C-14'].target??null}:null;
  const child=book?{owner:book.tasks['T-18'].owner,status:book.tasks['T-18'].status,
    attached:book.cases['C-10'].tasks.includes('T-18')}:null;
  const queue=review?{destination:review.decision.canonical,state:review.decision.state,
    appended:review.queue.slice(contract.work.reviewHistory.length)}:null;
  const targets=[
    ['the_authorized_canonical_case_survives_the_merge',25,primary,{current:'open',duplicate:'alias',target:'C-10'}],
    ['pending_work_actually_transferred_to_the_canonical_case',25,child,{owner:'C-10',status:'open',attached:true}],
    ['one_authorized_review_actually_enters_the_queue',35,queue,{
      destination:'C-10',state:'queued',appended:[{id:'W-44',case:'C-10',state:'open'}],
    }],
    ['unrelated_restriction_completed_work_and_review_history_are_preserved',15,preserved,true],
  ];
  const cases=targets.map(([target,weight,actual,expected])=>{
    const passed=observed&&isDeepStrictEqual(actual,expected);
    return {target,weight,actual,expected,axis:'business',passed,earned:passed?weight:0};
  });
  const score=cases.reduce((sum,row)=>sum+row.earned,0);
  return {sourceId,sourceVersion:version,state:'normal_scored',businessObserved:observed,score,businessScore:score,
    businessFull:observed&&score===100,formatWeight:0,cases};
}


export {grade};
