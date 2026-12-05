import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const readJson = file => JSON.parse(fs.readFileSync(file,'utf8'));
export const sha256 = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
export const fileRef = file => ({path:file.replaceAll('\\','/'),sha256:sha256(file)});
export function saveFresh(file,value) {
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,typeof value==='string'?value:JSON.stringify(value,null,2)+'\n',{flag:'wx'});
}
export const exactKeys = (obj,keys) => obj && typeof obj==='object' && !Array.isArray(obj)
  && keys.length===Object.keys(obj).length && keys.every(k=>Object.hasOwn(obj,k));
export const fieldsMatch = (obj,wants) => Object.entries(wants).every(([k,v])=>obj[k]===v);
export const failure = errorClass=>({ok:false,errorClass});
export const tool = (name,description,properties)=>({type:'function',function:{
  name,description,parameters:{type:'object',properties,required:Object.keys(properties),additionalProperties:false},
}});

export function openLocalReview({fixtureFile,arm,out,buildHandlers}) {
  const preserved=sha256(fixtureFile);
  const fixture=readJson(fixtureFile)[arm];
  assert(fixture);
  const toolOutput=path.join(out,'tool-context');
  const events=[];
  let handoff=null;
  const write=(name,data)=>saveFresh(path.join(toolOutput,name),data);
  const handlers=buildHandlers(fixture,{
    write,
    deliver(name,data) {
      assert(!handoff);
      write(name,data);
      handoff=fileRef(path.join(toolOutput,name));
      return {ok:true,delivered:true};
    },
    get delivered() {return handoff!==null;},
  });
  return {
    async call(name,args) {
      assert.equal(sha256(fixtureFile),preserved);
      const result=Object.hasOwn(handlers,name)?await handlers[name](args):failure('UNAUTHORIZED_LOCAL_OPERATION');
      events.push({name,args,result});return result;
    },
    async capture() {
      const file=path.join(out,'captured-review.json');
      const protectedInput=sha256(fixtureFile)===preserved;
      saveFresh(file,{arm,events,handoff,protectedInput,externalEffects:0});
      return {available:true,parseSucceeded:true,protectedInput,capture:{artifact:fileRef(file)},physicalHandoffAvailable:!!handoff};
    },
    async close() {
      write('closed.json',{closed:true,actualCalls:events.length,externalEffects:0});
      return {closed:true};
    },
  };
}

