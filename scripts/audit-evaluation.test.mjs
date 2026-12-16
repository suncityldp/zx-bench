import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compareConfidence} from './paired-confidence.mjs';
import {reviewedBounds} from './audit-evaluation.mjs';

test('a bounded review retains its range, answer identity and source',()=>{
  const row={scenarioId:'x',resultId:'r',answerSha256:'a'.repeat(64),measured:false};
  const review={kind:'range',originalAnswerSha256:row.answerSha256,reviewer:'verifier-v1',
    basis:'pending',evidenceSha256:'b'.repeat(64),low:80,high:92};
  assert.deepEqual(reviewedBounds(row),[0,100]);
  assert.deepEqual(reviewedBounds(row,review),[80,92]);
  assert.deepEqual(reviewedBounds(row,{...review,kind:'offline_regrade',score:0}),[0,0]);
  assert.throws(()=>reviewedBounds(row,{...review,originalAnswerSha256:'different'}));
  assert.throws(()=>reviewedBounds(row,{...review,kind:'new_answer',score:91}));
});

test('same paired draws across input orders, preserving .6 and .8 boundaries and missing labels',()=>{
  const rows=['A','B'].flatMap(model=>[0,.2,.4,.6,.8,1].map((p,i)=>({
    scenarioId:String(i),motherId:String(i>>1),model,p,fullMarks:model==='A',fullSuccess:i?null:false})));
  const run=sample=>compareConfidence(sample,'fullMarks',{repetitions:100});
  const result=run(rows);
  assert.deepEqual(result.models.A.bins.map(b=>b.count),[1,1,1,1,2]);
  assert.equal(result.families,3);
  assert.deepEqual(result,run(rows.reverse()));
  assert.equal(compareConfidence(rows,'fullSuccess').common,1);
  assert.equal(run(rows.slice(1)).excluded,1);
  assert.throws(()=>run([...rows,rows[0]]));
});
