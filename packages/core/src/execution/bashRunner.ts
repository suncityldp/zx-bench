// ============================================================
// Bash 隐藏测试容器执行（Phase 2）。
// 断言风格：[[ "$(fn ...)" == "expected" ]]，以脚本退出码判定 pass/fail。
// 每条测试独立 bash 进程执行（断言失败 exit 非零）。
// ============================================================

import type { HiddenTestCase } from '@zxbench/types';
import { runInContainer } from './containerRunner.js';
import { completionToken, completed } from './completion.js';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join,resolve,sep} from 'node:path';
import {tmpdir} from 'node:os';

export interface BashFixture {
  /** Versioned full-script fixture: candidate is run by each trusted test, rather than sourced first. */
  wholeScript?: 'backup-script-v1';
  readOnlyBackupTargetCases?:string[];
  /** Versioned provisioning fixture: a real target write fails after any earlier writes. */
  readOnlyProvisionTargetCases?:string[];
  /** 镜像，默认 bash:5 */
  image?: string;
  /** set 选项（如 set -e） */
  setOptions?: string[];
  helpers?: string;
}

export interface BashRunResult {
  compiled: boolean;
  success: boolean;
  stdout: string;
  stderr: string;
  exitCode: number;
  timedOut: boolean;
  durationMs: number;
  tests: { name: string; passed: boolean }[];
}

const BASH_IMAGE = 'bash:5';

export function buildBashHarness(
  sourceCode: string,
  testCases: HiddenTestCase[],
  fixture: BashFixture = {},
): { 'main.sh': string } {
  const setOpts = fixture.setOptions?.length ? fixture.setOptions.map((o) => 'set ' + o).join('\n') : '';
  const parts = ['#!/bin/bash'];
  if (setOpts) parts.push(setOpts);
  parts.push(sourceCode.trim());
  const helpers = (fixture.helpers || '').trim();
  if (helpers) parts.push(helpers);
  parts.push('', ...testCases.map((tc) => tc.testCode.trim()), '');
  return { 'main.sh': parts.join('\n\n') };
}

/** 逐测试独立 bash 进程执行（断言失败 exit 非零） */
export async function runBashTestsInContainer(
  sourceCode: string,
  testCases: HiddenTestCase[],
  fixture: BashFixture = {},
  timeoutMs = 30000,
): Promise<BashRunResult> {
  const image = fixture.image || BASH_IMAGE;
  const tests: { name: string; passed: boolean }[] = [];
  let allStdout = '';
  let allStderr = '';
  let exitCode = 0;
  let timedOut = false;
  let compiled = testCases.length > 0;
  const startedAt = Date.now();

  for (let i = 0; i < testCases.length; i++) {
    const token = completionToken();
    const wholeScript=fixture.wholeScript==='backup-script-v1';
    const harness = buildBashHarness(wholeScript?'':sourceCode, [{ ...testCases[i], testCode: `set -e -o pipefail\n${testCases[i].testCode}\nprintf '\\n${token}\\n'` }], fixture);
    const provisionFault=fixture.readOnlyProvisionTargetCases?.includes(testCases[i].id)===true;
    const blocked=provisionFault||wholeScript&&fixture.readOnlyBackupTargetCases?.includes(testCases[i].id);
    const prefix=provisionFault?'zxbench-provision-fault-':'zxbench-backup-fault-';
    const parent=tmpdir(),fixtureDir=blocked?mkdtempSync(join(parent,prefix)):undefined;
    if(fixtureDir)writeFileSync(join(fixtureDir,'blocked-target'),'old');
    let res;
    try{res = await runInContainer({
      image,
      command: ['bash', '-c', `${wholeScript?'bash -n candidate.sh && ':''}bash -n main.sh && printf '\\n${token}_COMPILED\\n' && bash -e -o pipefail main.sh`],
      files: [{ path: 'main.sh', content: harness['main.sh'] },...(wholeScript?[{path:'candidate.sh',content:sourceCode}]:[])],
      ...(wholeScript||provisionFault?{runAsNonRoot:false}:{}),
      ...(fixtureDir?{mounts:[{src:join(fixtureDir,'blocked-target'),dst:provisionFault?'/provision-target/images/logo.svg':'/backup/a_fail.bak'}]}:{}),
      timeoutMs,
      memoryMb: 128,
      pidsLimit: 64,
    });}finally{
      if(fixtureDir){
        if(!resolve(fixtureDir).startsWith(resolve(parent)+sep+prefix))throw Error('Unexpected Bash fault fixture cleanup path');
        rmSync(fixtureDir,{recursive:true,force:true});
      }
    }
    const didComplete = completed(res.stdout, token);
    compiled = compiled && completed(res.stdout, token + '_COMPILED');
    tests.push({ name: 't' + i, passed: res.exitCode === 0 && !res.timedOut && didComplete });
    if (!didComplete && res.exitCode === 0) allStderr += '\nTEST_EXECUTION_INCOMPLETE: no completion evidence\n';
    allStdout += res.stdout;
    allStderr += res.stderr;
    if (res.exitCode !== 0) exitCode = res.exitCode;
    if (res.timedOut) timedOut = true;
  }

  return {
    compiled,
    success: tests.length > 0 && tests.every((t) => t.passed),
    stdout: allStdout,
    stderr: allStderr,
    exitCode,
    timedOut,
    durationMs: Date.now() - startedAt,
    tests,
  };
}
