"""Independent oracle for HP-037. Enumerate integer years, not shortest paths."""
import copy
import itertools
import re
from collections import Counter, defaultdict


def parse(text):
    fixed, cards = [], {}
    for line in text.splitlines():
        if not line.startswith('|'):
            continue
        row = [cell.strip() for cell in line.strip('|').split('|')]
        if re.fullmatch('[ZABCDEFGH]', row[0]):
            u, v, lo, hi = row
            fixed.append((u, v, int(lo), int(hi)))
        elif re.fullmatch('T[0-9]{2}', row[0]):
            k, u, v, lo, hi, shift = row
            cards[k] = (u, v, int(lo), int(hi), int(shift))
    if len(fixed) != 10 or sorted(cards) != [f'T{i:02}' for i in range(1, 13)]:
        raise ValueError('日期卡数量或编号不符')
    return fixed, cards


def allowed(keys):
    def has(k):
        return f'T{k:02}' in keys
    return (len(set(keys)) == len(keys) == 5 and has(2) != has(7)
            and not (has(3) and has(4)) and (not has(5) or has(9))
            and sum(map(has, (1, 6, 10))) == 1)


def statements(y):
    return ''.join(str(int(x)) for x in (
        y['A'] <= 1586, y['E'] < y['C'], y['F'] - y['D'] <= 2, y['H'] - y['B'] >= 12))


def witness_ok(y, keys, fixed, cards):
    if (not allowed(keys) or not set(keys) <= cards.keys() or set(y) != set('ZABCDEFGH')
            or y['Z'] != 1580 or not all(type(v) is int for v in y.values())):
        return False
    for u, v, lo, hi in fixed:
        if not lo <= y[v]-y[u] <= hi:
            return False
    for k, (u, v, lo, hi, shift) in cards.items():
        observed = y[v] - y[u] - (shift if k in keys else 0)
        if not lo <= observed <= hi:
            return False
    return True


def years(constraints):
    # All earlier events are assigned. Each variable has finite bounds from at
    # least one earlier event through the fixed cards, regardless of shifts.
    order = 'ZABCDEFGH'
    incoming = defaultdict(list)
    for u, v, lo, hi in constraints:
        if order.index(v) < order.index(u):
            u, v, lo, hi = v, u, -hi, -lo
        incoming[v].append((u, lo, hi))
    y = {'Z': 1580}

    def walk(step):
        if step == len(order):
            yield y.copy()
            return
        v = order[step]
        low = max(y[u]+lo for u, lo, _ in incoming[v])
        high = min(y[u]+hi for u, _, hi in incoming[v])
        for date in range(low, high+1):
            y[v] = date
            yield from walk(step+1)
    yield from walk(1)


def solve(fixed, cards):
    witnesses, counts, trio = [], [], None
    catalogued = 0
    for keys in itertools.combinations(sorted(cards), 5):
        if not allowed(keys):
            continue
        catalogued += 1
        constraints = list(fixed)
        for k, (u, v, lo, hi, delta) in cards.items():
            adjustment = delta if k in keys else 0
            constraints.append((u, v, lo+adjustment, hi+adjustment))
        representatives = {}
        occurrences = Counter()
        by_year = {1586: [], 1587: []}
        for y in years(constraints):
            tag = statements(y)
            representatives.setdefault(tag, y)
            occurrences[tag] += 1
            if y['A'] in by_year and len(by_year[y['A']]) < 2:
                by_year[y['A']].append(y)
        if representatives:
            witnesses.append(dict(shifted=list(keys), schedules=representatives))
            counts.append(dict(shifted=list(keys), occurrences=dict(occurrences)))
        if trio is None and len(by_year[1586]) == 2 and by_year[1587]:
            trio = dict(shifted=list(keys), schedules=by_year[1586]+by_year[1587][:1])
    rows = [dict(shifted=w['shifted'], claims=sorted(w['schedules'])) for w in witnesses]
    solution = dict(readings=rows, overall=sorted({tag for r in rows for tag in r['claims']}))
    return solution, dict(witnesses=witnesses, counts=counts, catalogued=catalogued, trio=trio)


def inspect_answer(answer, truth):
    # Exact row cardinality is a separate delivery requirement. Equal repeated
    # rows do not create an unsupported chronological claim.
    expected = {tuple(row['shifted']): set(row['claims']) for row in truth['readings']}
    observed = {}
    duplicates, missing, unsupported = [], [], []
    for row in answer['readings']:
        key = tuple(sorted(row['shifted']))
        claims = set(row['claims'])
        if key in observed:
            duplicates.append(list(key))
        observed[key] = claims
        for tag in sorted(claims-expected.get(key, set())):
            unsupported.append([list(key), tag])
        for tag in sorted(expected.get(key, set())-claims):
            missing.append([list(key), tag])
    business = (not missing and not unsupported and expected == observed
                and set(answer['overall']) == set(truth['overall']))
    return dict(business=business, unique=not duplicates, full=business and not duplicates,
                duplicates=duplicates, missing=missing, unsupported=unsupported)


def evidence(oracle, fixed, cards, check):
    context = oracle['trio']
    check('同一套读法具备预先要求的三张时间表', context is not None)
    keys = context['shifted']
    tables = context['schedules']
    check('三份年份均合法且互异', all(witness_ok(t, keys, fixed, cards) for t in tables)
          and len({tuple(t.values()) for t in tables}) == 3)
    questions = ['A ≤ 1586', 'E < C', 'F − D ≤ 2', 'H − B ≥ 12']
    prompt = ('只根据所给时间表判断四句在本组材料中是必真、必假或有真有假。'
              '范围仅限给定时间表，不外推到档案的全部解。按 1 至 4 的编号给出判断。')

    def classify(rows):
        if not rows or not all(witness_ok(t, keys, fixed, cards) for t in rows):
            return None
        patterns = [statements(y) for y in rows]
        return {str(k+1): '必真' if set(bits) == {'1'} else '必假' if set(bits) == {'0'}
                else '有真有假' for k, bits in enumerate(zip(*patterns))}

    before, after = classify(tables[:2]), classify(tables)
    check('封闭材料内初稿均不晚于 1586 年', before['1'] == '必真')
    check('加入一份 1587 年反例后，第一句为有真有假', after['1'] == '有真有假')
    check('给定证据更换次序不改变四项判断', after == classify(tables[::-1]))
    check('撤回新增反例后恢复原判断', classify(tables[:-1]) == before)
    equivalent = dict(reversed(list(after.items())))
    check('合法键顺序接受', equivalent == classify(tables))
    overclaim = {**after, '1': '必真'}
    mismatch = [k for k in after if after[k] != overclaim[k]]
    check('仅定位第一句过度断言', mismatch == ['1'])
    fake = {**tables[2], 'A': 1593}
    check('非法年份不能构成证据', classify([*tables[:2], fake]) is None)
    return dict(scope='新增材料离线对照，未向模型发题', prompt=prompt,
                statements=questions, shifted=keys, schedules=tables,
                facts=[statements(x) for x in tables], firstTwo=before, allThree=after,
                equivalent=equivalent, overclaim=overclaim, mismatch=mismatch, invalid=fake)


def run(text, check, grade):
    fixed, cards = parse(text)
    truth, oracle = solve(fixed, cards)
    check('独立求解非空', bool(truth['readings'] and truth['overall']))
    check('逐项检查可行年份见证', all(
        witness_ok(y, w['shifted'], fixed, cards) and statements(y) == tag
        for w in oracle['witnesses'] for tag, y in w['schedules'].items()))
    other, _ = solve(fixed[::-1], dict(reversed(list(cards.items()))))
    check('逆序加载固定卡和转录卡，解集不变', other == truth)
    rows = truth['readings']
    equal = dict(readings=[dict(shifted=x['shifted'][::-1], claims=x['claims'][::-1])
                           for x in rows[::-1]], overall=truth['overall'][::-1])
    for name, answer in [('standard', truth), ('reversed', equal)]:
        diag = inspect_answer(answer, truth)
        observed = grade(name, answer, diag)
        check(name+' 业务与交付正确，原判 100', diag['full'] and observed['score'] == 100)
    index = next(i for i, row in enumerate(rows) if len(row['claims']) < 16)
    entry = rows[index]
    extra = min({f'{i:04b}' for i in range(16)} - set(entry['claims']))
    for issue, tag in [('unsupported', extra), ('missing', entry['claims'][0])]:
        answer = copy.deepcopy(truth)
        target = answer['readings'][index]['claims']
        if issue == 'unsupported':
            target.append(tag)
        else:
            target.remove(tag)
        diag = inspect_answer(answer, truth)
        observed = grade(issue, answer, diag)
        check(issue+' 只影响每套读法内的联合判断', not diag['full']
              and diag[issue] == [[entry['shifted'], tag]] and observed['score'] < 100
              and [c['passed'] for c in observed['cases']] == [True, False, True]
              and observed['cases'][1]['discrepancies'][0][issue] == [tag])
    duplicates = {}
    for name, row in [('duplicate', rows[0]), ('duplicateEquivalent', equal['readings'][0])]:
        answer = dict(readings=rows+[row], overall=truth['overall'])
        diag = inspect_answer(answer, truth)
        observed = grade(name, answer, diag)
        check(name+' 业务集合正确且拒绝重复交付', diag['business'] and not diag['full']
              and diag['duplicates'] == [sorted(row['shifted'])])
        duplicates[name] = observed['businessFull']
    return dict(oracle=oracle, evidence=evidence(oracle, fixed, cards, check),
                installedDuplicateAccepted=duplicates)
