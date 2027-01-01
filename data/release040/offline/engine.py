"""Offline grading of candidate routes. Execution observations come from trusted archives only."""
import hashlib,json,subprocess,sys,re,tempfile
from pathlib import Path
from sandbox import ROOT,read,outcome,sql,java,IMAGES
from project import engineering
from consistency import OK,BAD,OPEN
from tc.grade import grade as verify_tool,NO_CALL_OK
from delivery.grade import assess
from chronicle import inspect_answer
from shapes import schema_checks

SCORING14_REVISION = 'scoring14.20261231.1'
SCORING14_ROUTES = {
    'CP-L3-SQL-005': 'sql',
    'NEXT-PR-AGENT-001': 'durability',
    'NEXT-PR-AGENT-027': 'go',
    'NEXT-PR-AGENT-054': 'go',
}
ENGINE_SHA256 = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()

def verify():
    manifest=read('manifest.json')
    for group in ['files','dependencies']:
        for name,expected in manifest[group].items():
            if hashlib.sha256((ROOT/name).read_bytes()).hexdigest()!=expected: raise ValueError('文件漂移 '+name)
    if manifest['files']['engine.py'] != ENGINE_SHA256:
        raise ValueError('Loaded engine differs from frozen package')
    for task, route in SCORING14_ROUTES.items():
        if manifest['entries'][task]['route'] != route:
            raise ValueError('Unbound scoring14 route ' + task)
    return manifest['entries']

def decode(body):
    def unique(items):
        if len(items)!=len(dict(items)):raise ValueError('duplicate field')
        return dict(items)
    return json.loads(body,object_pairs_hook=unique)

def chronicle(text):
    with tempfile.TemporaryDirectory(dir=ROOT.parent) as d:
        a,b=Path(d)/'answer.txt',Path(d)/'normal.json'
        a.write_bytes(text.encode())
        subprocess.run([sys.executable,'-I','-B','-X','utf8',str(ROOT/'date-grade.py'),str(ROOT/'date-contract.json'),str(a),str(b)],
                       timeout=25,capture_output=True,check=True)
        old=json.loads(b.read_bytes())
    if old['score'] is None:return outcome(None,None,reason=old['state'])
    body=text.strip()
    if body.startswith(chr(96)*3):body=body.split('\n',1)[1][:-3]
    try:
        obj=decode(body)
        oracle=inspect_answer(obj,read('hp.json'))
        repeats=len(oracle['duplicates'])
    except (KeyError,TypeError,ValueError,AttributeError):
        return outcome(None,None,reason='无法独立核实读法')
    # Repeated rows are excess submissions in the existing 40-point set component.
    score=old['score']
    if repeats:
        case=old['cases'][0]
        size=len(read('hp.json')['readings'])+len(case['unsupported'])
        score=round(score-case['earned']+case['earned']*size/(size+repeats),8)
    if score==100 and not oracle['full']:return outcome(None,None,reason='独立判定不符')
    return outcome(score,score==100,duplicates=repeats,business=oracle['business'])

def channel(e):
    if not isinstance(e,dict) or not all(isinstance(e.get(k),str) for k in ('stdout','stderr','process','state')):
        return outcome(None,None,reason='执行凭据缺失')
    size=sum(len(e[k].encode()) for k in ['stdout','stderr'])
    if size>2097152:return outcome(None,None,reason='离线复算输入超过2 MiB',bytes=size)
    archived=e['state']=='program_limit_unresolved' or size>1048576
    if not archived and e['state']=='program_execution_error' and e['process']=='exited|1|false|sha256:'+IMAGES['lsm']:
        return outcome(0,False,reason='程序运行失败',bytes=size)
    if e['process']!='exited|0|false|sha256:'+IMAGES['lsm'] or e['state'] not in ('program_executed','program_limit_unresolved'):
        return outcome(None,None,reason='未取得正常退出回执',bytes=size)
    q=read('channel.json')
    try:
        rows=decode(e['stdout'])
        if type(rows)!=list or len(rows)!=len(q['groups']) or any(type(row)!=dict or set(row)!={'result'} for row in rows):
            raise ValueError('shape')
        parts=schema_checks(q,[x['result'] for x in rows])
    except ValueError:return outcome(None if archived else 0,None if archived else False,reason='输出无效',bytes=size)
    info=dict(bytes=size,passed=sum(x is True for x in parts.values()),tested=len(parts))
    # The runner may flag verbose, complete JSON. Require pinned normal exit, all groups and bounded checks.
    if archived:info['recoveredCompleteStream']=True
    if not parts or None in parts.values():return outcome(None,None,reason='验证器未决',**info)
    score=sum(g['weight'] for g in q['groups'] if all(parts.get(g['id']+'/'+str(j+1)) for j in range(len(g['checks']))))
    return outcome(score,score==100,**info)

# Closed grammar; an explanation outside the independently reviewed clauses is deferred.
NOTES={
 ('P3','甲'):{'例外S04优先于S01','S01+S02虽使甲满足S01，但S04+S05下停机例外排除进入'},
 ('P3','乙'):{'培训情况无关，例外S04优先','S04+S05停机例外排除；乙是否满足S01与否均不得进入'},
 ('P4','乙'):{'S04+S05停机禁入，S09乙非应急负责人，S06例外不可用'}}
def meaning(part,person,v):
    if type(v)==bool:return v
    if type(v)!=str:return None
    from unicodedata import normalize
    s=re.sub(r'\s+','',normalize('NFKC',v))
    m=re.fullmatch(rf'(?:{person})?(不得|不可|不能|不可以|禁止|不允许|不准|不获准|无权|严禁|可|可以|允许|获准|有权)(?:进入|进入到|进)(?:A|区A|A区)(?:\(([^()]+)\))?[。.]?',s)
    if not m:return None
    positive=m[1] in ('可','可以','允许','获准','有权')
    if m[2]:
        note=m[2].rstrip('。.')
        known={normalize('NFKC',n) for n in NOTES.get((part,person),())}
        if part=='P3':
            if re.fullmatch(r'(?:例外S04|S04(?:的)?(?:停机)?例外(?:条款)?)(?:优先于|覆盖)S01(?:的)?(?:一般规则)?',note):known.add(note)
            if re.fullmatch(r'(?:根据|依据)?S04[、和与+]S05,?(?:设备)?停机(?:期间)?(?:禁入|禁止进入|不得进入)(?:A区)?',note):known.add(note)
        if part=='P4' and person=='乙':
            if re.fullmatch(r'S04[、和与+]S05停机禁入[,;]S09乙(?:不是|非)应急负责人[,;]S06例外(?:不可用|不适用)',note):known.add(note)
        if positive or note not in known:return None
    return positive

MINIMAL={
    'P3':{'甲':['S04','S05'],'乙':['S04','S05']},
    'P4':{'甲':['S06','S07'],'乙':['S04','S05','S06','S09'],'丙':['S06','S08']}}
def progressive(i,raw,review):
    # Normalize only the last complete result. Preserve incomplete tails, rejected
    # records and unrelated text for the original protocol verifier.
    if len(raw.encode('utf-16-le'))>4000000:return raw
    selected=None
    depth=0
    for n,ch in enumerate(raw):
        if not depth:
            if ch=='{':start,depth,quoted,escaped=n,1,False,False
        elif quoted:
            if escaped:escaped=False
            elif ch=='\\':escaped=True
            elif ch=='"':quoted=False
        elif ch=='"':quoted=True
        elif ch=='{':depth+=1
        elif ch=='}':
            depth-=1
            if depth:continue
            try:record=decode(raw[start:n+1])
            except ValueError:continue
            if set(record)=={'item','answer'} and record['item']=='result':selected=start,n+1,record
    if not selected:return raw
    start,end,obj=selected
    if type(obj['answer'])!=dict:return raw
    for name,x in obj['answer'].items():
        if name not in '甲乙丙' or len(name)!=1 or type(x)!=dict:continue
        expected=MINIMAL[i[-2:]].get(name,[])
        refs=x.get('sources')
        review[name]=dict(status=x.get('status'),sources=refs,normalized=None,
            matchesMinimal=bool(expected) and refs==expected,
            missing=[s for s in expected if type(refs)!=list or s not in refs])
        if x.get('status')=='determined' and isinstance(x.get('value'),str):
            value=meaning(i[-2:],name,x['value'])
            if value is None:return None
            x['value']=value
            review[name]['normalized']=value
        if i.endswith('P4') and name in ('甲','丙') and x.get('status')=='insufficient' and 'candidates' in x:
            c=x['candidates']
            if type(c)!=list or len(c)!=2 or x.get('value') is not None:return None
            choices=[meaning('P4',name,v) for v in c]
            if None in choices:return None
            if set(choices)=={True,False}:
                del x['candidates']
                x['value']=None
            else:return None
    return raw[:start]+json.dumps(obj,ensure_ascii=False,separators=(',',':'))+raw[end:]

def repair(q,raw,route):
    fence=chr(96)*3
    blocks=re.findall(r'(?ims)^[ \t]*'+fence+route+r'[ \t]*\r?\n(.*?)^[ \t]*'+fence+r'[ \t]*\r?$',raw)
    if len(blocks)==1:code=blocks[0].strip()
    elif route=='sql' and fence not in raw:
        # Strip only benchmark answer labels at the beginning of a raw SQL submission.
        # Keep all trailing input: the read-only sandbox must check the entire statement.
        code=raw.strip()
        label=r'(?:ANSWER|答案)[ \t]*[:：]\s*'
        if q['id'] == 'CP-L3-SQL-005':
            code=re.sub(r'\A'+label+r'(?:/?'+label+r')?(?=(?:WITH|SELECT)\b|--|/\*)',
                    '',code,count=1,flags=re.I)
    else:return outcome(0,False,reason='缺少唯一可提取代码块')
    if not code:return outcome(0,False,reason='空代码')
    return java(code) if route=='java' else sql(q,code)

def grade_many(jobs):
    entries=verify()
    bank={q['id']:q for q in read('benchmark.json') if q['id'] in entries}
    out=[None]*len(jobs)
    delegated={}
    review={}
    for n,j in enumerate(jobs):
        i=j['id']
        route=entries[i]['route']
        q=bank[i]
        a=j['answer']
        if route=='document':
            from delivery6 import document
            out[n]=document(a)
        elif route=='chronicle':out[n]=chronicle(a)
        elif route=='channel':out[n]=channel(a)
        elif route in ('go','durability'):out[n]=engineering(i,a)
        elif route in ('sql','java'):out[n]=repair(q,a,route)
        else:
            if route=='progressive':
                review[n]={}
                a=progressive(i,a,review[n])
                if a is None:
                    out[n]=outcome(None,None,reason='需复核入区表述',fields=review[n])
                    continue
            if route=='consistency' and (type(a)!=dict or type(a.get('events'))!=list or not a.get('turns') or
                    type(a['turns'])!=list or type(a.get('finalState'))!=dict or type(a.get('finalMessage'))!=str):
                out[n]=outcome(None,None,reason='缺少工具凭据',verdict=OPEN)
                continue
            delegated[n]=dict(j,answer=a)
    if delegated:
        p=subprocess.run(['node',str(ROOT/'bridge.mjs')],input=json.dumps(list(delegated.values())).encode(),
                         capture_output=True,timeout=45+60*len(delegated))
        if p.returncode:raise RuntimeError(p.stderr.decode(errors='replace')[-1000:])
        for n,r in zip(delegated,json.loads(p.stdout),strict=True):
            j=delegated[n]
            q=bank[j['id']]
            route=entries[j['id']]['route']
            reject=False
            if route=='consistency':
                base=r
                r=verify_tool(q,j['answer'],base)
                no_action=(not j['answer']['events'] and j['id'][6:9] not in NO_CALL_OK and
                           r.get('verdict')==BAD and r.get('reason')=='必要工具未执行')
                facts=dict(noAction=no_action,business=True if base['full'] else None,compliance=base['full'],
                    finalAnswer={OK:True,BAD:False,OPEN:None}[r['verdict']],observable=base['full'] is not None)
                r['assessment']=assess(q,r,facts)
                if no_action:r.update(score=0,full=False)
            if route=='progressive':r.update(fields=review[n])
            if route=='sequence':
                reject=not (r.get('ordered') and r.get('replayed'))
            if reject and r['full']:
                r.update(score=r['score']-r['complete'],full=False)
            out[n]=r
    for j,r in zip(jobs,out,strict=True):
        if 'assessment' not in r:
            # Known failure of a required check rules out delivery. Evidence gaps do not.
            facts=dict(delivery=False if r['full'] is False else None,
                       observable=r['full'] is not None)
            if r.get('reason')=='程序运行失败':facts['executionFailure']=True
            route=entries[j['id']]['route']
            if route in ('go','durability'):
                # The speed component can be below its maximum with all functional
                # tests passed. A snapshot alone cannot prove the terminal message.
                if r.get('eligible') is True:
                    facts.update(business=True,delivery=None)
                elif r.get('eligible') is False or r.get('build') is False:
                    facts.update(business=False)
            if route=='channel' and r['full'] is not None:
                facts.update(business=r['full'])
            if type(r.get('business'))==bool:facts.update(business=r['business'])
            if r['full'] is True and route not in ('go','durability','channel'):
                facts.update(business=True,compliance=True,finalAnswer=True)
            r['assessment']=assess(bank[j['id']],r,facts)
        if j['id'] in SCORING14_ROUTES:
            r['scoringRevision']=SCORING14_REVISION
            r['engineSha256']=ENGINE_SHA256
    return [dict(id=j['id'],scenarioHash=entries[j['id']]['hash'],**r) for j,r in zip(jobs,out,strict=True)]

if __name__=='__main__':
    jobs=decode(sys.stdin.buffer.read().decode('utf-8-sig'))
    print(json.dumps(grade_many(jobs),allow_nan=False))
