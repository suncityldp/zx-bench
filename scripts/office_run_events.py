"""Append operator/runner events without rewriting prior evidence; monotonic elapsed time."""
import argparse,json,time
from datetime import datetime,timezone
from pathlib import Path

EVENTS=['task_submitted','artifact_ready','permission_requested','permission_resolved','operator_intervention','environment_error','dependency_setup_started','dependency_setup_finished','attempt_finished']
def append(directory,event,detail):
    if event not in EVENTS:raise ValueError('Unknown event')
    path=directory/'events.jsonl';now=time.monotonic_ns();prior=[]
    if path.exists():prior=[json.loads(line) for line in path.read_text(encoding='utf-8').splitlines()]
    if prior and prior[-1]['event']=='attempt_finished':raise ValueError('Attempt already closed; use a new attempt')
    if not prior and event!='task_submitted':raise ValueError('First event must be task_submitted')
    item={'sequence':len(prior)+1,'event':event,'observedAt':datetime.now(timezone.utc).isoformat(),'monotonicNs':now,'detail':detail}
    if prior and now<prior[-1]['monotonicNs']:raise ValueError('Monotonic clock reset; split attempt environment')
    report={'eventCount':len(prior)+1,'endToEndSeconds':(now-(prior[0]['monotonicNs'] if prior else now))/1e9,'permissionWaitSeconds':0,'dependencySetupSeconds':0,'interventionCount':0,'unclosedIntervals':[]}
    active={}
    for e in [*prior,item]:
        if e['event']=='operator_intervention':report['interventionCount']+=1
        for start,end,key in [('permission_requested','permission_resolved','permissionWaitSeconds'),('dependency_setup_started','dependency_setup_finished','dependencySetupSeconds')]:
            if e['event']==start:
                if start in active:raise ValueError('Nested interval must be resolved explicitly')
                active[start]=e['monotonicNs']
            if e['event']==end:
                if start not in active:raise ValueError('End event without start')
                report[key]+=(e['monotonicNs']-active.pop(start))/1e9
    report['unclosedIntervals']=list(active)
    with path.open('a',encoding='utf-8') as f:f.write(json.dumps(item,ensure_ascii=False)+'\n')
    return report
def main():
    p=argparse.ArgumentParser();p.add_argument('directory',type=Path);p.add_argument('event',choices=EVENTS);p.add_argument('--detail',default='');a=p.parse_args();print(json.dumps(append(a.directory,a.event,a.detail),ensure_ascii=False))
if __name__=='__main__':main()
