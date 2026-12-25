import fs from 'node:fs';
import {afterEach,expect,it,vi} from 'vitest';
import type {Scenario} from '@zxbench/types';
import {hashScenarioShort} from '@zxbench/core';
import {verifyReleasedExecutionQualifications} from './executionQualification.js';

function cliRows(folder:string):Scenario[]{
  const all:Scenario[]=JSON.parse(fs.readFileSync(new URL(`../../../data/${folder}/benchmark.json`,import.meta.url),'utf8'));
  return all.filter(s=>s.graderVersion==='cli_command_v10');
}
const primary=cliRows('scenarios'),edition=cliRows('release040');
const private040=edition.find(s=>(s.requirements as {executionImage?:string}).executionImage==='zxbench/cli-alpine-bash:audit-v1')!;

afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();});

it('checks both catalogues independently even when task IDs overlap',()=>{
  vi.stubEnv('ZXBENCH_EDITION','');
  expect(primary).toHaveLength(54);
  expect(edition).toHaveLength(54);
  for(const s of [...primary,...edition])expect(hashScenarioShort(s)).toBe(s.scenarioHash);
  const receipts=JSON.parse(fs.readFileSync(new URL('../../../data/execution/qualified-quota-v10.json',import.meta.url),'utf8'));
  expect(primary.filter(s=>receipts[s.scenarioHash])).toHaveLength(50);
  expect(edition.filter(s=>receipts[s.scenarioHash])).toHaveLength(26);
  verifyReleasedExecutionQualifications(primary);
  expect(()=>verifyReleasedExecutionQualifications([private040])).toThrow('EXECUTION_QUALIFICATION_STALE');
  vi.stubEnv('ZXBENCH_EDITION','040');
  verifyReleasedExecutionQualifications(edition);
  const stale={...primary[0],scenarioHash:'0000000000000000'};
  expect(()=>verifyReleasedExecutionQualifications([private040,stale])).toThrow('EXECUTION_QUALIFICATION_STALE');
});

it.each(['packages/core/dist/execution/sessionRunner.js','data/execution/offline-scoring/execution/sessionRunner.js',
  'data/execution/qualified-release-cli-v10/shellLoop.js','packages/core/dist/execution/filesystemAudit.js'])(
  'rejects drift in %s even if the other build is intact',file=>{
    vi.stubEnv('ZXBENCH_EDITION','040');
    const read=fs.readFileSync;
    vi.spyOn(fs,'readFileSync').mockImplementation(((path:Parameters<typeof read>[0],opts:Parameters<typeof read>[1])=>{
      if(String(path).replaceAll('\\','/').endsWith(file))return 'changed';
      return read(path,opts);
    }) as typeof read);
    expect(()=>verifyReleasedExecutionQualifications([private040])).toThrow('EXECUTION_QUALIFICATION_STALE');
    const pending=primary.find(s=>s.id==='CLI-CN-029-DOCKER')!;
    expect(()=>verifyReleasedExecutionQualifications([pending])).toThrow('EXECUTION_QUALIFICATION_STALE');
    if(file.startsWith('packages/')){
      expect(()=>verifyReleasedExecutionQualifications([primary[0]])).toThrow('EXECUTION_QUALIFICATION_STALE');
    }else verifyReleasedExecutionQualifications([primary[0]]);
  });
