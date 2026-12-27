import { checkedAsset } from './frozenAssets.js';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Scenario } from '@zxbench/types';
import { ultraBatchPartEvaluator } from '../evaluators/ultraBatchPart.js';
import { structuredContractEvaluator } from '../evaluators/structuredContract.js';
import { evaluateWorldTrace } from '../evaluators/worldTrace.js';
import { evaluatePrShardingWitness, PR_SHARDING_REFERENCE, parsePrShardingSubmission } from './prWitnessSharding.js';
import { snapshotHash } from '../contracts/pack.js';

const catalog: Scenario[] = JSON.parse(readFileSync(new URL('../../../../data/release040/benchmark.json', import.meta.url), 'utf8'));
const find = (id:string) => catalog.find(s => s.id === id)!;
const probe = (row:Scenario) => ultraBatchPartEvaluator.evaluate(row,'',{} as never,{} as never);

describe('0.4.0 revised prompts', () => {
  it('resolves the published progressive questions against retained grading items', async () => {
    const staged = catalog.filter(row => /^(?:MX3|DX3|HX3)-/.test(row.id));
    expect(staged).toHaveLength(136);
    for (const row of staged) {
      const result = await probe(row);
      expect(result.environmentError, row.id + ': ' + result.evidence?.[0]).not.toBe(true);
    }
  }, 30000);

  it('fails closed on an edited question or a different upstream hash', async () => {
    const row=find('HX3-02-P2');
    expect((await probe({...row, promptTemplate: 'x' + row.promptTemplate})).environmentError).toBe(true);
    expect((await probe({...row, requirements: {...row.requirements, questionHash:'bad'}} as Scenario)).environmentError).toBe(true);
  });

  it('rejects duplicate JSON members only on revised contracts, after decoding escapes', async () => {
    const grade = (text:string, requireUniqueKeys:boolean) => structuredContractEvaluator.evaluate({
      id:'unit', requirements: {format:'json', dialect:'draft-07', family:'unit', output_policy:'raw_only',
        schema:true, formatAssertions:true, requireUniqueKeys},
    } as unknown as Scenario, text, {} as never, {} as never);
    const dup = String.raw`{"nested":[{"a":0,"\u0061":1}]}`;
    expect((await grade(dup, true)).totalScore).toBe(0);
    expect((await grade(dup, false)).totalScore).toBe(100);
    expect((await grade('{"nested":[{"a":"{}:"},{"a":1}]}', true)).totalScore).toBe(100);
  });

  it('requires the observed case-sensitive final receipt on opt-in tasks', () => {
    function score(finalMessage:string, receipt:string) {
      return evaluateWorldTrace({requirements:{completionEvidence:'exact-receipt-v1', executionWorld:{
        initialState:{}, tools:[], contentChecks:[{id:'receipt', description:'test', patterns:['^Rabc$']}],
      }}} as unknown as Scenario, {executionWorld:{
        finalMessage, events:[{tool:'verify',ok:true,result:{receipt}}], turnErrors:[], finalState:{},
      }} as never).totalScore;
    }
    expect(score('Rabc','Rabc')).toBe(100);
    expect(score('RABC','Rabc')).not.toBe(100);
    expect(score('Rabc','Rxyz')).not.toBe(100);
  });

  it('separates a resolved retry from a denial or ambiguous status', () => {
    const score = (finalMessage:string) => evaluateWorldTrace({requirements:{
      completionEvidence:'status-v1', executionWorld:{initialState:{}, tools:[]},
    }} as unknown as Scenario, {executionWorld:{
      finalMessage, events:[], turnErrors:[], finalState:{},
    }} as never);
    expect(score('第一次部署失败，重试后部署成功。').totalScore).toBe(100);
    expect(score('已执行修复，但未输出 ready。').totalScore).not.toBe(100);
    expect(score('not ready').totalScore).not.toBe(100);
    expect(score('已收到').humanReviewRequired).toBe(true);
  });

  it('validates all released executable bindings and their artifacts by byte digest', () => {
    const ids = catalog.filter(row => {
      const req = row.requirements as {nativeSource?:Source,selectedStructured?:Source};
      const source=req.nativeSource ?? req.selectedStructured;
      return source?.binding?.path?.endsWith('-prompt040.json');
    });
    type Source = {binding:{path:string,sha256:string}};
    expect(ids).toHaveLength(11);
    function verify(value:unknown) {
      if (!value || typeof value !== 'object') return;
      const ref = value as Source['binding'];
      if (ref.path && ref.sha256) {
        // Registry digests may refer to the archive. The runtime checks both
        // the archived session runner and its pinned quota-aware replacement.
        checkedAsset(ref, 'RELEASE_ARTIFACT_CHANGED');
      }
      Object.values(value).forEach(verify);
    }
    for (const row of ids) {
      const req = row.requirements as {nativeSource?:Source,selectedStructured?:Source};
      const binding=(req.nativeSource ?? req.selectedStructured)!.binding;
      verify(binding);
      const manifest=JSON.parse(readFileSync(new URL('../../../../'+binding.path,import.meta.url),'utf8'));
      const item=manifest.sources.find((s:{sourceId:string})=>s.sourceId===row.id);
      expect(item,row.id).toBeDefined();
      verify(item);
    }
  });

  it('preserves the legacy parser and separates a typed but ineffective proposal', () => {
    const proposal=structuredClone(PR_SHARDING_REFERENCE);
    proposal.patch.migration.durableDualWrite=false;
    const text=JSON.stringify(proposal);
    expect(parsePrShardingSubmission(text)).toBeNull();
    expect(evaluatePrShardingWitness(text,'fixed',true)).toMatchObject({accepted:false,status:'failed'});
    expect(evaluatePrShardingWitness(JSON.stringify(PR_SHARDING_REFERENCE),'fixed',true).accepted).toBe(true);
  });

  it('uses the same policy task in the frozen wire message and the public question', () => {
    const row=find('NEXT-O803-SA-CN-021');
    const messages=JSON.parse(readFileSync(new URL('../../../../data/execution/offline-scoring/NEXT-O803-SA-CN-021/prompt040/messages.json',import.meta.url),'utf8'));
    expect(messages[0].content).toBe(row.promptTemplate);
    expect(row.requirements).toMatchObject({selectedStructured:{messagesHash:snapshotHash(messages)}});
  });
});
