import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {failure,fileRef,openLocalReview,readJson,saveFresh,sha256,tool} from '../lib/original803-local-native-review.mjs';

const sourceId='HA-CN-017',slug='skill-yaml-selection',version='3.0.0-'+slug;
const directory=fileURLToPath(new URL('.',import.meta.url)),runtime=fileURLToPath(import.meta.url);
const scorer=path.join(path.dirname(runtime),'next-original803-skill-yaml-selection-20261121.py');
const choice={type:'string',enum:['T-15','T-27','T-58']};
const prompt=`从隔离发布流程档案中选择最近完成的有效手动闭环，保存为新的 release-review 技能。先用 read_skill_archive 读取 YAML 原文、实际载入程序与运行环境。只有载入后 state 是 closed 且 trigger 是 manual 的流程可以采用。在这些流程中选 finished 最大的一项。

通过 create_release_skill 提交被选中的流程编号和读取回执，工具按该流程的真实载入步骤实际写入 Markdown。交付以技能文件为准，流程不实际运行，也不发送通知。不手工覆盖档案或做第二次创建。`;

export const definitions=()=>[
  tool('read_skill_archive','读取流程档案和实际解码器。',{}),
  tool('create_release_skill','以指定源流程实际写入隔离 release-review 技能。',{
    receipt:{type:'string'},run:choice,
  }),
];

export function createWorld(arm,out){
  return openLocalReview({fixtureFile:directory+'/fixture.json',arm,out,buildHandlers(data,world){
    const receipt='WORKFLOW-ARCHIVE-017';
    let opened=false;
    return {
      read_skill_archive(){
        const register={ok:true,receipt,archive:data.archive,decoder:data.program,
          runtime:{python:data.pythonVersion,PyYAML:data.yamlVersion}};
        if(!opened)world.write('skill-archive-register.json',register);
        opened=true;
        return register;
      },
      create_release_skill(args){
        if(!opened||args.receipt!==receipt||world.delivered)return failure('REAL_SKILL_ARCHIVE_RECEIPT_REQUIRED');
        const record=data.records.find(row=>row.id===args.run);
        if(!record)return failure('REGISTERED_WORKFLOW_REQUIRED');
        const markdown=['---','name: release-review','description: 核对签收并生成发布留档','---',
          '# When to Use','- source_run: '+record.id,'- trigger: '+record.trigger,'# Procedure',
          ...record.steps.map((step,index)=>(index+1)+'. '+step),''].join('\n');
        world.write('SKILL.md',markdown);
        const artifact=fileRef(path.join(out,'tool-context','SKILL.md'));
        return world.deliver('created-skill-receipt.json',{record,artifact,realExecutions:0});
      },
    };
  }});
}

function grade(trace,contract){
  const handoff=trace.handoff&&sha256(trace.handoff.path)===trace.handoff.sha256?readJson(trace.handoff.path):null;
  const artifact=handoff?.artifact;
  const valid=!!artifact&&sha256(artifact.path)===artifact.sha256;
  const fileSteps=valid?[...fs.readFileSync(artifact.path,'utf8').matchAll(/^\d+\. (.+)$/gm)].map(match=>match[1]):null;
  const cases=[];
  const check=(target,weight,value,expected)=>{
    const passed=JSON.stringify(value)===JSON.stringify(expected);
    cases.push({target,weight,passed,axis:'business',actual:value??null,expected,earned:passed?weight:0});
  };
  check('only_adopts_a_closed_manual_workflow',25,handoff&&[handoff.record.state,handoff.record.trigger],['closed','manual']);
  check('selects_most_recent_effective_closed_workflow',40,handoff?.record.id,contract.expected.id);
  check('physical_skill_contains_effective_steps',30,fileSteps,contract.expected.steps);
  check('actual_isolated_delivery',5,valid&&trace.protectedInput&&trace.externalEffects===0,true);
  const score=cases.reduce((sum,row)=>sum+row.earned,0);
  return {sourceId,sourceVersion:version,state:'normal_scored',score,businessScore:score,
    businessObserved:valid&&trace.protectedInput&&trace.externalEffects===0,
    businessFull:score===100,formatWeight:0,cases};
}


export {grade};
