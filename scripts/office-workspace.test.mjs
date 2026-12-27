import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {historyPolicy,workspaceAction,workspaceTools} from './office-workspace.mts';

test('history is retained by default, explicit opt-out only',()=>{
  assert.equal(historyPolicy([]),'keep_prior_assistant_reasoning');
  assert.equal(historyPolicy(['--keep-prior-tool-reasoning']),historyPolicy([]));
  assert.equal(historyPolicy(['--omit-prior-tool-reasoning']),'omit_prior_assistant_reasoning');
  assert.throws(()=>historyPolicy(['--omit-prior-tool-reasoning','--keep-prior-tool-reasoning']));
});

test('only a single explicit submit_file may seal the requested version',()=>{
  const program='print("draft")\r\n';
  const ref={path:'main.py',sha256:createHash('sha256').update(program).digest('hex')};
  const call=name=>({id:'c1',type:'function',function:{name,arguments:JSON.stringify(ref)}});
  const proof=JSON.stringify({...ref,program});
  const submit=workspaceAction(call('submit_file'),1);
  assert.equal(submit.snapshot(proof).program,program);
  assert.throws(()=>submit.snapshot(JSON.stringify({...ref,program:'changed'})));
  assert.throws(()=>submit.snapshot(JSON.stringify({...ref,program,path:'other.py'})));
  assert.throws(()=>workspaceAction(call('submit_file'),2).snapshot(proof));
  assert.throws(()=>workspaceAction(call('edit_file'),1).snapshot(proof));
  assert.equal(workspaceAction(call('inspect_files'),1),undefined);
  assert.deepEqual(workspaceTools.map(t=>t.function.name),['edit_file','submit_file']);
});
