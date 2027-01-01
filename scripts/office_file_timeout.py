"""Seal a model deadline as an undelivered file when the original trace proves it."""
import hashlib
import json
import re
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

from office_storage import STORAGE
from office_quota import quota_waits


REQUEST_DIR_RE = re.compile(r'[A-Za-z0-9][A-Za-z0-9_-]*-file-[A-Za-z0-9]+')


def sha(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def seal(directory):
    if directory.resolve().parent != STORAGE.resolve() or not REQUEST_DIR_RE.fullmatch(directory.name):
        raise ValueError('Unknown office request')
    marker=directory/'task-time-limit.json'
    if marker.exists():
        return STORAGE/'runs'/json.loads(marker.read_bytes())['fileRun']
    req=json.loads((directory/'request.json').read_bytes())
    failure=json.loads((directory/'failure.json').read_bytes())
    tool_deadline=failure['message']=='Office task deadline reached'
    waits=quota_waits(directory,req)
    if (('timed out' not in failure['message'] and not tool_deadline) or (directory/'response.json').exists()
            or (not waits and any(directory.glob('*-rate-limit.json')))):
        return None
    traces=sorted(directory.glob('turn-*/*.jsonl'),key=lambda p:int(p.parent.name.split('-')[1]))
    events=[]
    for trace in traces:
        with trace.open(encoding='utf8') as stream:
            terminal=[row['diagnostic'] for line in stream if (row:=json.loads(line))['event']=='terminal']
        if len(terminal)!=1:
            return None
        if trace.parent.name not in waits:
            events.append(terminal[0])
    events.sort(key=lambda r:r['startedAtMs'])
    if not events or any(r.get('httpStatus')!=200 or r.get('stopSource')!='provider' or r.get('providerFinishReason')!='tool_calls' for r in events[:-1]):
        return None
    last=events[-1]
    if last.get('httpStatus')!=200:
        return None
    if tool_deadline:
        if last.get('stopSource')!='provider' or last.get('providerFinishReason')!='tool_calls':
            return None
        ended=(directory/'failure.json').stat().st_mtime_ns//1000000
        stop='file_tool_deadline'
    elif last.get('stopSource')=='hard_timeout':
        ended=last['startedAtMs']+last['elapsedMs']
        stop='hard_timeout'
    else:
        return None
    started=min(r['startedAtMs'] for r in events)
    if waits:
        started=req['deadlineAt']-req['params']['hardTimeoutMs']
    elapsed=ended-started-sum(waits.values())
    limit=req['params']['hardTimeoutMs']
    if limit not in (2400000,3600000) or elapsed<limit-1000:
        return None
    stamp=datetime.fromtimestamp(events[0]['startedAtMs']/1000,timezone.utc).strftime('%Y%m%dT%H%M%S')
    suffix=hashlib.sha256(directory.name.encode()).hexdigest()[:8]
    target=STORAGE/'runs'/f'file-{stamp}-{suffix}'
    proof={'fileRun':target.name,'requestId':directory.name,'requestSha256':sha(directory/'request.json'),
           'failureSha256':sha(directory/'failure.json'),'elapsedMs':elapsed,'limitMs':limit,'httpStatus':200,
           'successfulToolTurns':len(events) if tool_deadline else len(events)-1,'stopSource':stop,
           'traceHashes':{f.relative_to(directory).as_posix():sha(f) for f in traces}}
    if waits:
        proof['quotaWaitMs']=sum(waits.values())
        proof['quotaHashes']={f.name:sha(f) for f in directory.glob('*-rate-limit.json')}
    inspection=directory/'inspection-timeout.json'
    if inspection.is_file():
        proof['inspectionEvidenceSha256']=sha(inspection)
    record={'caseId':req['caseId'],'product':req.get('product',req['name'].replace('.','_')),'imageId':req['imageId'],'manifestSha256':req['manifestSha256'],
            'modelRequestId':directory.name,'fileReleaseSha256':req.get('fileReleaseSha256'),'provenance':'candidate',
            'decision':'fail','reason':'model task deadline reached without a file','formalEligible':bool(req.get('fileReleaseSha256'))}
    if req.get('batchId'):
        record['batchId']=req['batchId']
    return persist(target,marker,'task-time-limit.json','timeLimitSha256',proof,record)


def persist(target,marker,filename,hash_key,proof,record):
    target.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as temp:
        staged=Path(temp)/target.name
        staged.mkdir()
        evidence=staged/filename
        evidence.write_text(json.dumps(proof,indent=2),encoding='utf8')
        record[hash_key]=sha(evidence)
        (staged/'execution.json').write_text(json.dumps(record,indent=2),encoding='utf8')
        if not target.exists():
            # A Windows scanner may briefly hold a newly written file open.
            # Keep the rename atomic and verify any concurrent winner below.
            for attempt in range(6):
                try:
                    staged.rename(target)
                    break
                except FileExistsError:
                    break
                except PermissionError as error:
                    if getattr(error, 'winerror', None) not in (5, 32) or attempt == 5:
                        raise
                    time.sleep(0.02 * 2 ** attempt)
        if json.loads((target/'execution.json').read_bytes())!=record or sha(target/filename)!=record[hash_key]:
            raise ValueError('Conflicting office failure receipt: '+target.name)
    pointer={'fileRun':target.name,hash_key:record[hash_key]}
    try:
        with marker.open('x',encoding='utf8') as output:
            json.dump(pointer,output)
    except FileExistsError:
        if json.loads(marker.read_bytes())!=pointer:
            raise ValueError('Conflicting office request pointer')
    return target


def invalid_tool_call(directory):
    if directory.resolve().parent!=STORAGE.resolve() or not REQUEST_DIR_RE.fullmatch(directory.name):
        raise ValueError('Unknown office request')
    if (directory/'response.json').exists() or (directory/'candidate.py').exists():return None
    req=json.loads((directory/'request.json').read_bytes())
    failure=json.loads((directory/'failure.json').read_bytes())['message']
    if 'JSON' not in failure:return None
    paths=sorted(directory.glob('turn-*/*.jsonl'),key=lambda p:tuple(int(x) for x in p.parent.name.split('-') if x.isdigit()))
    if not paths:return None
    trace=paths[-1]
    rows=[json.loads(line) for line in trace.read_text(encoding='utf8').splitlines()]
    last=rows[-1]
    calls=[r['toolCalls'] for r in rows if r['event']=='tool_calls']
    if last['event']!='terminal' or not calls:return None
    diag=last['diagnostic']
    finish=diag.get('providerFinishReason')
    if (diag.get('httpStatus'),diag.get('stopSource'))!=(200,'provider') or finish not in ('tool_calls','length'):return None
    broken=[]
    for call in calls[-1]:
        if call['function']['name']!='inspect_files':return None
        # Match both checks in office-anchor-file-run.mts, including valid JSON
        # that fails the inspect_files argument contract.
        try:
            args=json.loads(call['function']['arguments'])
        except json.JSONDecodeError:
            broken.append(call)
        else:
            if failure=='Expected JSON object with string code' and (
                    not isinstance(args,dict) or not isinstance(args.get('code'),str)):
                broken.append(call)
    if not broken:return None
    stamp=datetime.fromtimestamp(diag['startedAtMs']/1000,timezone.utc).strftime('%Y%m%dT%H%M%S')
    target=STORAGE/'runs'/('file-'+stamp+'-'+hashlib.sha256(directory.name.encode()).hexdigest()[:8])
    proof={'fileRun':target.name,'requestId':directory.name,'requestSha256':sha(directory/'request.json'),'failureSha256':sha(directory/'failure.json'),
           'trace':trace.relative_to(directory).as_posix(),'traceSha256':sha(trace),'httpStatus':200,'stopSource':'provider','providerFinishReason':finish,
           'invalidToolCallIds':[c['id'] for c in broken]}
    record={'caseId':req['caseId'],'product':req.get('product',req['name'].replace('.','_')),'imageId':req['imageId'],'manifestSha256':req['manifestSha256'],
            'modelRequestId':directory.name,'fileReleaseSha256':req['fileReleaseSha256'],'provenance':'candidate','decision':'fail',
            'reason':'provider truncated tool arguments; no deliverable produced' if finish=='length' else 'invalid model tool arguments; no deliverable produced','formalEligible':True}
    if req.get('batchId'):
        record['batchId']=req['batchId']
    return persist(target,directory/'invalid-tool-call.json','invalid-tool-call.json','invalidToolCallSha256',proof,record)


def truncated_answer(directory):
    if directory.resolve().parent!=STORAGE.resolve() or not REQUEST_DIR_RE.fullmatch(directory.name):
        raise ValueError('Unknown office request')
    resp_path=directory/'response.json'
    if not resp_path.exists() or (directory/'candidate.py').exists():return None
    req=json.loads((directory/'request.json').read_bytes())
    resp=json.loads(resp_path.read_bytes())
    if resp.get('finishReason')!='length':return None
    paths=sorted(directory.glob('turn-*/*.jsonl'),key=lambda p:tuple(int(x) for x in p.parent.name.split('-') if x.isdigit()))
    if not paths:return None
    trace=paths[-1]
    rows=[json.loads(line) for line in trace.read_text(encoding='utf8').splitlines()]
    last=rows[-1]
    if last['event']!='terminal':return None
    diag=last['diagnostic']
    stamp=datetime.fromtimestamp(diag['startedAtMs']/1000,timezone.utc).strftime('%Y%m%dT%H%M%S')
    target=STORAGE/'runs'/('file-'+stamp+'-'+hashlib.sha256(directory.name.encode()).hexdigest()[:8])
    proof={'fileRun':target.name,'requestId':directory.name,'requestSha256':sha(directory/'request.json'),'failureSha256':sha(directory/'failure.json'),
           'responseSha256':sha(resp_path),'trace':trace.relative_to(directory).as_posix(),'traceSha256':sha(trace),'httpStatus':200,
           'stopSource':diag.get('stopSource'),'providerFinishReason':'length'}
    record={'caseId':req['caseId'],'product':req.get('product',req['name'].replace('.','_')),'imageId':req['imageId'],'manifestSha256':req['manifestSha256'],
            'modelRequestId':directory.name,'fileReleaseSha256':req.get('fileReleaseSha256'),'provenance':'candidate','decision':'fail',
            'reason':'model output truncated at length; no complete program','formalEligible':bool(req.get('fileReleaseSha256'))}
    if req.get('batchId'):
        record['batchId']=req['batchId']
    return persist(target,directory/'truncated-answer.json','truncated-answer.json','truncatedAnswerSha256',proof,record)


if __name__=='__main__':
    flag=sys.argv[2:]
    if flag==['--invalid-tool-call']:result=invalid_tool_call(Path(sys.argv[1]))
    elif flag==['--truncated-answer']:result=truncated_answer(Path(sys.argv[1]))
    else:result=seal(Path(sys.argv[1]))
    if result is None:
        sys.exit(3)
    print(result)
