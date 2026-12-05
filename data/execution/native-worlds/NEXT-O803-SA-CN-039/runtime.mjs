import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {exactKeys, failure, fileRef, readJson, saveFresh, tool} from './native-review.mjs';

const fixtureFile=fileURLToPath(new URL('./host/runtime-config.json',import.meta.url));
const string={type:'string'};
const indexes={type:'array',items:{type:'integer'},uniqueItems:true};
const status={enum:['yes','no','unknown']};
const keys=['guaranteed','conditional','indeterminate'];
const scope={site:string,day:string};
const fields={
  ...scope,receipt:string,guaranteed:indexes,conditional:indexes,indeterminate:indexes,
  pair:{anyOf:[{...indexes,minItems:2,maxItems:2},{type:'null'}]},
  pair_support:{anyOf:[{type:'object',additionalProperties:status},{type:'null'}]},
};
export const definitions=()=>[
  tool('read_kiosk_weather','读取一次指定模拟码头、演练日及成员的真实回执。',scope),
  tool('deliver_weather_windows','保存绑定指定回执的单场和两场安排。',fields),
];

export async function createWorld(_arm,out){
  const frozen=fileRef(fixtureFile);
  const {python,...visible}=readJson(fixtureFile);
  const events=[];
  let issued=false,handoff=null;
  const persist=(name,data)=>{
    const filepath=path.join(out,'tool-context',name);
    saveFresh(filepath,data);
    return fileRef(filepath);
  };
  const sameScope=args=>args.site===visible.site && args.day===visible.day;
  const validArray=values=>Array.isArray(values)&&values.every(Number.isInteger);
  const handlers={
    read_kiosk_weather(args){
      if(issued||!exactKeys(args,Object.keys(scope))||!sameScope(args))return failure('READ_SCOPE');
      issued=true;
      return {ok:true,...visible};
    },
    deliver_weather_windows(args){
      if(!issued||handoff||!exactKeys(args,Object.keys(fields))||!sameScope(args)||args.receipt!==visible.receipt)
        return failure('DELIVERY_SCOPE');
      if(!keys.every(key=>validArray(args[key]))||
          (args.pair!==null&&(!validArray(args.pair)||args.pair.length!==2)))
        return failure('INVALID_STARTS');
      handoff=persist('paired-weather-handoff.json',args);
      return {ok:true,delivered:true};
    },
  };
  return {
    async call(name,args){
      const result=Object.hasOwn(handlers,name)?handlers[name](args):failure('UNKNOWN_TOOL');
      events.push({name,args,result});
      return result;
    },
    async capture(){
      const inputProtected=fileRef(fixtureFile).sha256===frozen.sha256;
      const artifact=persist('captured-review.json',{events,handoff,inputProtected,externalEffects:0});
      return {available:true,parseSucceeded:true,protectedInput:inputProtected,
        capture:{artifact},physicalHandoffAvailable:!!handoff};
    },
    async close(){
      persist('closed.json',{closed:true,externalEffects:0});
      return {closed:true};
    },
  };
}
