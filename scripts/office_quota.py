"""Validate elapsed provider downtime against original generation receipts."""
import json
import re


def quota_waits(directory, request):
    if request.get('quotaPolicy') != 'same-turn-429-v1':
        return {}
    waits = {}
    ids = set()
    previous = request['deadlineAt'] - request['params']['hardTimeoutMs']
    intervals = []
    for path in directory.glob('*-rate-limit.json'):
        name = path.name.removesuffix('-rate-limit.json')
        if not re.fullmatch(r'turn-\d+(?:-(?:rate|stream|provider)-retry-\d+)?', name):
            raise ValueError('Invalid office quota trace name')
        row = json.loads(path.read_bytes())
        traces = list((directory/name).glob('*.jsonl'))
        if len(traces) != 1:
            raise ValueError('Missing or ambiguous office quota trace')
        with traces[0].open(encoding='utf8') as stream:
            events = [json.loads(line) for line in stream]
        terminal = [r['diagnostic'] for r in events if r['event']=='terminal']
        start, end = row['start'], row['end']
        if (len(terminal)!=1 or terminal[0]['httpStatus']!=429 or row['httpStatus']!=429
                or not row['callId'] or row['callId'] in ids or terminal[0].get('journalError')
                or terminal[0].get('usage', {}).get('outputTokens', 0) != 0
                or any(r['event'] == 'tool_calls' and r['toolCalls'] for r in events)
                or terminal[0]['startedAtMs'] < previous or terminal[0]['elapsedMs'] < 0
                or terminal[0]['callId']!=row['callId'] or row['waitMs']!=900000
                or any(terminal[0]['observedChars'].values()) or terminal[0].get('observedToolArgumentChars')
                or terminal[0]['startedAtMs']+terminal[0]['elapsedMs']>start or end-start<900000
                or end>path.stat().st_mtime_ns//1000000+1000):
            raise ValueError('Invalid office quota evidence')
        ids.add(row['callId'])
        waits[name] = row['waitMs']
        intervals.append((start,end,terminal[0]['startedAtMs']))
    deadline = request['deadlineAt']
    for start,end,submitted in sorted(intervals):
        if start >= deadline or submitted < previous:
            raise ValueError('Overlapping or late office quota waits')
        deadline += 900000
        previous=end
    return waits
