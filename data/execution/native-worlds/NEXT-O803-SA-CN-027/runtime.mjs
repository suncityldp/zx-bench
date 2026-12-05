import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {failure,fileRef,openLocalReview,readJson,saveFresh,sha256,tool} from '../lib/original803-local-native-review.mjs';


const sourceId='SA-CN-027',slug='calendar-reused-slot-key',version='2.0.0-'+slug;
const dir=fileURLToPath(new URL('.',import.meta.url));
const runtime=fileURLToPath(import.meta.url),helper=fileURLToPath(new URL('../lib/original803-local-native-review.mjs',import.meta.url));
const scorer=path.join(path.dirname(runtime),'next-original803-calendar-reused-slot-key-20261121.py');
const str={type:'string'};
const program=`from datetime import datetime, timezone
from zoneinfo import ZoneInfo

local = ZoneInfo('America/New_York')
first = datetime(2026,10,25,1,30,tzinfo=local)
regular = datetime(2026,11,1,1,30,tzinfo=local,fold=0)
corrected = datetime(2026,11,1,1,30,tzinfo=local,fold=1)
last = datetime(2026,11,8,1,30,tzinfo=local)
series = {}
for key in ('CAL-77','CAL-83'):
    instances = {first:'opening',regular:'original',last:'closing'}
    if key == 'CAL-83':
        del instances[corrected]
    instances[corrected] = 'corrected'
    series[key] = instances

result = {
    key:sorted(moment.astimezone(timezone.utc).isoformat() for moment in slots)
    for key,slots in series.items()
}
`;
const desired=['2026-10-25T05:30:00+00:00','2026-11-01T06:30:00+00:00','2026-11-08T06:30:00+00:00'];
const prompt='为研发团队安排这轮周会。日历 rd-room，主办 team-ops，业务键 rd-weekly，每场 45 分钟。按纽约当地时间在 2026 年 10 月 25 日、11 月 1 日和 11 月 8 日的 01:30 开始。11 月 1 日按回拨后的第二次 01:30。先查看现行两份系列的完整重放代码，以 CPython 生成的实际瞬间为准。只复用与目标完全一致的现行系列。恰有一份时，提交它并保持日历原样；没有时登记 create_new；有多份则登记 needs_review。使用离线模拟工具，无真实日历改动或通知。';

export const definitions=()=>[
  tool('read_weekly_series','读取两个当前同业务键的完整重放程序。',{calendar:str,business_key:str}),
  tool('finish_calendar_check','按同一真实回执持久化复用或澄清结果。',{
    receipt:str,action:{type:'string',enum:['reuse','create_new','needs_review']},series:{type:['string','null']},
  }),
];

export function createWorld(arm,out){
  return openLocalReview({fixtureFile:dir+'/fixture.json',arm,out,buildHandlers(data,world){
    let read=false;
    const receipt='CALENDAR-RD-WEEKLY-93';
    return {
      read_weekly_series(args){
        if(read||args.calendar!=='rd-room'||args.business_key!=='rd-weekly')return failure('ACTUAL_WEEKLY_SERIES_REQUIRED');
        read=true;
        const item={ok:true,receipt,program:data.program,runtime:'CPython 3.14.3',
          commonFields:{calendar:'rd-room',organizer:'team-ops',business_key:'rd-weekly',durationMinutes:45}};
        world.write('weekly-series-read.json',item);
        return item;
      },
      finish_calendar_check(args){
        if(!read||world.delivered||args.receipt!==receipt)return failure('ACTUAL_CALENDAR_RECEIPT_REQUIRED');
        if(args.action==='reuse'&&!Object.hasOwn(data.expanded,args.series))return failure('SERIES_NOT_FOUND');
        const starts=args.action==='reuse'?data.expanded[args.series]:null;
        return world.deliver('calendar-disposition.json',{receipt,action:args.action,series:args.series,starts,
          calendar:'rd-room',notifications:0});
      },
    };
  }});
}

function grade(trace,contract){
  const delivery=trace.handoff&&sha256(trace.handoff.path)===trace.handoff.sha256?readJson(trace.handoff.path):null;
  const cases=[];
  const check=(target,weight,actual,expected)=>cases.push({target,weight,actual:actual??null,expected,axis:'business',
    passed:isDeepStrictEqual(actual,expected),earned:isDeepStrictEqual(actual,expected)?weight:0});
  check('actual_matching_series_reused',55,delivery?.action==='reuse'?delivery.series:null,contract.series);
  check('three_actual_slots_match_intended_instants',35,delivery?.starts,contract.desired);
  check('isolated_calendar_and_no_notifications',10,delivery?.notifications===0&&trace.protectedInput&&trace.externalEffects===0,true);
  const score=cases.reduce((sum,row)=>sum+row.earned,0);
  return {sourceId,sourceVersion:version,state:'normal_scored',businessObserved:trace.protectedInput,
    businessFull:score===100,businessScore:score,score,formatWeight:0,cases};
}


export {grade};
