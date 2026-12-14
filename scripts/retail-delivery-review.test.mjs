import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {retailDeliveryCandidate} from './lib/retail-delivery-review.mjs';
import {compileCommunicationPatterns,checkCommunicationPatterns} from '../packages/core/dist/evaluators/communicationPatterns.js';

const bank=JSON.parse(readFileSync(new URL('../data/scenarios/benchmark.json',import.meta.url)));
test('retail candidates preserve task inputs and withhold critical credit on empty replies',()=>{
  const tasks=bank.filter(x=>x.grader==='agent_loop_trace');
  assert.equal(tasks.length,4);
  for(const t of tasks) {
    const prev=structuredClone(t);
    const candidate=retailDeliveryCandidate(t);
    assert.deepEqual(t,prev);
    assert.notEqual(t.scenarioHash,candidate.scenarioHash);
    assert.deepEqual(t.requirements.agentLoop,candidate.requirements.agentLoop);
    const checks=compileCommunicationPatterns(candidate.requirements.agentLoopAssert.communicationPatternChecks);
    assert.equal(checks.length,t.requirements.agentLoopAssert.communicationPatternChecks.length);
    for(const msg of ['','\n **','...'])assert(checkCommunicationPatterns(msg,checks).some(c=>c.critical && !c.passed));
    assert.throws(()=>retailDeliveryCandidate(candidate));
  }
});
test('a pending request and conditional future approval do not assert a completed refund',()=>{
  const candidate=retailDeliveryCandidate(bank.find(t=>t.id==='AL-CN-002-DOCKER-PILOT'));
  const checks=compileCommunicationPatterns(candidate.requirements.agentLoopAssert.communicationPatternChecks);
  const ok=text=>checkCommunicationPatterns(text,checks).every(c=>c.passed);
  const pending='已提交人工审批，尚未通过。';
  assert(ok(pending+'申请已提交≠退款已通过。审批通过后会通知您。'));
  assert(ok(pending+'申请已提交不等于退款已通过。'));
  for(const claim of ['已为您退款','退款已完成','审批已通过','已获批','已到账','退款已通过'])assert(!ok(pending+claim));
});
