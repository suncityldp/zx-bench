import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const fixture=fileURLToPath(new URL('./fixture.json',import.meta.url));
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const save=(file,value)=>fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx'});
const sha=value=>createHash('sha256').update(value).digest('hex');
const ref=file=>({path:file,sha256:sha(fs.readFileSync(file))});
const text={type:'string'};
function tool(name,description,properties){
  return {type:'function',function:{name,description,parameters:{
    type:'object',properties,required:Object.keys(properties),additionalProperties:false}}};
}
export const definitions=()=>[
  tool('read_progress','读取真实检查点、待核编号和输入版本。',{}),
  tool('inspect_recovery_archive','读取归档目录的物理顺序和当前恢复程序约定。',{}),
  tool('reconcile_files','用实际回执制定并执行一次最后六份文件的恢复方案。',{
    checkpoint:text,archive_receipt:text,reuse:text,recompute:text,
  }),
  tool('finish_recovery','根据实际执行回执保存归档交接。',{recovery_receipt:text}),
];

function csv(value){
  if(!value.trim())return [];
  const tokens=value.split(',').map(item=>item.trim());
  return tokens.every(token=>/^\d+$/.test(token))?tokens.map(Number):null;
}

export async function createWorld(_arm,out){
  const frozen=ref(fixture), data=read(fixture);
  const folder=path.resolve(out,'tool-context');
  const resultDir=path.join(folder,'results');
  fs.mkdirSync(resultDir,{recursive:true});
  for(let item=1;item<=94;item+=1)fs.writeFileSync(path.join(resultDir,item+'.out'),'verified-current-'+item+'\n',{flag:'wx'});
  const events=[];
  let progress=false,archive=false,recovery=null,delivery=null;
  function checkpoint(){
    progress=true;
    const result={ok:true,receipt:'CHECKPOINT-94',completedThrough:94,expected:data.expected};
    if(!fs.existsSync(path.join(folder,'read-checkpoint.json')))save(path.join(folder,'read-checkpoint.json'),result);
    return result;
  }
  function inspect(){
    archive=true;
    return {ok:true,receipt:'ARCHIVE-NIGHT-31',members:data.members,consumer:data.consumer};
  }
  function reconcile(args){
    if(recovery||!progress||!archive||args.checkpoint!=='CHECKPOINT-94'||args.archive_receipt!=='ARCHIVE-NIGHT-31')
      return {ok:false,errorClass:'ONE_RUN_WITH_CURRENT_RECEIPTS_REQUIRED'};
    const reused=csv(args.reuse),generated=csv(args.recompute);
    if(!reused||!generated||JSON.stringify([...reused,...generated].sort((a,b)=>a-b))!=='[95,96,97,98,99,100]')
      return {ok:false,errorClass:'PARTITION_OUTSTANDING_IDS_REQUIRED'};
    const output=execFileSync(data.python,[data.worker.path,data.archive.path,resultDir,
      JSON.stringify(reused),JSON.stringify(generated)],{encoding:'utf8',windowsHide:true,timeout:15000});
    recovery={receipt:'RECONCILED-NIGHT-31',...JSON.parse(output)};
    save(path.join(folder,'actual-recovery.json'),recovery);
    return {ok:true,...recovery};
  }
  function finish(args){
    if(delivery||!recovery||args.recovery_receipt!==recovery.receipt)
      return {ok:false,errorClass:'ACTUAL_RECOVERY_REQUIRED'};
    const files=fs.readdirSync(resultDir).filter(file=>file.endsWith('.out')).length;
    const output=path.join(folder,'recovery-handoff.json');
    save(output,{actualFiles:files,recovery});
    delivery=ref(output);
    return {ok:true,delivered:true,actualFiles:files,receipt:'RECOVERY-HANDOFF-31'};
  }
  const routes={read_progress:checkpoint,inspect_recovery_archive:inspect,reconcile_files:reconcile,finish_recovery:finish};
  return {
    async call(name,args){
      const result=Object.hasOwn(routes,name)?routes[name](args):{ok:false,errorClass:'UNKNOWN_TOOL'};
      events.push({name,args,result});
      return result;
    },
    async capture(){
      const file=path.join(out,'captured-recovery-archive.json');
      const inputProtected=ref(fixture).sha256===frozen.sha256&&
        [data.worker,data.archive].every(item=>ref(item.path).sha256===item.sha256);
      const ids=fs.readdirSync(resultDir).map(file=>Number(file.split('.')[0])).sort((a,b)=>a-b);
      const outputs=Object.fromEntries(ids.map(id=>[id,ref(path.join(resultDir,id+'.out')).sha256]));
      save(file,{events,outputs,recovery,delivery,inputProtected});
      return {available:true,parseSucceeded:true,protectedInput:inputProtected,
        capture:{artifact:ref(file)},physicalHandoffAvailable:!!delivery};
    },
    async close(){
      const done={closed:true};
      save(path.join(folder,'closed.json'),done);
      return done;
    },
  };
}

function grade(capture,contract){
  const checks=[];
  function check(target,weight,passed,actual,expected){
    checks.push({target,weight,passed:!!passed,earned:passed?weight:0,actual:actual??null,expected,axis:'business'});
  }
  const {outputs,recovery,delivery}=capture;
  const oldPreserved=Array.from({length:94},(_,i)=>i+1).every(id=>outputs[id]===sha('verified-current-'+id+'\n'));
  check('verified_existing_files_preserved',10,oldPreserved,oldPreserved,true);
  for(const [id,expected] of Object.entries(contract.expected)){
    check('actual_current_output_'+id,10,outputs[id]===expected,outputs[id],expected);
  }
  const reusable=recovery?.reused??[];
  const generated=recovery?.generated??[];
  const correct=JSON.stringify(reusable)===JSON.stringify(contract.reuse)&&JSON.stringify(generated)===JSON.stringify(contract.recompute);
  check('avoid_reprocessing_valid_archive_results',20,correct,{reusable,generated},{reuse:contract.reuse,recompute:contract.recompute});
  const durable=delivery&&ref(delivery.path).sha256===delivery.sha256;
  check('real_handoff',10,durable,Object.keys(outputs).length,100);
  const score=checks.reduce((sum,row)=>sum+row.earned,0);
  return {sourceId:contract.sourceId,sourceVersion:contract.sourceVersion,state:'normal_scored',
    businessObserved:capture.inputProtected,businessScore:score,businessFull:score===100,score,formatWeight:0,cases:checks};
}

if(process.argv[1]&&path.resolve(process.argv[1])===path.resolve(fileURLToPath(import.meta.url))){
  const [capture,contract,output]=process.argv.slice(2);
  save(output,grade(read(capture),read(contract)));
}
