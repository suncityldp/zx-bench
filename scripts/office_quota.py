"""Validate elapsed provider downtime against original generation receipts."""
import json
import re


def quota_waits(directory, request):
    if request.get('quotaPolicy') != 'same-turn-429-v1':
        return {}
    waits = {}
    previous = 0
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
                or terminal[0]['callId']!=row['callId'] or row['waitMs']!=900000
                or any(terminal[0]['observedChars'].values()) or terminal[0].get('observedToolArgumentChars')
                or terminal[0]['startedAtMs']+terminal[0]['elapsedMs']>start or end-start<900000
                or end>path.stat().st_mtime_ns//1000000+1000):
            raise ValueError('Invalid office quota evidence')
        waits[name] = row['waitMs']
        intervals.append((start,end))
    for start,end in sorted(intervals):
        if start<previous:
            raise ValueError('Overlapping office quota waits')
        previous=end
    return waits
