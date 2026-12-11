import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
describe('receipt JSON type correctness', () => {
  it('distinguishes nested booleans and numbers while preserving JSON numeric equivalence', () => {
    const code = `import importlib.util, json
from pathlib import Path
spec=importlib.util.spec_from_file_location('grader',Path('data/execution/receipt-scoring/score-v2.py'))
g=importlib.util.module_from_spec(spec);spec.loader.exec_module(g)
assert not g.json_equal(True,1)
assert not g.json_equal(0,False)
assert not g.json_equal({'x':[True]}, {'x':[1]})
assert not g.json_equal({'x':[0]}, {'x':[False]})
assert g.json_equal({'x':[1,0,None]}, {'x':[1.0,0.0,None]})
assert not g.json_equal({'x':'1'}, {'x':1})
assert g.grade({'expected':{'x':True},'sourceId':'test','sourceVersion':'v2'},'{}')['score'] is None
assert g.grade({'expected':{'x':True},'sourceId':'test','sourceVersion':'v2'},'{"x":1}')['score']==0
print('ok')`;
    const result = spawnSync('python', ['-I','-B','-c',code], {cwd:root,encoding:'utf8'});
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe('ok');
  });
  it('retains the original scorer as a frozen historical artifact', () => {
    expect(readFileSync(root+'data/execution/receipt-scoring/score.py','utf8')).toContain('answer[name] == gold');
  });
});
