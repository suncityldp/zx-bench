"""Content and transport are measured separately. Only trusted host records enter observe()."""
import re,json,hashlib
from engine import decode
def unpack(s):
    s=s.strip()
    lines=s.splitlines()
    if not lines:return '',False
    # A document fence may contain fenced examples. Only remove the outer pair.
    n=next((i for i,x in enumerate(lines) if re.fullmatch(r'(?:`{3,}|~{3,})(?:markdown|md)?\s*',x,re.I)),None)
    title=next((i for i,x in enumerate(lines) if re.match(r'^#\s+\S',x)),None)
    if n is not None and (title is None or n<title):
        mark=re.match(r'^[`~]+',lines[n])[0]
        end=next((i for i in range(len(lines)-1,n,-1) if lines[i].strip()==mark),len(lines))
        return '\n'.join(lines[n+1:end]),False
    return '\n'.join(lines[title or 0:]),title==0
def document(raw):
    if type(raw)!=str or len(raw)>500000:return dict(score=0,full=False,business=False,format=False,reason='invalid input')
    body,clean=unpack(raw)
    chapters=[]; titles=[]; fence=None
    for line in body.splitlines():
        if fence:
            if re.fullmatch(r' {0,3}'+re.escape(fence)+r'\s*',line):
                if chapters:chapters[-1][2].append((lang,'\n'.join(buf),len(chapters[-1][1])))
                fence=None
            else:buf.append(line)
            continue
        m=re.fullmatch(r' {0,3}(`{3,}|~{3,})\s*([^\s]*)\s*',line)
        if m:
            fence,lang=m[1],m[2].lower();buf=[]
        elif re.match(r'^#\s+\S',line):titles.append(line)
        elif re.match(r'^##\s+\S',line):chapters.append((line[2:].strip(),[],[]))
        elif chapters:chapters[-1][1].append(line)
    def tables(lines):
        line=lambda x:x.strip().strip('|').split('|')
        return sum('|' in a and '|' in b and '|' in c and len(line(a))==len(line(b))==len(line(c))>=2
                   and all(re.fullmatch(r'\s*:?-{3,}:?\s*',v) for v in line(b))
                   and all(v.strip() for v in line(c)) for a,b,c in zip(lines,lines[1:],lines[2:]))
    def valid(s):
        try:
            x=decode(s)
            json.dumps(x,allow_nan=False)
            return isinstance(x,(dict,list))
        except (ValueError,RecursionError):return False
    flags=dict(title=len(titles)==1,contents=False,auth=False,versions=False)
    ends=[]
    target={re.sub(r'\s+','-',name.lower()) for name,_,_ in chapters}
    from document7 import navigation
    def endpoint(lines,blocks,level):
        if navigation(lines,blocks):return None
        text='\n'.join(lines)
        code=re.findall(r'`([^`\n]+)`',text)+[s for l,s,_ in blocks if l in ('http','bash','text','')]
        joined=' '.join(code)
        verb=re.search(r'\b(GET|PUT|POST|PATCH|DELETE|HEAD|OPTIONS)\b',joined)
        path=re.search(r'(?:^|\s)(/[^\s`]*)',joined)
        examples=[s for l,s,_ in blocks if l=='json']
        if not (verb and path) and not (len(examples)>=2 and '参数' in text and '错误' in text):return None
        return ((verb[1],path[1]) if verb and path and level==2 else None,
                tables(lines)>=2 and '参数' in text and '错误' in text,
                len(examples)>=2 and all(map(valid,examples)) and '请求' in text and '响应' in text)
    for name,lines,blocks in chapters:
        text='\n'.join(lines)
        if '目录' in name:
            flags['contents']|=len(set(re.findall(r'\[[^\]\n]+\]\(#([^)\s]+)\)',text.lower()))&target)>=3
        elif '认证' in name:flags['auth']|=bool(text.strip() or blocks)
        elif '版本' in name:flags['versions']|=tables(lines)>0
        else:
            # Preserve table and example evidence when endpoints have the wrong heading depth.
            cuts=[j for j,l in enumerate(lines) if l.startswith('### ')]+[len(lines)]
            nested=[endpoint(lines[j:k],[b for b in blocks if j<b[2]<=k],3) for j,k in zip(cuts,cuts[1:])]
            valid_children=[v for v in nested if v and v[1] and v[2]]
            if len(valid_children)>=2:ends.extend(v for v in nested if v)
            elif (value:=endpoint(lines,blocks,2)):ends.append(value)
    flags.update(endpoints=len({x[0]for x in ends if x[0]})==len(ends)>=3,tables=bool(ends) and all(x[1]for x in ends),
                 examples=bool(ends) and all(x[2]for x in ends),chinese=bool(re.search('[一-龥]',body)))
    clean=bool(clean and not fence and len(titles)==1)
    content=sum(w for w,k in zip([5,10,10,10,20,15,15,5],flags)if flags[k])
    return dict(score=content+(10 if clean and content else 0),full=clean and content==90,business=content==90,
                content=content,format=clean,checks=flags)
def observe(q,h):
    if h.get('scenarioId')!=q['id'] or h.get('scenarioHash')!=q['scenarioHash']:raise ValueError('scenario mismatch')
    meta=h.get('outputMetadata') or {}
    n=meta.get('nativeSource') or meta.get('source11Native') or meta.get('selectedStructured') or {}
    def unknown(reason,delivery=None):
        return dict(score=None,full=delivery,delivery=delivery,reason=reason,observed=False)
    if h.get('environmentError') or n.get('failure'):return unknown('environment')
    if q['grader'] in ('qualified_native_artifact','source11_native_register','selected_complete_structured') and not n:return unknown('missing-native')
    if n.get('scoreObserved') is False:
        t=meta.get('executionWorldTrace') or {}
        if q['id']=='NEXT-O803-SA-CN-039' and n.get('termination')=='turn_limit' and t.get('terminationReason')=='turn_limit' and not t.get('failure') and (n.get('sourceGrade') or {}).get('state')=='unknown_no_physical_handoff':
            c=n.get('artifactCapture')or{}
            if c.get('protectedInput') and c.get('available') and c.get('parseSucceeded') and t.get('toolContextClosed') and n.get('attemptedModelCalls')==2:
                raw=h['modelOutput']
                if hashlib.sha256(raw.encode()).hexdigest()==(n.get('artifact') or {}).get('sha256'):
                    try:doc=decode(raw)
                    except (TypeError,ValueError,RecursionError):return unknown('invalid-receipt')
                    if not isinstance(doc,dict):return unknown('invalid-receipt')
                    if 'handoff'in doc and doc['handoff'] is None and doc.get('inputProtected') is True:
                        return unknown('turn_limit_no_handoff',False)
        return unknown('unobserved')
    if n and n.get('scoreObserved') is not True:return unknown('missing-observation')
    if h.get('humanReviewRequired') or any(str(z).startswith('GRADING_UNAVAILABLE:') for z in h.get('evidence',[])):return unknown('pending')
    score=h.get('totalScore')
    if type(score) not in (int,float) or not 0<=score<=100:return unknown('invalid')
    return dict(score=score,full=score==100,delivery=score==100,observed=True,reason='host')
