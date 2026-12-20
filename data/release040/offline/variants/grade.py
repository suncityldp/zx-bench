import re
"""离线只读题库。交互只更新内存中的本题流水，禁止执行答卷或题包携带的代码。"""
import csv
import hashlib
import io
import json
from copy import deepcopy
from pathlib import Path

_BANK = None


def _bank():
    global _BANK
    if _BANK is None:
        _BANK = json.loads(Path(__file__).with_name('cases.json').read_text('utf8'))
    return _BANK


def catalog():
    """source、arm、id 仅供组织者配对，向受测方提供 prompt 和 tools。"""
    return [deepcopy({k: task[k] for k in ('id', 'source', 'arm', 'prompt', 'tools')})
            for task in _bank().values()]


def canon(obj):
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False)


def _unique(items):
    if len(dict(items)) != len(items):
        raise ValueError('duplicate keys')
    return dict(items)


def parse(fmt, text):
    if not isinstance(text, str):
        raise ValueError('expected string')
    if fmt == 'json':
        return json.loads(text, object_pairs_hook=_unique)
    if fmt == 'csv':
        rows = csv.reader(io.StringIO(text, newline=''), strict=True)
        header = next(rows, [])
        if not header or len(set(header)) != len(header):
            raise ValueError('invalid header')
        return [dict(zip(header, row, strict=True)) for row in rows]
    if fmt == 'text':
        return text.replace('\r\n', '\n').replace('\r', '\n').strip()
    raise ValueError(fmt)


def _signature(tool, args):
    return tool, canon(args)


class _World:
    def __init__(self, task):
        self.task = task
        self.pending = deepcopy(task['stages'])
        self.repeat = {}
        self.ledger = []
        self.failure = None
        self.verified = False
        self.receipt = None

    def fail(self, reason):
        self.failure = self.failure or reason
        return dict(error=self.failure)

    def call(self, tool, args):
        if self.failure:
            return dict(error=self.failure)
        if not isinstance(tool, str) or not isinstance(args, dict):
            return self.fail('invalid-call')
        if tool == 'verify' and not args and self.task['final'] is None and not self.pending:
            self.verified = True
            material = canon([self.task['source'], self.ledger])
            self.receipt = hashlib.sha256(material.encode()).hexdigest()[:20]
            return dict(receipt=self.receipt, ledger=deepcopy(self.ledger))

        if self.task.get('directoryAlias') and tool=='review' and self.pending:
            e=self.pending[0][0]
            if e['tool']=='review' and e['args']['decision']=='cache-only' and args.get('path')==e['args']['path'].rstrip('/'):
                args=dict(args,path=e['args']['path'])
        if (tool=='calculator' and self.task.get('margin') and len(self.pending)==1
            and self.pending[0][0]['tool']=='report' and not getattr(self,'used_margin',False)):
            a,b,c=[e['result'] for e in self.task['stages'][0]]
            expr=args.get('expression')
            if (set(args)=={'expression'} and type(expr)==str and len(expr)<=128 and a>0
                and not re.search('[0-9] +[0-9]',expr) and expr.replace(' ','') in {
                    f'({a}-{x}-{y})/{a}*100' for x,y in [(b['amount'],c),(c,b['amount'])]}):
                self.used_margin=True
                return (a-b['amount']-c)*100/a
            return self.fail('unexpected-action-or-arguments')
        if tool == 'calculator' and 'allowedSum' in self.task and len(self.pending)==1:
            expr=args.get('expression')
            if (not getattr(self,'used_sum',False) and set(args)=={'expression'} and
                type(expr)==str and len(expr)<=128 and
                all(re.fullmatch('[0-9]{1,9}',x.strip(' ')) for x in expr.split('+'))):
                nums=sorted(int(x) for x in expr.split('+'))
                if nums==self.task['allowedSum']:
                    self.used_sum=True
                    return sum(nums)
            return self.fail('unexpected-action-or-arguments')
        if (self.task.get('cityAlias') and tool=='forecast' and set(args)=={'city'}
            and args['city'] in ('Tokyo','東京')):
            args=dict(city='东京')
        key = _signature(tool, args)
        for e in (self.pending[0] if self.pending else []):
            if _signature(e['tool'], e['args']) != key:
                continue
            if e['write']:
                self.ledger.append(dict(op=tool, **deepcopy(args)))
                self.repeat.clear()
            elif tool not in ('follow', 'poll', 'part', 'policy'):
                self.repeat[key] = e['result']
            self.pending[0].remove(e)
            if not self.pending[0]:
                self.pending.pop(0)
            return deepcopy(e['result'])
        if key in self.repeat and not self.verified:
            return deepcopy(self.repeat[key])
        return self.fail('unexpected-action-or-arguments')

    def result(self, answer):
        if not isinstance(answer, dict) or set(answer) != {'calls', 'finalMessage'}:
            return 'invalid-transcript'
        if not isinstance(answer['calls'], list) or not isinstance(answer['finalMessage'], str):
            return 'invalid-transcript'
        for entry in answer['calls']:
            if not isinstance(entry, dict) or set(entry) != {'tool', 'args'}:
                return 'invalid-event'
            self.call(entry['tool'], entry['args'])
            if self.failure:
                return self.failure
        if self.pending:
            return 'missing-action'
        if self.task['final'] is None:
            if not self.verified:
                return 'missing-verification'
            if self.receipt != answer['finalMessage'].strip():
                return 'receipt-mismatch'
        elif canon(parse('json', answer['finalMessage'])) != canon(self.task['final']):
            return 'final-mismatch'
        return 'ok'


def open_world(id):
    task = _bank()[id]
    if task['format'] != 'actions':
        raise ValueError('no tools')
    return _World(task)


def grade(id, answer):
    task = _bank()[id]
    try:
        if task['format'] == 'actions':
            reason = open_world(id).result(answer)
        else:
            parsed = parse(task['format'], answer)
            reason = 'ok' if canon(parsed) == canon(task['expected']) else 'content-mismatch'
    except (ValueError, TypeError, OverflowError, RecursionError, csv.Error):
        reason = 'malformed-answer'
    return dict(score=100 if reason == 'ok' else 0, full=reason == 'ok', reason=reason)
