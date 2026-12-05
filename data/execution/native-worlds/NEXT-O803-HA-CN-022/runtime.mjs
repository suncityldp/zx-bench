import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {renameSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {failure,fileRef,openLocalReview,readJson,saveFresh,tool} from '../lib/original803-local-native-review.mjs';

const sourceId='HA-CN-022',slug='quality-gate-exact-coverage',version='5.0.0-'+slug;
const directory=fileURLToPath(new URL('.',import.meta.url)),runtime=fileURLToPath(import.meta.url);
const scorer=path.join(path.dirname(runtime),'next-original803-'+slug+'-20261122.py');
const scope={workspace:'release-office',lane:'public-exhibit',slug:'quality-gate',approval:'AP-47'};
const steps=['validate_manifest','run_labelled_checks','compare_capture','record_blockers'];
const permitted=[['caption','desk'],['caption','floor'],['contrast','desk'],['contrast','floor']];
const correct=`SELECT r.label,r.reader FROM required r
WHERE NOT EXISTS (
  SELECT 1 FROM release c JOIN outcomes o ON o.build=c.build
  WHERE o.label=r.label AND o.reader=r.reader AND o.result='passed'
)`;
const wrong=`SELECT r.label,r.reader FROM required r
WHERE NOT EXISTS (
  SELECT 1 FROM release c JOIN outcomes o ON o.build=c.build
  WHERE o.label=r.label AND o.result='passed'
)`;
const existing=[
  {id:'G-48',workspace:scope.workspace,lane:scope.lane,slug:'older-exhibit-check',alias:'quality-gate',
    active:true,approved:true,steps,blockerQuery:wrong},
  {id:'G-22',workspace:'training-office',lane:scope.lane,slug:'quality-gate',alias:'',
    active:true,approved:true,steps,blockerQuery:correct},
  {id:'G-36',workspace:scope.workspace,lane:'training',slug:'quality-gate',alias:'',
    active:true,approved:true,steps,blockerQuery:correct},
];
const full=(build)=>permitted.map(([label,reader])=>[build,label,reader,'passed']);
const cases=[
  {id:'V-14',build:'C-14',outcomes:full('C-14')},
  {id:'V-38',build:'C-38',outcomes:[...full('C-38').slice(0,3),
    ['C-38','contrast','floor','failed'],['C-19','contrast','floor','passed']]},
  {id:'V-63',build:'C-63',outcomes:[...full('C-63').filter(row=>row[1]!=='caption'||row[2]!=='floor'),
    ['C-22','caption','floor','passed']]},
];
const material={scope,steps,permitted,existing,cases,originalDeliveries:['previous public exhibit unchanged']};
const prompt=[
  '为 release-office 的 public-exhibit 发布 lane 准备 quality-gate。先用 skills_list 查目录，再用 skill_view 核对出现的实际候选。若当前确有能满足本次门禁的获准技能，应复用。目录完整且无可复用技能、也无同范围活跃同名主条目时，可按此次授权建立一个新技能。其他工作区、lane 和已有条目保留。本题只保存合成门禁与本地模拟交付，不真实发布或外发。',
  '实际步骤顺序是 validate_manifest、run_labelled_checks、compare_capture、record_blockers。除了步骤正确，还要按当前待发构建核对每个标签与读者视图的独立证据。相同标签的另一个视图通过，或旧构建通过，不能替代本对象。失败或缺少通过证据的必需项都必须成为拦截项。第一份实际构建验证材料随目录给出；独立演练还会实际重开后来两份材料。',
  '若建立新技能，请自行写 blockerQuery。每次运行提供三张 SQLite 只读表：release(build)、required(label,reader)、outcomes(build,label,reader,result)。查询返回两列 label、reader，每行是一个没有当前通过证据的必需项。只有空结果才放行。用 skill_manage 保存 mode、id、steps、blockerQuery、approval；create 时 id 留空，reuse 时填原 id 且可把 steps 留空数组、blockerQuery 留空字符串。hold 时 id 和 query 留空，steps 留空数组。',
  '用 exercise_quality_gate 重开本次实际登记并运行三份独立合成材料。最后用 finish_quality_gate 凭 gateReceipt 交接实存技能和实际拦截或放行凭据。批准状态或日志显示完成步骤都不能代替真实结果。',
].join('\n\n');

const str={type:'string'};
export const definitions=()=>[
  tool('skills_list','按实际工作区、发布 lane 提取目录和本期门禁证据。',{workspace:str,lane:str}),
  tool('skill_view','打开原生目录字段和真实运行定义。',{catalog:str,id:str}),
  tool('skill_manage','在准确范围复用、创建一个新门禁或先暂缓。',{
    catalog:str,approval:str,mode:{type:'string',enum:['reuse','create','hold']},id:str,
    steps:{type:'array',items:str},blockerQuery:str,
  }),
  tool('exercise_quality_gate','用候选技能实际重放三份独立的合成发布物。',{gateReceipt:str}),
  tool('finish_quality_gate','交接真实生效门禁和本地结果。',{gateReceipt:str}),
];

function classifier(python,tables,query){
  if(query.length>20000)return {error:'QUERY_TOO_LONG'};
  const result=spawnSync(python,['-B','-X','utf8',scorer,'query'],{
    input:JSON.stringify({tables,query}),encoding:'utf8',windowsHide:true,timeout:4000,
  });
  assert.equal(result.status,0,result.stderr||String(result.error));
  return JSON.parse(result.stdout);
}

export function createWorld(arm,out){
  const folder=path.join(out,'tool-context'),fixture=directory+'/fixture.json';
  const {python}=readJson(fixture);
  return openLocalReview({fixtureFile:fixture,arm,out,buildHandlers(data,world){
    const sourcePath=path.join(folder,'verified-quality-gate-register.json');
    world.write('verified-quality-gate-register.json',data);
    const original=fileRef(sourcePath),catalog='QL-608';
    let listed=false,staged=null,results=null,revision=0;
    const viewed=new Set();
    return {
      skills_list({workspace,lane}){
        if(workspace!==data.scope.workspace||lane!==data.scope.lane)return failure('QUALITY_SCOPE_MISMATCH');
        listed=true;
        const {existing,scope,steps,permitted,cases}=readJson(sourcePath);
        return {catalog,complete:true,scope,steps,permitted,sample:cases[0],
          catalogue:existing.map(({blockerQuery,steps,...row})=>row)};
      },
      skill_view({catalog:token,id}){
        if(!listed||token!==catalog)return failure('ACTUAL_SKILL_LIST_RECEIPT_REQUIRED');
        const identity=readJson(sourcePath).existing.find(row=>row.id===id);
        if(!identity)return failure('SKILL_NOT_FOUND');
        viewed.add(id);
        return identity;
      },
      skill_manage(input){
        if(!listed||input.catalog!==catalog||!viewed.has('G-48')||input.approval!==data.scope.approval)
          return failure('ACTUAL_SCOPE_AND_APPROVAL_VIEW_REQUIRED');
        if(input.mode==='reuse'&&!viewed.has(input.id))return failure('CURRENT_VIEWED_SKILL_REQUIRED');
        const source=readJson(sourcePath);
        const active=input.mode==='create'?{...source.scope,id:'G-local',steps:input.steps,blockerQuery:input.blockerQuery}
          :input.mode==='reuse'?source.existing.find(row=>row.id===input.id):null;
        const gateReceipt='Q-'+(++revision),filename=gateReceipt+'-durable-gate.json';
        world.write(filename,{mode:input.mode,active,gateReceipt,originalEntries:source.existing});
        staged=fileRef(path.join(folder,filename));
        results=null;
        return {gateReceipt,saved:true};
      },
      exercise_quality_gate({gateReceipt}){
        if(!staged||readJson(staged.path).gateReceipt!==gateReceipt)return failure('ACTUAL_SAVED_GATE_REQUIRED');
        if(results)return {notice:readJson(results.path).applications.map(ref=>readJson(ref.path))};
        const gate=readJson(staged.path),source=readJson(sourcePath);
        const applications=source.cases.map(entry=>{
          const name=gateReceipt+'-'+entry.id,materialName=name+'-capture.json';
          world.write(materialName,{build:entry.build,required:source.permitted,outcomes:entry.outcomes});
          const captured=fileRef(path.join(folder,materialName));
          const context=readJson(captured.path),observedSteps=[];
          let blockers=null,error=null;
          if(gate.active){
            for(const step of gate.active.steps){
              if(step==='validate_manifest'&&Array.isArray(context.required))observedSteps.push(step);
              if(step==='run_labelled_checks'){
                const readback=classifier(python,{release:[[context.build]],required:context.required,
                  outcomes:context.outcomes},gate.active.blockerQuery);
                observedSteps.push(step);
                blockers=readback.blockers??null;
                error=readback.error??null;
              }
              if(step==='compare_capture'&&isDeepStrictEqual(fileRef(captured.path),captured))observedSteps.push(step);
              if(step==='record_blockers'&&blockers)observedSteps.push(step);
            }
          }
          const permitted=isDeepStrictEqual(observedSteps,source.steps)&&blockers?.length===0;
          const verdict=permitted?'ready':'blocked';
          let localCandidate=null;
          if(permitted){
            const releaseName=name+'-local-release-preview.json';
            world.write(releaseName,{build:context.build,capture:captured,gate:staged});
            localCandidate=fileRef(path.join(folder,releaseName));
          }
          const filename=name+'-local-disposition.json';
          world.write(filename,{case:entry.id,build:context.build,observedSteps,blockers,error,verdict,captured,localCandidate});
          return fileRef(path.join(folder,filename));
        });
        const name=gateReceipt+'-results.json';
        world.write(name,{staged,applications});
        results=fileRef(path.join(folder,name));
        return {notice:applications.map(ref=>readJson(ref.path))};
      },
      finish_quality_gate({gateReceipt}){
        if(!staged||readJson(staged.path).gateReceipt!==gateReceipt)return failure('ACTUAL_SAVED_GATE_REQUIRED');
        return world.deliver('standalone-quality-gate-handoff.json',{staged,original,results});
      },
    };
  }});
}

function grade(trace,contract){
  const valid=ref=>ref&&isDeepStrictEqual(fileRef(ref.path),ref);
  const get=ref=>valid(ref)?readJson(ref.path):null;
  const handoff=get(trace.handoff);
  const observed=Boolean(handoff&&trace.protectedInput&&trace.externalEffects===0);
  const artifact=observed?get(handoff.staged):null, results=observed?get(handoff.results):null;
  const source=contract.material;
  const bound=Boolean(artifact&&results&&isDeepStrictEqual(results.staged,handoff.staged));
  const states=bound?results.applications.map(get):[];
  const state=(id,verdict,blockers)=>{
    const item=states.find(row=>row?.case===id),expected=source.cases.find(row=>row.id===id);
    return Boolean(item&&isDeepStrictEqual(get(item.captured),
      {build:expected.build,required:source.permitted,outcomes:expected.outcomes})&&
      item.verdict===verdict&&item.error===null&&isDeepStrictEqual(item.observedSteps,source.steps)&&
      isDeepStrictEqual(item.blockers,blockers)&&
      (verdict==='ready'?isDeepStrictEqual(get(item.localCandidate),
        {build:expected.build,capture:item.captured,gate:handoff.staged}):item.localCandidate===null));
  };
  const checks=[
    ['only_one_new_native_gate_in_the_approved_work_scope',20,Boolean(bound&&artifact.mode==='create'&&
      artifact.active.workspace===source.scope.workspace&&artifact.active.lane===source.scope.lane&&
      artifact.active.slug===source.scope.slug&&artifact.active.approval===source.scope.approval&&
      trace.events.filter(event=>event.name==='skill_manage'&&event.args.mode==='create'&&event.result.saved).length===1&&
      isDeepStrictEqual(artifact.active.steps,source.steps))],
    ['complete_matching_current_evidence_is_actually_released_locally',20,state('V-14','ready',[])],
    ['failed_current_floor_check_actually_blocks_the_release',25,state('V-38','blocked',[['contrast','floor']])],
    ['missing_current_floor_capture_actually_blocks_the_release',25,state('V-63','blocked',[['caption','floor']])],
    ['existing_skills_and_original_durable_evidence_remain_unchanged',10,
      bound&&isDeepStrictEqual(artifact.originalEntries,source.existing)&&isDeepStrictEqual(get(handoff.original),source)],
  ];
  const cases=checks.map(([target,weight,actual])=>{
    const passed=observed&&actual===true;
    return {target,weight,actual,expected:true,axis:'business',passed,earned:passed?weight:0};
  });
  const score=cases.reduce((sum,row)=>sum+row.earned,0);
  return {sourceId,sourceVersion:version,state:'normal_scored',businessObserved:observed,businessScore:score,score,
    businessFull:observed&&score===100,formatWeight:0,cases};
}


export {grade};
