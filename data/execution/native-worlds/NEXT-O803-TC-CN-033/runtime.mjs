import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const fixtureFile=fileURLToPath(new URL('./host/runtime-config.json',import.meta.url));
const ref=file=>({path:file.replaceAll('\\','/'),sha256:createHash('sha256').update(fs.readFileSync(file)).digest('hex')});
const string={type:'string'}, nullable={type:['string','null']}, array={type:'array',items:string};
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const tool=(name,description,properties)=>({type:'function',function:{name,description,
  parameters:{type:'object',properties,required:Object.keys(properties),additionalProperties:false}}});
const bad=errorClass=>({ok:false,errorClass});
export const definitions=()=>[
  tool('read_guidance_envelope','读取模拟申请路线的兼容档案与已授权探针。',{ticket:string}),
  tool('register_guidance_plan','登记以首次返回值分支的审查计划和每个终点的路线预测。',{
    envelope_receipt:string,first:string,second:{type:'object',additionalProperties:nullable},
    predictions:{type:'object',additionalProperties:array}}),
  tool('read_route_certificate','按已登记计划读取一次不可预测的模拟核验回执。',{
    plan_receipt:string,prior_receipt:nullable,probe:string}),
  tool('finish_route_guidance','落盘与实际回执一致的正式路线指导。',{
    envelope_receipt:string,plan_receipt:string,certificate_receipts:array,possible_pairs:array,
    decisive:{type:'object',properties:{A:nullable,B:nullable},required:['A','B'],additionalProperties:false}}),
];

export async function createWorld(_arm,out){
  const f=JSON.parse(fs.readFileSync(fixtureFile,'utf8')), frozen=ref(fixtureFile);
  const dir=path.join(out,'tool-context');
  fs.mkdirSync(dir,{recursive:true});
  function persist(name,data){
    const filename=path.join(dir,name);
    fs.writeFileSync(filename,JSON.stringify(data,null,2)+'\n',{flag:'wx'});
    return ref(filename);
  }
  const events=[], issued=[];
  let listed=false, registered=null, handoff=null;
  function planValid(args){
    if(!listed||registered||args.envelope_receipt!==f.envelope||!Object.hasOwn(f.probes,args.first)
       ||!object(args.second)||!object(args.predictions))return false;
    const values=new Set(f.profiles.map(row=>String(row.signals[args.first])));
    if(Object.keys(args.second).length!==values.size||
       ![...values].every(value=>Object.hasOwn(args.second,value)))return false;
    return Object.values(args.second).every(probe=>probe===null||
      (Object.hasOwn(f.probes,probe)&&probe!==args.first&&f.probes[args.first]+f.probes[probe]<=f.budget));
  }
  const handlers={
    read_guidance_envelope(args){
      if(args.ticket!==f.ticket)return bad('WRONG_TICKET');
      listed=true;
      return {ok:true,envelope_receipt:f.envelope,probes:f.probes,budget:f.budget,pairs:f.pairs,profiles:f.profiles};
    },
    register_guidance_plan(args){
      if(!planValid(args))return bad('PLAN_SCOPE');
      registered=args;
      persist('guidance-plan.json',args);
      return {ok:true,plan_receipt:f.plan};
    },
    read_route_certificate(args){
      if(!registered||args.plan_receipt!==f.plan||issued.length>=2)return bad('PROBE_SCOPE');
      const prior=issued.at(-1)??null;
      const required=prior?registered.second[String(prior.value)]:registered.first;
      if(!required||required!==args.probe||args.prior_receipt!==(prior?.receipt??null))return bad('PROBE_ORDER');
      const row=f.profiles.find(row=>row.id===f.liveProfile);
      const result={ok:true,probe:required,value:row.signals[required],receipt:f.certificates[issued.length]};
      issued.push(result);
      return result;
    },
    finish_route_guidance(args){
      if(!registered||handoff||!issued.length||(issued.length===1&&registered.second[String(issued[0].value)]!==null)
         ||args.envelope_receipt!==f.envelope||args.plan_receipt!==f.plan||
         JSON.stringify(args.certificate_receipts)!==JSON.stringify(issued.map(row=>row.receipt)))
        return bad('BOUND_CERTIFICATES_REQUIRED');
      handoff=persist('route-attestation-handoff.json',args);
      return {ok:true,delivered:true};
    }
  };
  return {
    async call(name,args){
      const result=Object.hasOwn(handlers,name)?handlers[name](args):bad('UNKNOWN_TOOL');
      events.push({name,args,result});
      return result;
    },
    async capture(){
      const inputProtected=ref(fixtureFile).sha256===frozen.sha256;
      const artifact=persist('captured-review.json',{events,issued,registered,handoff,inputProtected,externalEffects:0});
      return {available:true,parseSucceeded:true,protectedInput:inputProtected,capture:{artifact},physicalHandoffAvailable:!!handoff};
    },
    async close(){
      persist('closed.json',{closed:true,externalEffects:0});
      return {closed:true};
    }
  };
}
