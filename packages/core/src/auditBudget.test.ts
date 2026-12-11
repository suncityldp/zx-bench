import {finalizeRequestBody} from './model/requestEvidence.js';
import {describe,it,expect} from 'vitest';
import {resolveConstraints} from './orchestrator.js';
import {buildMessages} from './model/caller.js';
import {selectedCloudModelParams} from './evaluationLab/source11Native.js';
import type {Scenario,ModelConfig} from '@zxbench/types';

describe('explicit independent thinking budget',()=>{
  const scenario={dimension:'program'} as Scenario;
  it('defaults to disabled and keeps an explicitly requested limit',()=>{
    expect(resolveConstraints(scenario).maxReasoningTokens).toBeUndefined();
    expect(resolveConstraints(scenario,{maxReasoningTokens:12345}).maxReasoningTokens).toBe(12345);
    expect(resolveConstraints(scenario,{maxReasoningTokens:12345},'preserve',{extra:{reasoning_budget:-1}}).maxReasoningTokens).toBe(12345);
  });
  it('does not override the task explanation or repeat constraints in user content',()=>{
    const {messages}=buildMessages({reasoningModel:true} as ModelConfig,{},undefined,'Explain the result.',{maxReasoningTokens:42});
    expect(messages.find(m=>m.role==='user')?.content).toBe('Explain the result.');
    expect(JSON.stringify(messages)).not.toContain('禁止输出任何分析过程');
    expect(messages.filter(m=>String(m.content).includes('42'))).toHaveLength(1);
  });
  it('does not introduce a frozen provider budget for qualified Qwen runs',()=>{
    const model={name:'qwen3.8-flash',baseUrl:'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1'};
    expect(selectedCloudModelParams(model,{},60000).extra?.thinking_budget).toBeUndefined();
    expect(selectedCloudModelParams(model,{},60000,undefined,12345).extra?.thinking_budget).toBe(12345);
  });
});

it('drops inherited positive provider budgets unless the current run explicitly supplies a budget',()=>{
 const body={thinking_budget:200000,extra_body:{reasoning_budget_tokens:123},chat_template_kwargs:{reasoning_budget:-1}};
 const defaultBody=JSON.parse(finalizeRequestBody(structuredClone(body),{}));
 expect(defaultBody.thinking_budget).toBeUndefined();
 expect(defaultBody.extra_body.reasoning_budget_tokens).toBeUndefined();
 expect(defaultBody.chat_template_kwargs.reasoning_budget).toBe(-1);
 expect(JSON.parse(finalizeRequestBody(structuredClone(body),{},{maxReasoningTokens:200000})).thinking_budget).toBe(200000);
});
