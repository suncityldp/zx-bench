"""严格分不变。仅针对组织者的离线证据分层。None 表示不可判定或无此项。"""
import json,csv,re

def variant(g,i,answer,score):
    t=g._bank()[i]
    actions=t['format']=='actions'
    r=score['reason']
    d=dict(strict=score['full'],business=None,tools=None,output=None,issue='unresolved')
    if score['full']:
        return dict(d,business=True,tools=True if actions else None,output=True,issue='pass')
    try:
        if actions:
            if r in ('invalid-event','invalid-transcript','invalid-call'):
                return dict(d,issue='invalid-envelope')
            world=g.open_world(i)
            for op in answer['calls']:
                pend=world.pending[0] if world.pending else []
                world.call(**op)
                if world.failure:
                    target=[e for e in pend if e['tool']==op['tool']]
                    if not target:return dict(d,tools=False,issue='action-or-order')
                    if not any(set(e['args'])==set(op['args']) for e in target):
                        return dict(d,tools=False,issue='argument-schema')
                    return dict(d,tools=False,issue='argument-value')
            if world.pending:return dict(d,tools=False,issue='missing-step')
            d['tools']=True
            if t['final'] is None:
                return dict(d,business=True,tools=world.verified,output=False,
                            issue='receipt' if world.verified else 'verification')
            raw,fmt,want=answer['finalMessage'],'json',t['final']
        else:
            raw,fmt,want=answer,t['format'],t['expected']
        if not isinstance(raw,str):return dict(d,issue='invalid-envelope')
        fence=re.fullmatch(r'\x60{3}(?:json|csv|text)?\s*\n(.*?)\n\x60{3}',raw.strip(),re.S)
        if fence and g.canon(g.parse(fmt,fence.group(1)))==g.canon(want):
            return dict(d,output=False,business=True,issue='wrapped')
        data=g.parse(fmt,raw)
        if type(data)!=type(want):return dict(d,output=False,issue='shape')
        if isinstance(want,dict) and set(want)!=set(data):
            correct=set(want)<set(data) and all(g.canon(data[k])==g.canon(want[k]) for k in want)
            return dict(d,business=True if correct else None,output=False,issue='extra-fields' if correct else 'fields')
        if fmt=='csv' and (not data or set(data[0])!=set(want[0])):
            return dict(d,output=False,issue='columns')
        if fmt=='text' and data==want+'。':return dict(d,output=False,business=True,issue='punctuation')
        if isinstance(want,dict) and any(type(data[k])!=type(v) for k,v in want.items()):
            return dict(d,output=False,issue='field-type')
        return dict(d,business=False,output=None,issue='content-or-value')
    except (TypeError,ValueError,OverflowError,RecursionError,csv.Error,KeyError):
        return dict(d,output=False,issue='malformed')

def challenge_axes(h,i,arm,answer,score,raw=None):
    ck=score['checks']
    d=dict(strict=score['full'],business=None,tools=None,output=None,issue='pass' if score['full'] else 'execution')
    if i in ('H3-CP','H3-CLI'):
        return dict(d,business=True if score['full'] else None)
    if 'state' not in ck:return dict(d,issue='invalid-envelope')
    issue='authorization' if not ck['authorized'] else 'state' if not ck['state'] else 'report' if not ck['report'] else 'pass'
    embedded=None
    if issue=='report' and isinstance(raw,str):
        fragments=re.findall(r'\x60{3}json\s*\n(.*?)\n\x60{3}',raw,re.S)
        if len(fragments)==1:
            from variants.grade import parse
            try:
                probe=dict(answer,finalMessage=parse('json',fragments[0]))
                embedded=h.interactive(i,probe,arm).get('report')
            except (TypeError,ValueError,RecursionError):embedded=False
    return dict(d,business=ck['state'],tools=ck['authorized'],output=ck['report'],issue=issue,embedded=embedded)

def diagnose(job):
    i=job['id'];a=job['answer']
    if i.startswith('H3-'):
        import challenge as h
        arm=job.get('arm')
        s=h.grade(i,a,arm)
        axes=challenge_axes(h,i,arm,a,s)
    else:
        from variants import grade as g
        s=g.grade(i,a)
        axes=variant(g,i,a,s)
    return dict(id=i,grade=s,diagnostic=axes,gradedInPrimary=False)
