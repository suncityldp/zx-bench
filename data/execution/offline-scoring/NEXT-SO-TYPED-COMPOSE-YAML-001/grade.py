import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'python-case-batch-2a3486567e43'))
from pathlib import Path
from collections import deque
from program_batch import grade
import yaml

def canonical(roots):
    identities={}; pending=deque();graph=[]
    def mark(m):
        tag=id(m)
        if tag not in identities:
            identities[tag]=len(identities)
            pending.append(m)
        return identities[tag]
    names={k:mark(roots[k]) for k in sorted(roots)}
    while pending:
        m=pending.popleft()
        row={}
        for k,v in sorted(m.items()):
            if isinstance(v,dict):
                row[k]=['node',mark(v)]
            elif type(v) in (str,int,bool,type(None)):
                row[k]=['scalar',type(v).__name__,v]
            else:
                raise TypeError(f'Unsupported loaded value {type(v).__name__}')
        graph.append(row)
    return {'views':names,'nodes':graph}

def compare(item,output):
    if not isinstance(output,str) or len(output)>65536:
        return False,None
    try:
        # Mapping aliases can form cycles, so canonicalise using node identity.
        event_count=0;depth=0
        for event in yaml.parse(output,Loader=yaml.SafeLoader):
            event_count+=1
            if isinstance(event,(yaml.MappingStartEvent,yaml.SequenceStartEvent)):
                depth+=1
            if isinstance(event,(yaml.MappingEndEvent,yaml.SequenceEndEvent)):
                depth-=1
            if event_count>4096 or depth>80:
                return False,None
        actual=yaml.safe_load(output)
        if not isinstance(actual,dict) or not all(type(k) is str and isinstance(v,dict) for k,v in actual.items()):
            return False,None
        state=canonical(actual)
    except (yaml.YAMLError,TypeError,RecursionError):
        return False,None
    want=item['expected']
    if state==want:
        return True,None
    if state['views'].keys()!=want['views'].keys():
        return False,{'reason':'实际加载的发布文档遗漏或加入了错误的生效视图',
                       'actual':list(state['views']),'expected':list(want['views'])}
    x,y=state['nodes'],want['nodes']
    for i,(a,b) in enumerate(zip(x,y)):
        if a!=b:
            changed=next(k for k in sorted(a.keys()|b.keys()) if a.get(k)!=b.get(k))
            return False,{'reason':'YAML 实际加载后，某视图共享了错误的节点或获得了错误的值类型',
                          'node':i,'key':changed,'observed':a.get(changed),'required':b.get(changed)}
    return False,{'reason':'YAML 实际加载后，跨视图的对象共享或循环拓扑与最后一次合法变更不符',
                   'views':state['views'],'required':want['views'],'nodes':len(x),'requiredNodes':len(y)}

if __name__=='__main__':
    grade(compare)
