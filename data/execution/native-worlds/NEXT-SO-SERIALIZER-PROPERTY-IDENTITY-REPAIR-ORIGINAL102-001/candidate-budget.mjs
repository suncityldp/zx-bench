import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {execute} from './pinned-session.mjs';
import {createWorld as createProjectWorld,save} from './pinned-project-runtime.mjs';


export async function createWorld(_arm,out,_limitMs,programTimeout){
  // The shared worker passes (arm,out); the qualified project runtime takes only out.
  const world=await createProjectWorld(out);
  const s=world.session;
  let ordinal=0;
  return {
    async call(name,args,_remainingMs,budget){
      assert.equal(name, 'run_js'); assert.equal(typeof args.code, 'string');
      const left = budget.deadlineAt - Date.now();
      if (left <= 0) throw Error('QUALIFIED_NATIVE_TRAJECTORY_TIME_LIMIT');
      const i = ++ordinal, fileName = 'tool-program-' + i + '.txt';
      fs.writeFileSync(s.workspaceRoot + '/' + fileName, args.code, { flag: 'wx' });
      save(out + '/tool-' + i + '.request.json', { tool: name, args, at: new Date().toISOString(), remainingMs: left });
      const loader = "const Module=require('module'),fs=require('fs');process.chdir('/workspace');const m=new Module('/workspace/.trusted-program.cjs');m.filename='/workspace/.trusted-program.cjs';m.paths=Module._nodeModulePaths('/workspace');m._compile(fs.readFileSync('/seed/" + fileName + "','utf8'),m.filename);";
      const result = await execute(s.containerName, ['node', '-e', loader], programTimeout(budget.deadlineAt));
      save(out + '/tool-' + i + '.result.json', result);
      return {...result,executionBudget:{remainingAssistantReplies:budget.remainingReplies,
        trajectoryMillisecondsRemaining:Math.max(0,budget.deadlineAt-Date.now())}};
    },
    async capture(){
      const original=await world.capture();
      const file=path.join(out,'captured-project.json');
      fs.writeFileSync(file,JSON.stringify(original,null,2)+'\n',{flag:'wx'});
      return {available:original.available,parseSucceeded:original.parseSucceeded,
        protectedInput:original.protectedInput,state:original.state,error:original.error??null,
        capture:{artifact:{path:file,sha256:createHash('sha256').update(fs.readFileSync(file)).digest('hex')},
          original:original.capture}};
    },
    close:()=>world.close(),
  };
}
