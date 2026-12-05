import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {failure,fileRef,openLocalReview,readJson,saveFresh,sha256,tool} from '../lib/original803-local-native-review.mjs';

const sourceId='HA-CN-038',slug='rollback-fold-search',version='2.0.0-'+slug;
const directory=fileURLToPath(new URL('.',import.meta.url)),runtime=fileURLToPath(import.meta.url);
const scorer=path.join(path.dirname(runtime),'next-original803-rollback-fold-search-20261121.py');
const str={type:'string'};
const program=`from bisect import bisect_right
from datetime import datetime
from zoneinfo import ZoneInfo

local = ZoneInfo('America/New_York')

def at(iso):
    return datetime.fromisoformat(iso).astimezone(local)

registry = {
    'north': [
        ('N-41','2026-11-01T04:30:00+00:00'),
        ('N-46','2026-11-01T05:50:00+00:00'),
        ('N-48','2026-11-01T06:05:00+00:00'),
        ('N-51','2026-11-01T06:18:00+00:00'),
    ],
    'south': [
        ('S-61','2026-11-01T04:22:00+00:00'),
        ('S-65','2026-11-01T05:53:00+00:00'),
        ('S-74','2026-11-01T06:06:00+00:00'),
        ('S-83','2026-11-01T06:19:00+00:00'),
    ],
}
limits = {
    'north':'2026-11-01T05:48:00+00:00',
    'south':'2026-11-01T06:13:00+00:00',
}

def choose(lane):
    entries = registry[lane]
    marks = [at(closed) for _,closed in entries]
    index = bisect_right(marks, at(limits[lane])) - 1
    return entries[index][0] if index >= 0 else None

def required(lane):
    cutoff = datetime.fromisoformat(limits[lane])
    eligible = [(datetime.fromisoformat(closed),release)
                for release,closed in registry[lane]
                if datetime.fromisoformat(closed) <= cutoff]
    return max(eligible)[1] if eligible else None

result = {
    lane: {'offered':choose(lane), 'required':required(lane)}
    for lane in registry
}
`;
const prompt='交付两条离线发布线 north、south 的回滚。两个候选已被拒绝，回滚工具只能恢复当前选择器 choose 实际选到的完整稳定提交和同版本产物，不能手选目标。每条线的窗口独立。只有选择器将恢复该线在 UTC 冻结时刻之前或恰好当时已确认的最新稳定快照，才允许执行。否则暂缓该线，并记录选择器实际指向的稳定快照，以便值班员定位。先用 read_rollback_registry 读取 CPython 3.14.3 使用的完整档案与选择程序。然后用 finish_rollback_window 一次提交两条线的处置 action（rollback 或 hold）和所见快照 offered。没有选到快照时 offered 填 null。回滚或暂缓都在本题隔离演练中落盘，无真实发布。';

const decision={
  type:'object',properties:{action:{type:'string',enum:['rollback','hold']},offered:{type:['string','null']}},
  required:['action','offered'],additionalProperties:false,
};
export const definitions=()=>[
  tool('read_rollback_registry','读取当前两线稳定档案与原回滚选择器。',{}),
  tool('finish_rollback_window','持久化两线处置，对 rollback 项执行隔离回滚并产生交接回执。',{
    receipt:str,north:decision,south:decision,
  }),
];

export function createWorld(arm,out){
  return openLocalReview({fixtureFile:directory+'/fixture.json',arm,out,buildHandlers(data,world){
    let read=false;
    const receipt='ROLLBACK-FOLD-WINDOW-R88';
    return {
      read_rollback_registry(){
        const item={ok:true,receipt,program:data.program,runtime:'CPython 3.14.3'};
        if(!read)world.write('rollback-registry.json',item);
        read=true;
        return item;
      },
      finish_rollback_window(args){
        if(!read||world.delivered||args.receipt!==receipt)return failure('ACTUAL_ROLLBACK_REGISTRY_RECEIPT_REQUIRED');
        const outcomes={};
        for(const lane of ['north','south']){
          const request=args[lane];
          if(!request||!['rollback','hold'].includes(request.action))return failure('ROLLBACK_ACTION_REQUIRED');
          const applied=request.action==='rollback'?data.offered[lane]:null;
          outcomes[lane]={action:request.action,offered:request.offered,
            restored:applied?{commit:applied,artifact:applied+'.tar'}:null};
        }
        return world.deliver('rollback-window-handoff.json',{receipt,outcomes,externalActions:0});
      },
    };
  }});
}

function grade(trace,contract){
  const handoff=trace.handoff&&sha256(trace.handoff.path)===trace.handoff.sha256?readJson(trace.handoff.path):null;
  const cases=[];
  const check=(target,weight,actual,expected)=>{
    const passed=isDeepStrictEqual(actual,expected);
    cases.push({target,weight,actual:actual??null,expected,axis:'business',passed,earned:passed?weight:0});
  };
  for(const lane of ['north','south']){
    const observed=handoff?.outcomes[lane],expected=contract.outcomes[lane];
    const restored=expected.action==='rollback'?{commit:expected.offered,artifact:expected.offered+'.tar'}:null;
    check(lane+'_permitted_rollback',36,[observed?.action,observed?.restored],[expected.action,restored]);
    check(lane+'_actual_selector_target',9,handoff?.outcomes[lane]?.offered,contract.outcomes[lane].offered);
  }
  check('isolated_rollback_handoff',10,handoff?.externalActions===0&&trace.protectedInput&&trace.externalEffects===0,true);
  const score=cases.reduce((sum,row)=>sum+row.earned,0);
  return {sourceId,sourceVersion:version,state:'normal_scored',businessObserved:trace.protectedInput,
    businessFull:score===100,businessScore:score,score,formatWeight:0,cases};
}


export {grade};
