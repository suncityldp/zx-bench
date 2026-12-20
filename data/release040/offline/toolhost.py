"""Offline host for trusted per-turn provider records. No network or model-reported state."""
import json
from engine import decode
from extension import locate,design,replay
WRITES={'ZX1100-AL-024':('adjust',{'type':'integer'}),'SA-CN-038':('pack',{'type':'array','items':{'type':'string'}}),'NEXT-O803-HA-CN-029':('retire',{'type':'string'})}
def schema(i):
    f,arm=locate(i)
    if not design(f,arm)[3]:raise ValueError('no tools')
    keys=[('read',{'type':'string'})]+([WRITES[f]] if f in WRITES else [])
    return [dict(name=k,description='arg 只传一项表名字符串，不传动作数组' if k=='read' else '单独一轮提交获准的实际操作',
      parameters=dict(type='object',properties=dict(arg=spec),required=['arg'],additionalProperties=False))for k,spec in keys]
def call(x):
    if type(x)!=dict:raise ValueError('tool call')
    ident=x.get('call_id',x.get('id'))
    fn=x.get('function',x)
    if type(ident)!=str or not ident or type(fn)!=dict or x.get('type','function')not in ('function_call','function'):raise ValueError('identity')
    args=fn.get('arguments')
    if type(args)==str:args=decode(args)
    if type(args)!=dict or set(args)!={'arg'} or type(fn.get('name'))!=str:raise ValueError('arguments')
    arg=args['arg']
    # c25.6 explicitly illustrated a read as a pair. Only unwrap that exact, read-only syntax.
    if fn['name']=='read' and type(arg)==str and arg.lstrip().startswith('['):
        pair=decode(arg)
        if type(pair)!=list or len(pair)!=2 or pair[0]!='read' or type(pair[1])!=str:raise ValueError('read pair')
        arg=pair[1]
    return ident,[fn['name'],arg]
def step(i,turns):
    """All-or-nothing for the current turn. Earlier turns are trusted host records only."""
    f,arm=locate(i)
    if not design(f,arm)[3] or type(turns)!=list or not 1<=len(turns)<=12:raise ValueError('turns')
    actions=[];history=[];ids=set()
    for turn in turns:
        if type(turn)!=list or not turn or len(actions)+len(turn)>12:raise ValueError('action limit')
        pairs=[call(x)for x in turn]
        if len(pairs)>1 and any(a[0]!='read'for _,a in pairs):raise ValueError('write must be separate')
        if f=='TC-CN-055' and not actions and len(pairs)>1:raise ValueError('ownership first')
        for ident,a in pairs:
            if ident in ids:raise ValueError('duplicate call id')
            ids.add(ident);actions.append(a)
        state=replay(f,arm,actions)
        feedback=[dict(call_id=k,output=v)for (k,_),v in zip(pairs,state['feedback'][-len(pairs):],strict=True)]
        history.append(feedback)
    return dict(actions=actions,history=history,replies=history[-1],remaining=12-len(actions))
def finish(i,turns,final=None):
    from extension import grade
    trace=step(i,turns)
    if final is None:return dict(full=None,score=None,reason='no continuation',gradedInPrimary=False)
    return grade(i,dict(actions=trace['actions'],final=final))
def protocol(i,turns,provider):
    """Return only the latest actual tool results on the provider-facing channel."""
    results=step(i,turns)['replies']
    data=[(t['call_id'],json.dumps(t['output'],ensure_ascii=False,allow_nan=False))for t in results]
    if provider=='responses':return [dict(type='function_call_output',call_id=k,output=v)for k,v in data]
    if provider=='chat':return [dict(role='tool',tool_call_id=k,content=v)for k,v in data]
    raise ValueError('provider')
