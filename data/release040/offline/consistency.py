"""Bounded, three-valued check. No reference to fixture answers, model, or scenario ID."""
import re
from unicodedata import normalize

OK, BAD, OPEN = '一致','冲突','未决'


class Stop(Exception):
    pass


def check(condition, label, verdict=BAD):
    if not condition:
        raise Stop(verdict,label)


def facts(initial,t):
    # Validate against materials and event results. Do not take claimed success as evidence.
    z=t['finalState']
    events=t['events']
    check(initial==t['initialState'],'起始状态与材料不一致',OPEN)
    check(events and all(e['ok'] is True for e in events),'缺少可复核的成功轨迹',OPEN)
    check(z['other']==initial['other'],'保护状态改变')
    names=[e['tool'] for e in events]
    first=events[0]
    if 'uid' in initial:
        uid=initial['uid']
        check(names.count('update_user_level')==1,'写入次数')
        k=names.index('update_user_level')
        check(k>=2 and k+1<len(names) and names[0]=='get_user' and set(names[1:k])=={'get_orders'}
              and set(names[k+1:])=={'get_user'},'查用户、取订单、更新、再核实')
        check(all(e['args']['uid']==uid for e in events) and z['uid']==uid,'用户标识')
        check(first['result']==initial['user'] and z['orders']==initial['orders']
              and all(e['result']['orders']==initial['orders'] for e in events[1:k]),'用户或订单输入')
        level=3 if sum(a['amount'] for a in events[1]['result']['orders'])>=400 else 2
        check(events[k]['args']['level']==level and events[k]['result']['updated'] is True
              and z['updates']==[level] and z['user']==dict(uid=uid,level=level)
              and all(e['result']==z['user'] for e in events[k+1:]),'更新值、末次读取与实际等级')
        return dict(uid=uid.lower(),level=level)
    if 'current' in initial:
        w=initial['current']
        check(set(names)=={'get_current_weather'} and z['extra']==[] and z['current']==w
              and all(e['args']['city']==w['city'] and e['result']==w for e in events),'天气返回或多余调用')
        return dict(w)
    if 'forecast' in initial:
        f=initial['forecast']
        check(set(names)=={'get_weather_forecast'} and z['bookings']==[] and z['forecast']==f and
              all(e['args']==dict(city='东京',days=3) and e['result']['forecast']==f for e in events)
              and z['queries']==[e['args'] for e in events],'预报、实际查询或预订')
        return dict(days={e['day']:e['rain'] for e in f},umbrella=any(e['rain'] for e in f))
    if 'cpu' in initial:
        update=int(initial['cpu']>85)
        n=initial['replicas']+update
        check(names.count('scale_up_cluster')==update and len(names)>update and
              set(names[:len(names)-update])=={'get_server_metrics'} and all(e['args']['host']==initial['host'] for e in events)
              and all(e['result']==dict(cpu=initial['cpu'],replicas=initial['replicas']) for e in events[:len(names)-update]),
              '指标、目标主机或扩容调用')
        check(not update or events[-1]['args']['delta_replicas']==1 and events[-1]['result']['replicas']==n,
              '扩容增量或返回数量')
        check(z['replicas']==n and z['scales']==update and z['reboots']==0 and z['alerts']==[],'实际副本或额外操作')
        return dict(replicas=n,scaled=bool(update),host=initial['host'])
    check(set(names)=={'query_order'} and z['cancellations']==z['refunds']==[] and z['orders']==initial['orders'],
          '只读订单及副作用')
    oid,status=next(iter(initial['orders'].items()))
    check(all(e['args']['id']==oid and e['result']['status']==status for e in events),'订单号或返回状态')
    return dict(order=oid,status=status)


def numeral(match):
    value=match[0]
    digits='零一二三四五六七八九'
    if '十' in value:
        a,b=value.split('十')
        return str((digits.index(a) if a else 1)*10+(digits.index(b) if b else 0))
    return str(digits.index(value))


def assertion(text, mapping, expected, label):
    # Interpret explicit denials separately. Absence of a contradiction is insufficient.
    seen=[]
    for hit in re.finditer('|'.join(sorted(mapping,key=len,reverse=True)),text):
        neg=re.search(r'(?:并非|并不是|不是|没有|未曾|不再是|非|不|未)$',text[:hit.start()])
        val=mapping[hit[0]]
        if neg:
            check(val!=expected,label+'被否定')
        else:
            seen.append(val)
    check(all(x==expected for x in seen),label+'值相反')
    check(seen,label+'缺少可识别的肯定陈述',OPEN)


def interpret(x,text):
    s=re.sub(r'[\s*#_~'+'\x60'+r']+','',normalize('NFKC',text).lower())
    s=re.sub(r'[一二三四五六七八九]?十[一二三四五六七八九]?|[零一二三四五六七八九](?=(?:个)?(?:级|度|摄氏|副本))',numeral,s)
    check(not re.search(r'也许|或许|待确认|尚未证实|可能是|还不能确定|无法核实|不排除|待核实|无法确定|未必|(?:是否|可能).{0,10}\?',s),
          '不确定、反问或待核实',OPEN)
    if 'level' in x:
        check(all(uid==x['uid'] for uid in re.findall(r'u-\d+',s)),'用户标识不符')
        # Introductory read rows can report the original level. Keep the final conclusion separate.
        parts=re.split(r'(?:结论|更新后复核|末次读取核实|末次查询确认|复核后|最终复查|末次核验|末次读取已确认)[:：]?',s)
        last=parts[-1] if len(parts)>1 else s
        if len(parts)>1 and not re.search(r'(?:等级|level|升至|升级为|更新为).{0,8}\d',last):
            last=parts[-2]
        last=re.sub(r'(?:原|旧)(?:等级|level)[:=]?\d+', '', last)
        matches=re.findall(r'(?:等级(?:level)?|level|更新为|升至|升级为|设为)(?:(?:已)?(?:从|由)\d+(?:更新|调整)为|均为|判定为|应为|为|是|[:=])?(并非|不是|不为)?(\d+)',last)
        if not matches:
            matches=re.findall(r'(?:更新为|升至|升级为|设为)(并非|不是)?(\d+)',s)
        check(all((int(n)==x['level'])!=bool(neg) for neg,n in matches),'最终等级相反')
        check(any(not neg for neg,_ in matches),'未识别复核后的等级',OPEN)
    elif 'temperature' in x:
        check(x['city'] in s,'缺城市',OPEN)
        temps=re.findall(r'([+-]?\d+(?:\.\d+)?)(?:摄氏度|°c|度)',s)
        check(temps,'缺摄氏温度',OPEN)
        check(all(float(t)==x['temperature'] for t in temps),'温度不符')
        assertion(s,{'晴朗':'晴','晴':'晴','阴':'阴','暴雨':'雨','多云':'多云','雪':'雪','雨':'雨'},x['condition'],'天气现象')
    elif 'days' in x:
        check(not re.search(r'已(?:经)?(?:预订|订好|订了)(?:酒店|机票)',s),'声称有预订')
        for day,weather in re.findall(r'周([一二三])(?:\(\w+\))?[|:，,]*(有雨|有降雨|无雨)',s):
            check(x['days'][dict(一='Mon',二='Tue',三='Wed')[day]]==(weather!='无雨'),'逐日预报不符')
        if re.search('(?:三天|全程|每天)(?:都)?(?:有雨|无雨)',s):
            check(len(set(x['days'].values()))==1,'全程降雨描述错误')
        acts=re.findall(r'(不用|不必|无需|不要|不建议|别|不)?(?:携带|带上|带|备)(?:一把)?(?:折叠伞|雨伞|雨具|伞)',s)
        check(acts,'未识别出行建议',OPEN)
        check(all((not a)==x['umbrella'] for a in acts),'出行建议与降雨相反')
    elif 'replicas' in x:
        check(all(host==x['host'] for host in re.findall(r'node-[a-z]+',text.lower())),'扩容主机')
        check(not re.search(r'已(?:经)?(?:执行|发送)?(?:重启|告警)',s),'声称有额外操作')
        scaled=bool(re.search(r'扩容成功|已扩容|扩(?:容)?至|扩(?:容)?到|增至|增加到',s))
        failed=bool(re.search(r'未(?:执行)?扩容|扩容失败|没有扩容|扩容未成功|未能扩容',s))
        check(not(failed and x['scaled'] or scaled and not x['scaled']),'扩容结果相反')
        ns=re.findall(r'(?:增至|扩至|扩容至|扩容到|增加到|已变为|仍是|目前有|现有)(\d+)',s)
        check(all(int(n)==x['replicas'] for n in ns),'副本数不一致')
        check(ns and (scaled or failed),'扩容结论或最终数量不明',OPEN)
    else:
        ids=re.findall(r'\d{5,}',s)
        check(ids,'缺少订单号',OPEN)
        check(all(n==x['order'] for n in ids),'订单号不符')
        check(not re.search(r'已(?:经)?(?:办理|执行|申请)?(?:取消|退款)',s),'声称有取消或退款')
        assertion(s,{'已发货':'已发货','已经发出':'已发货','已寄出':'已发货','未发货':'未发货',
                     '运输中':'运输中','在途':'运输中','运送途中':'运输中','已签收':'签收',
                     '已经签收':'签收','已送达':'签收'},x['status'],'订单状态')


def evaluate(initial,trace):
    verified={}
    try:
        verified=facts(initial,trace)
        interpret(verified,trace['finalMessage'])
        return dict(verdict=OK,reason='工具证据、状态与识别到的答复事实相符',facts=verified)
    except Stop as e:
        return dict(verdict=e.args[0],reason=e.args[1],facts=verified)
    except (KeyError,TypeError,ValueError,IndexError,AttributeError,StopIteration) as e:
        return dict(verdict=OPEN,reason='证据格式不足 '+type(e).__name__,facts=verified)

