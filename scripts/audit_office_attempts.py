"""Read-only Office attempt ledger. Run against sealed batches, never infer tokens from text."""
import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import re
from office_storage import STORAGE, ensure_target


def load(path, expected=None):
    data = path.read_bytes()
    if expected and hashlib.sha256(data).hexdigest() != expected:
        raise ValueError(f'Evidence hash mismatch: {path}')
    return json.loads(data)


def usage(trace):
    row = {'trace': trace.parent.name+'/'+trace.name, 'elapsedMs': None,
           'inputTokens': None, 'outputTokens': None, 'reasoningTokens': None}
    with trace.open('rb') as f:
        last = None
        for line in f:
            if line.strip():
                last = line
    if last:
        event = json.loads(last)
        if event['event'] == 'terminal':
            d = event['diagnostic']
            row.update(elapsedMs=d['elapsedMs'], finish=d.get('providerFinishReason'), httpStatus=d.get('httpStatus'))
            for key in ('input', 'output'):
                if d.get(key+'UsageStatus') == 'provider':
                    row[key+'Tokens'] = d['usage'][key+'Tokens']
            if row['outputTokens'] is not None:
                row['reasoningTokens'] = d['usage'].get('reasoningTokens')
    return row


def audit(root):
    req = load(root/'request.json')
    item = dict(requestId=root.name, batchId=req['batchId'], caseId=req['caseId'], model=req['name'],
                modelConfigId=req['modelConfigId'], release=req['fileReleaseSha256'], manifest=req['manifestSha256'],
                state='unresolved', score=None, runId=None)
    traces = sorted(root.glob('turn-*/*.jsonl'), key=lambda p: (int(p.parent.name.split('-')[1]), str(p)))
    item['calls'] = [usage(t) for t in traces]
    item['missingUsage'] = sum(c['inputTokens'] is None or c['outputTokens'] is None for c in item['calls'])
    for key in ('elapsedMs','inputTokens','outputTokens','reasoningTokens'):
        known = [c[key] for c in item['calls'] if c[key] is not None]
        item[key] = sum(known) if known else None
    link = load(root/'execution-link.json') if (root/'execution-link.json').exists() else {}
    run = Path(link['stdout'].strip()).name if link.get('status') == 0 else None
    for filename in ('task-time-limit', 'invalid-tool-call', 'truncated-answer'):
        marker = root/(filename+'.json')
        if marker.exists():
            run = load(marker)['fileRun']
    if run:
        if Path(run).name != run:
            raise ValueError('Invalid run ID')
        directory = ensure_target(STORAGE/'runs'/run)
        record = load(directory/'execution.json')
        if (record['modelRequestId'],record['caseId'],record['batchId'],record['manifestSha256'],record['fileReleaseSha256']) != (
                root.name,item['caseId'],item['batchId'],item['manifest'],item['release']):
            raise ValueError('Mismatched execution: '+run)
        receipt = record.get('receiptSha256')
        evaluation = record.get('evaluationSha256')
        item.update(runId=run,receiptSha256=receipt,evaluationSha256=evaluation,decision=record['decision'],
                    reviewRunId=record.get('managedRunId'))
        if receipt:
            load(directory/'receipt/office-receipt.json',receipt)
        if evaluation:
            first = load(directory/'first-evaluation.json',evaluation)
            if first['trustedReceiptSha256'] != receipt:
                raise ValueError('Mismatched receipt: '+run)
            source = load(directory/'source-evaluation.json',first['sourceResultSha256'])
            item.update(sourceSha256=first['sourceResultSha256'],panel=bool(source.get('panel')))
        if receipt and evaluation:
            item['state']='delivered'
        elif not receipt and record['decision']=='fail':
            item['state']='no_deliverable'
    elif (root/'failure.json').exists():
        msg=load(root/'failure.json')['message']
        if re.search(r'prompt \(\d+ tokens\).*context \(\d+\)|context_length_exceeded',msg):
            item['state']='context_overflow'
        elif re.search(r'server_error|Model API error (?:5\d\d|429)',msg):
            item['state']='provider_error'
    return item


def ledger(batches, report=None):
    roots = sorted(d for d in STORAGE.glob('*-file-*') if (d/'request.json').is_file()
                   and load(d/'request.json').get('batchId') in batches)
    with ThreadPoolExecutor(max_workers=6) as pool:
        rows = list(pool.map(audit, roots))
    if report:
        scores = {r['id']:r for r in load(report)['data']['runs']}
        for item in rows:
            if not item['runId']:
                continue
            run = scores[item['runId']]
            for key in ('batchId','caseId','evaluationSha256','receiptSha256'):
                if run.get(key) != item.get(key):
                    raise ValueError('Unexpected report record: '+item['runId'])
            if not run.get('measurementIssue') and run.get('score'):
                item['score']=run['score']['totalScore']
    groups = defaultdict(list)
    for r in rows:
        groups[tuple(r[k] for k in ('batchId','modelConfigId','release','caseId'))].append(r)
    terminals = {r['requestId'] for r in rows if r['state'] not in ('provider_error','unresolved')}
    counts = Counter(r['state'] for r in rows)
    return dict(attempts=len(rows), states=dict(counts), tasks=len(groups), terminalAttempts=len(terminals),
                executions=sum(r['runId'] is not None for r in rows),
                missingBatches=sorted(set(batches)-{r['batchId'] for r in rows}),
                ambiguousTasks=[key for key,group in groups.items() if sum(r['requestId'] in terminals for r in group)!=1],
                rows=rows)


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('batches',nargs='+')
    parser.add_argument('--report',type=Path,help='Saved office file-results API response')
    args=parser.parse_args()
    result=ledger(args.batches,args.report)
    print(json.dumps(result,sort_keys=True,separators=(',',':')))
