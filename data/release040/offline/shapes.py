"""Extra data-only checks. Schema tests never resolve external resources."""
import csv
import io
import subprocess
import json
import sys
import re
from decimal import Decimal, InvalidOperation
from collections import Counter

from jsonschema import Draft202012Validator
from jsonschema.validators import extend
from jsonschema.exceptions import ValidationError
from jsonschema.exceptions import SchemaError
from referencing import Registry
from referencing.exceptions import Unresolvable


def catalog(text, q):
    s = text.strip()
    m = re.fullmatch(r'```csv\s*\n(.*)\n```', s, re.S | re.I)
    try:
        reader = csv.DictReader(io.StringIO(m[1] if m else s), strict=True)
        data = list(reader)
    except csv.Error:
        return {'CSV': False}
    good = Counter(reader.fieldnames or []) == Counter(q['headers'])
    if not good:
        return {'表头': False}
    rows = {row['SKU']: row for row in data}
    parts = {'商品集': sorted(rows) == sorted(row[0] for row in q['expected']) and len(rows) == len(data)}
    for row in q['expected']:
        name = row[0]
        for key, v in zip(q['headers'][1:], row[1:]):
            actual = rows.get(name, {}).get(key)
            try:
                matches = Decimal(actual) == Decimal(v) if key == '价格' else actual == v
            except (InvalidOperation, TypeError):
                matches = False
            parts[name+'/'+key] = matches
    return parts


def schema_checks(q, outputs):
    # Each submitted schema set is untrusted data. Bound wall time and per-process commit.
    try:
        proc = subprocess.run([sys.executable, '-I', '-B', '-X', 'utf8', __file__],
                              input=json.dumps([q, outputs]).encode(), capture_output=True, timeout=12)
    except subprocess.TimeoutExpired:
        return {'独立复算超时': None}
    if proc.returncode == 42:
        return {'独立复算内存上限': None}
    if proc.returncode:
        raise RuntimeError(proc.stderr[-300:])
    return json.loads(proc.stdout)


def bounded_worker():
    import win32api
    import win32job
    from uuid import uuid4
    job = win32job.CreateJobObject(None, 'zxbench-offline-' + uuid4().hex)
    kind = win32job.JobObjectExtendedLimitInformation
    limits = win32job.QueryInformationJobObject(job, kind)
    limits['ProcessMemoryLimit'] = 256 * 1024**2
    limits['BasicLimitInformation']['LimitFlags'] |= win32job.JOB_OBJECT_LIMIT_PROCESS_MEMORY
    win32job.SetInformationJobObject(job, kind, limits)
    win32job.AssignProcessToJobObject(job, win32api.GetCurrentProcess())
    try:
        print(json.dumps(evaluate(*json.load(sys.stdin))))
    except MemoryError:
        sys.exit(42)


def short_properties(validator, properties, instance, schema):
    # For the finite vocabulary in the large receipt, sibling constraints are conjunctive.
    # Don't recurse into "next" when "step" already contradicts this transition.
    errors = Draft202012Validator.VALIDATORS['properties'](validator, properties, instance, schema)
    first = next(errors, None)
    if first is not None:
        yield first


def short_one(validator, choices, instance, schema):
    hits = 0
    for branch in choices:
        hits += next(validator.descend(instance, branch), None) is None
        if hits > 1:
            break
    if hits != 1:
        yield ValidationError('oneOf')


Fast = extend(Draft202012Validator, {'properties': short_properties, 'oneOf': short_one})


def evaluate(q, outputs):
    parts = {}
    if len(outputs) != len(q['groups']):
        return {}
    for g, candidate in zip(q['groups'], outputs):
        label = g['id']
        if type(candidate) is not dict or '$schema' not in candidate:
            parts[label+'/缺必需的方言或未返回'] = False
            continue
        if candidate['$schema'] != 'https://json-schema.org/draft/2020-12/schema':
            parts[label+'/方言'] = None
            continue
        try:
            # A new empty Registry has no retrieval callback, including for unknown URIs.
            if not Draft202012Validator(Draft202012Validator.META_SCHEMA).is_valid(candidate):
                parts[label+'/非法 Schema'] = False
                continue
            engine = Fast if 'same-alias-different-channel' == q['groups'][0]['id'] else Draft202012Validator
            checker = engine(candidate, registry=Registry())
            if engine is Fast:
                standard = Draft202012Validator(candidate, registry=Registry())
                for record in ({'active': [], 'chain': None}, {'active': [], 'chain': None, 'note': 'x'}):
                    if standard.is_valid(record) != checker.is_valid(record):
                        raise RuntimeError('schema crosscheck')
            ordered = sorted(enumerate(g['checks']), key=lambda item: len(str(item[1])))
            for n, (record, expected) in ordered:
                parts[f'{label}/{n+1}'] = checker.is_valid(record) is expected
                if not parts[f'{label}/{n+1}']:
                    break
        except SchemaError:
            parts[label+'/非法 Schema'] = False
        except (Unresolvable, RecursionError, ValueError, re.error):
            parts[label+'/未决'] = None
    return parts


def operation(i, q, obj, raw, data, carrier, equal, compare, finish):
    if i == 'NEXT-O803-SO-CN-011':
        parts = catalog(raw, q)
        return finish(parts, '逐商品核对 CSV，保留引号内换行，允许行列换序、等价价格', 'CSV 报送', True)
    if 'NEXT-SC-' in i and 'groups' in q:
        if i.endswith('WORKFLOW-TUPLE-SCHEMA-001'):
            if type(obj) is not dict:
                return
            schemas = [obj] * len(q['groups'])
        elif isinstance(data.get('stdout'), list):
            schemas = []
            for item in data['stdout']:
                value = item.get('result')
                if 'VERSIONED' in i and isinstance(value, dict):
                    value = value.get('schema')
                schemas.append(value)
        else:
            return
        parts = schema_checks(q, schemas)
        if parts:
            return finish(parts, '核对实交 Schema，各组遇首个反例即停。额外见证与任意深度未认证',
                          '验证器复算', certain='VERSIONED' not in i)
    if type(obj) is not dict or type(q) is not dict:
        return
    if 'expectedRows' in q and 'businessFields' in q:
        rows = obj.get(q['answerKey'])
        if not isinstance(rows, list) or any(type(r) is not dict for r in rows):
            return
        idcol = q['idField']
        mapped = {str(r.get(idcol)): r for r in rows}
        parts = {'行集': len(rows) == len(mapped) and set(mapped) == {str(r[idcol]) for r in q['expectedRows']}}
        for exp in q['expectedRows']:
            k = str(exp[idcol])
            for name in q['businessFields']:
                a = mapped.get(k, {})
                parts[k+'/'+name] = name in a and equal(a[name], exp[name])
        return finish(parts, '按行号复核业务字段，编号表示与其他汇总另核', '行合同', certain='expectedSummary' not in q)
    if i in ('NEXT-NT-RAW-UTF8-HEADER-ENCODING-001','NEXT-HR-TIME-SCOPE-001'):
        gold, = q['requirements']['assertions']
        if gold['pointer'] != '':
            raise ValueError(i)
        parts = {k: k in obj and equal(v, obj[k]) for k, v in gold['expected'].items()}
        parts['字段集'] = set(obj) == set(gold['expected'])
        return finish(parts, '按完整对象断言核对，键序无关', '原始 JSON', carrier == '对象')
    if i.endswith('HP-044'):
        parts = {'history': sorted(obj.get('history', [])) == sorted(q['history'])}
        for k, v in q['exhibits'].items():
            if k in obj.get('exhibits', {}):
                parts[k] = True if equal(v, obj['exhibits'][k]) else None
        return finish(parts, '史实按集合，路径与合同不同且不能排除等价时暂留未知', '展签合同',
                      certain=len(parts) == len(q['exhibits'])+1)
    if i.endswith('HP-049'):
        parts = {k: equal(obj.get(k), q[k]) for k in ('total_trees','sister_trees')}
        return finish(parts, '核对树总数与姐妹树数。其余构造未独立验证', '枚举数量', certain=False)
    if i.endswith('FR-005'):
        parts = {k: equal(obj.get(k,{}).get('gap'), v) for k,v in q['gaps'].items()}
        return finish(parts, '核查差值端点。达界构造另验', '端点', certain=False)
    if i == 'NEXT-SO-DTS-AUDIT-LEDGER-WHOLE49-001' and type(obj.get('ledger')) is list:
        wanted = q['answer']
        parts = {k: obj.get(k) == wanted[k] for k in ('accountId', 'currency')}
        mapped = {e['sumFact']: e for e in obj['ledger']}
        for entry in wanted['ledger']:
            key = entry['sumFact']
            a = mapped.get(key)
            parts[key] = False if a is None or a['bound'] != entry['bound'] else True if equal(a,entry) else None
        return finish(parts, '比对账户、币种与账本绑定，明细表示差异和汇总待核', '账本', certain=False)
    if i == 'NEXT-HR-COUNT-CLOCK-EXPOSURE-001':
        parts = {k: True if equal(obj.get(k), v) else None for k, v in q['expected'].items()}
        if not isinstance(obj.get('exposure'), dict):
            parts['exposure'] = False
        return finish(parts, '核对暴露记录结构及读数。等值比例与多解构造未作否定判断', '区间字段', certain=False)


if __name__ == '__main__':
    bounded_worker()
