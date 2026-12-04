import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { createGoEpisodeReport } from '../packages/core/dist/index.js';

/** Cooperative writer claims survive a crash; dead local claims are ignored without deleting another writer's lock. */
export async function openGoEpisodeJournal(directory,{resume=false,validate=createGoEpisodeReport}={}){
  directory=path.resolve(directory);
  if(resume){const stat=await fs.lstat(directory);if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Journal must be a real directory');}
  else {await fs.mkdir(path.dirname(directory),{recursive:true});await fs.mkdir(directory);}
  const claimName=`writer-${process.pid}-${randomUUID()}.lock`,claimPath=path.join(directory,claimName);
  let claimOwned=false,closed=false;const events=[];
  try {
    const handle=await fs.open(claimPath,'wx');claimOwned=true;
    try{await handle.writeFile(JSON.stringify({pid:process.pid,host:os.hostname(),token:claimName}));await handle.sync();}finally{await handle.close();}
    for(const name of await fs.readdir(directory)){
      if(name===claimName||!/^writer-\d+-[a-f0-9-]+\.lock$/.test(name))continue;
      const stat=await fs.lstat(path.join(directory,name));if(!stat.isFile()||stat.isSymbolicLink())throw Error('Invalid writer claim');
      const lock=JSON.parse(await fs.readFile(path.join(directory,name),'utf8'));
      if(lock.host!==os.hostname()||!Number.isSafeInteger(lock.pid)||lock.pid<1||lock.token!==name)throw Error('Unverifiable writer claim');
      let alive=true;try{process.kill(lock.pid,0);}catch(error){if(error.code==='ESRCH')alive=false;else throw error;}
      if(alive)throw Error('Episode journal has an active writer');
    }
    const inventory=await fs.readdir(directory);
    if(inventory.some(name=>name.startsWith('event-')&&!/^event-\d{6}\.json$/.test(name)))throw Error('Invalid journal entry name');
    const names=inventory.filter(name=>/^event-\d{6}\.json$/.test(name)).sort();
    for(const [i,name] of names.entries()){
      if(name!==`event-${String(i).padStart(6,'0')}.json`)throw Error('Journal sequence gap');
      const entry=path.join(directory,name),stat=await fs.lstat(entry);if(!stat.isFile()||stat.isSymbolicLink())throw Error('Invalid journal entry');
      events.push(JSON.parse(await fs.readFile(entry,'utf8')));
    }
    if(resume&&!events.length)throw Error('No committed manifest to resume');
    if(events.length)validate(events);
    return {
      directory,events:structuredClone(events),
      append:async(event)=>{
        if(closed||event.sequence!==events.length)throw Error('Closed journal or wrong event sequence');
        // Full validation is authoritative before making a new entry visible.
        validate([...events,event]);
        const target=path.join(directory,`event-${String(event.sequence).padStart(6,'0')}.json`);
        const temporary=path.join(directory,`.pending-${randomUUID()}.json`);
        const output=await fs.open(temporary,'wx');
        try{await output.writeFile(JSON.stringify(event,null,2)+'\n');await output.sync();}finally{await output.close();}
        // link is atomic and refuses an existing target; rename alone can overwrite on some platforms.
        await fs.link(temporary,target);events.push(structuredClone(event));await fs.unlink(temporary);
      },
      close:async()=>{if(closed)return;closed=true;await fs.unlink(claimPath);claimOwned=false;},
    };
  }catch(error){if(claimOwned)await fs.unlink(claimPath);throw error;}
}
