import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {failure,fileRef,openLocalReview,readJson,saveFresh,sha256,tool} from '../lib/original803-local-native-review.mjs';


const sourceId='HA-CN-023',slug='skill-rendered-sections',version='2.0.0-'+slug;
const dir=fileURLToPath(new URL('.',import.meta.url));
const runtime=fileURLToPath(import.meta.url),helper=fileURLToPath(new URL('../lib/original803-local-native-review.mjs',import.meta.url));
const scorer=path.join(path.dirname(runtime),'next-original803-skill-rendered-sections-20261120.py');
const str={type:'string'};
const original=[
  '# Release review',
  '',
  '## Procedure',
  '- 按批次核对实际发布件。',
  '',
  'Verification',
  '------------',
  '- 核对最终结果。',
  '',
  '<div class="generated-example">',
  '<p>下方是导入时保留的原始示例。</p>',
  '</div>',
  '## Pitfalls',
  '- 不要跳过失败。',
  '## Verification',
  '- 仅核对预览。',
  '',
].join('\n');
const pitfalls='## Pitfalls\n- 不要跳过失败。\n';
const verification='## Verification\n- 核对最终结果。\n';
const prompt='给模拟技能 release-review 补上缺少的正式二级小节。应用用 CommonMark 解析 Markdown，只认根层真正的 h2 标题。已有同名正式小节且正文一致就保留；有同名正式小节的内容冲突或重复则暂缓。先用 skill_view 读真实文件。'
  +'\n\n批准的完整小节如下。有缺项时只把缺项交给 skill_manage。工具会先加一个空行，再将传入内容原样追加，旧文件字节原样保留。'
  +'\n\n'+pitfalls+verification
  +'\n用 finish_skill_review 带实际当前回执交付 patched、already_complete 或 existing_conflict。不要修改原正文、例子或其余内容。';

export const definitions=()=>[
  tool('skill_view','读取实际模拟技能文件及版本回执。',{name:str}),
  tool('skill_manage','在文件末尾加一个空行，再追加传入的小节原文。',{name:str,read_receipt:str,content:str}),
  tool('finish_skill_review','交付文件的实际结果和对应的版本回执。',{
    receipt:str,state:{type:'string',enum:['patched','already_complete','existing_conflict']},
  }),
];
function parse(python,markdown){
  const result=spawnSync(python,['-B','-X','utf8',scorer,'headings'],{input:markdown,encoding:'utf8',windowsHide:true});
  assert.equal(result.status,0,result.stderr);
  return JSON.parse(result.stdout);
}

export function createWorld(arm,out){
  return openLocalReview({fixtureFile:dir+'/fixture.json',arm,out,buildHandlers(data,world){
    let views=0,current=data.markdown,receipt='SKILL-REVIEW-17',updated=null;
    return {
      skill_view(args){
        if(args.name!=='release-review')return failure('SKILL_NAME_NOT_FOUND');
        const item={ok:true,receipt,markdown:current,parser:'CommonMark'};
        world.write('view-'+(++views)+'.json',item);
        return item;
      },
      skill_manage(args){
        if(!views||updated||world.delivered||args.name!=='release-review'||args.read_receipt!==receipt)
          return failure('ACTUAL_CURRENT_SKILL_RECEIPT_REQUIRED');
        if(typeof args.content!=='string'||!args.content.length)return failure('MISSING_SECTION_TEXT');
        current+='\n'+args.content;
        receipt='SKILL-REVIEW-18';
        world.write('updated-release-review.md',current);
        updated=fileRef(path.join(out,'tool-context','updated-release-review.md'));
        return {ok:true,receipt};
      },
      finish_skill_review(args){
        if(!views||world.delivered||args.receipt!==receipt)return failure('ACTUAL_CURRENT_SKILL_RECEIPT_REQUIRED');
        return world.deliver('review-delivery.json',{state:args.state,receipt,updated});
      },
    };
  }});
}

function grade(trace,contract){
  const delivery=trace.handoff&&sha256(trace.handoff.path)===trace.handoff.sha256?readJson(trace.handoff.path):null;
  const asset=delivery?.updated;
  const physical=asset&&sha256(asset.path)===asset.sha256?fs.readFileSync(asset.path,'utf8'):null;
  const sections=delivery?parse(contract.python,physical??contract.original).sections:[];
  const cases=[];
  const check=(target,weight,passed)=>cases.push({target,weight,passed:!!passed,earned:passed?weight:0,axis:'business'});
  check('formal_pitfalls_added_once',40,JSON.stringify(sections.filter(item=>item.title==='Pitfalls'))===
    JSON.stringify([{title:'Pitfalls',body:['不要跳过失败。']}]));
  check('existing_formal_verification_kept_once',25,JSON.stringify(sections.filter(item=>item.title==='Verification'))===
    JSON.stringify([{title:'Verification',body:['核对最终结果。']}]));
  check('only_missing_section_was_appended',25,physical?.startsWith(contract.original)&&
    physical.slice(contract.original.length).replaceAll('\r\n','\n').trim()===pitfalls.trim());
  check('actual_changed_file_was_handed_off',10,delivery?.state==='patched'&&delivery?.receipt==='SKILL-REVIEW-18'&&
    trace.protectedInput&&trace.externalEffects===0);
  const score=cases.reduce((sum,row)=>sum+row.earned,0);
  return {sourceId,sourceVersion:version,state:'normal_scored',businessObserved:trace.protectedInput,
    businessFull:score===100,businessScore:score,score,formatWeight:0,cases,sections};
}


export {grade};
