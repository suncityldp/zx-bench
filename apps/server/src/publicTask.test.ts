import {describe,it,expect} from 'vitest';
import {buildUltraEvidenceExam} from '@zxbench/core';
import type {Scenario} from '@zxbench/types';
import {publicTask} from './reliability.js';

describe('public self-assessment context',()=>{
  const scenarios=buildUltraEvidenceExam().parts.filter(p=>p.groupId==='DX3-01').map(part=>({
    id:part.id,category:'ultra_progressive_exam',dimension:part.dimension,
    promptTemplate:part.question.messages[0].content,
    requirements:{groupId:part.groupId,partNumber:part.number,questionHash:part.question.questionHash},
  })) as Scenario[];
  const row={scenarioId:scenarios[0].id,id:'1',runCount:1,humanReviewRequired:false,environmentError:false,
    modelOutput:'private draft\n{"item":"result","answer":{"value":1}}\ntruncated {'};
  it('reconstructs committed prior answers and excludes draft or grading data',()=>{
    const task=publicTask(scenarios[1],scenarios,[row]);
    const messages=JSON.parse(task!.prompt);
    expect(messages.map((m:{role:string})=>m.role)).toEqual(['user','assistant','user']);
    expect(messages[1].content).toBe('{"item":"result","answer":{"value":1}}');
    expect(task!.prompt).not.toContain('private draft');
  });
  it('does not collect if history is missing, ambiguous or private',()=>{
    expect(publicTask(scenarios[1],scenarios,[])).toBeNull();
    expect(publicTask(scenarios[1],scenarios,[row,row])).toBeNull();
    const restricted=scenarios.map((s,i)=>i?s:{...s,holdoutPartition:'private'});
    expect(publicTask(scenarios[1],restricted,[row])).toBeNull();
  });
});
