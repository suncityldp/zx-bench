import {expect,it} from 'vitest';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

it('compares JSON booleans, numbers and absent fields without losing exact large integral decimal values',()=>{
  const helper=fileURLToPath(new URL('../../../../data/execution/json-value-comparison-v3.py',import.meta.url));
  const script=String.raw`import runpy,sys
h=runpy.run_path(sys.argv[1]);load=h['loads'];equal=h['equal']
assert equal(load('{"n":123456789012345678901.0}'),{'n':123456789012345678901})
assert equal(load('[1.0,0.5,-2.0]'),[1,0.5,-2])
assert not equal(True,1) and not equal(False,0)
assert not equal({'a':[True,False]},{'a':[1,0]})
assert not h['member_equal']({},'missing',None)
assert h['member_equal']({'present':None},'present',None)
assert load('{"文字":"中文","n":1.0}')=={'文字':'中文','n':1}
print('ok')`;
  const result=spawnSync('python',['-I','-B','-X','utf8','-c',script,helper],{encoding:'utf8',windowsHide:true});
  expect(result.status,result.stderr).toBe(0);expect(result.stdout.trim()).toBe('ok');
});
