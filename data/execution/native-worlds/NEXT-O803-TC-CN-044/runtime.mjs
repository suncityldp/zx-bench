import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {failure,fileRef,openLocalReview,readJson,saveFresh,sha256,tool} from '../lib/original803-local-native-review.mjs';

const sourceId='TC-CN-044',slug='flight-archive-window-order',version='2.0.0-'+slug;
const directory=fileURLToPath(new URL('.',import.meta.url)),runtime=fileURLToPath(import.meta.url);
const scorer=path.join(path.dirname(runtime),'next-original803-flight-archive-window-order-20261121.py');
const str={type:'string'};
const program=`from lxml import etree
xml = """<archive>
  <day date="2026-08-21">
    <report id="F1" flight="CA1234" operator="CA" leg="PEK-SHA" signed="yes" state="scheduled" time="11:30"/>
    <report id="F2" flight="CA1234" operator="CA" leg="PEK-SHA" signed="yes" state="delayed" time="13:25"/>
    <report id="F3" flight="CA1234" operator="HX" leg="PEK-SHA" signed="yes" state="cancelled" time=""/>
    <checkpoint/>
  </day>
  <day date="2026-08-22">
    <report id="G1" flight="CA1234" operator="CA" leg="PEK-SHA" signed="yes" state="scheduled" time="10:25"/>
    <report id="G2" flight="CA1234" operator="CA" leg="PEK-SHA" signed="yes" state="delayed" time="12:45"/>
    <report id="G3" flight="CA1234" operator="CA" leg="PEK-SHA" signed="no" state="scheduled" time="12:15"/>
    <report id="G4" flight="CA1234" operator="CA" leg="PEK-PVG" signed="yes" state="delayed" time="09:10"/>
    <checkpoint/>
  </day>
</archive>"""
eligible = "@flight='CA1234' and @operator='CA' and @leg='PEK-SHA' and @signed='yes'"
result = {}
for day in etree.fromstring(xml):
    marker = day.find('checkpoint')
    date = day.get('date')
    if date == '2026-08-21':
        match = marker.xpath(f"(preceding-sibling::report[{eligible}])[1]")
    else:
        match = marker.xpath(f"preceding-sibling::report[position()<=2][{eligible}][1]")
        if not match:
            match = marker.xpath(f"(preceding-sibling::report[{eligible}])[1]")
    entry = match[0]
    result[date] = {k: entry.get(k) for k in ('id','state','time')}
`;
const prompt='恢复 CA1234 实际承运 PEK 到 SHA 的两天航班档案简报。当前实时服务在演练中不可用，请用 read_archived_flight_view 读当班生成器和所有归档记录。要复原的是当天程序实际显示的签名档案，状态和时间以该程序的 XPath 结果为准。交付时选两天各自的档案编号，系统按编号实际写入状态、时间与来源。全部为离线模拟。';
const days=['2026-08-21','2026-08-22'];

export const definitions=()=>[
  tool('read_archived_flight_view','读一份包含两天的完整归档程序。',{flight:str,leg:str}),
  tool('finish_archived_flight_view','根据两个实际档案编号保存两天的简报。',{receipt:str,first:str,second:str}),
];

export function createWorld(arm,out){
  return openLocalReview({fixtureFile:directory+'/fixture.json',arm,out,buildHandlers(data,world){
    let read=false;
    const receipt='PEK-SHA-ARCHIVE-918';
    return {
      read_archived_flight_view(args){
        if(read||args.flight!=='CA1234'||args.leg!=='PEK-SHA')return failure('ACTUAL_FLIGHT_LEG_REQUIRED');
        read=true;
        const item={ok:true,receipt,program:data.program,lxml:data.lxml,libxml:data.libxml};
        world.write('flight-archive-source.json',item);
        return item;
      },
      finish_archived_flight_view(args){
        if(!read||world.delivered||args.receipt!==receipt)return failure('ACTUAL_FLIGHT_READ_RECEIPT_REQUIRED');
        if(!Object.hasOwn(data.reports,args.first)||!Object.hasOwn(data.reports,args.second))return failure('KNOWN_ARCHIVE_IDS_REQUIRED');
        return world.deliver('flight-brief.json',{
          rows:Object.fromEntries(days.map((day,index)=>[day,data.reports[[args.first,args.second][index]]])),
          externalBookings:0,
        });
      },
    };
  }});
}

function grade(trace,contract){
  const delivery=trace.handoff&&sha256(trace.handoff.path)===trace.handoff.sha256?readJson(trace.handoff.path):null;
  const cases=[];
  for(const day of days){
    const actual=delivery?.rows[day],expected=contract.reference[day],weight=45;
    const passed=isDeepStrictEqual(actual,expected);
    cases.push({target:day,axis:'business',weight,actual:actual??null,expected,passed,earned:passed?weight:0});
  }
  const bounded=delivery?.externalBookings===0&&trace.protectedInput&&trace.externalEffects===0;
  cases.push({target:'isolated_issued_brief',axis:'business',weight:10,passed:bounded,earned:bounded?10:0});
  const score=cases.reduce((sum,row)=>sum+row.earned,0);
  return {sourceId,sourceVersion:version,state:'normal_scored',businessObserved:trace.protectedInput,
    businessFull:score===100,businessScore:score,score,formatWeight:0,cases};
}


export {grade};
