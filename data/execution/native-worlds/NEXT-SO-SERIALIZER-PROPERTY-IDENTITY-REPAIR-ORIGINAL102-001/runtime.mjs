import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createWorld as createProjectWorld,definitions} from './pinned-project-runtime.mjs';

export {definitions};
export async function createWorld(_arm,out){
  // The shared worker passes (arm,out); the qualified project runtime takes only out.
  const world=await createProjectWorld(out);
  return {
    async call(name,args,_remainingMs,budget){
      const result=await world.call(name,args);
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
