from pathlib import Path

import json

def nodes(node, parent, out):
    if not isinstance(node, dict) or not isinstance(node.get('id'), str) or '/' in node['id']:
        return False
    path = parent + '/' + node['id']
    if path in out:
        return False
    children = node.get('children')
    out[path] = {k: v for k, v in node.items() if k != 'children'}
    if 'children' not in node:
        return True
    if not isinstance(children, list):
        return False
    out[path]['children'] = [child.get('id') if isinstance(child, dict) else None for child in children]
    return all(nodes(child, path, out) for child in children)

import re

def grade(contract, raw):
    fence = re.fullmatch(r'\s*\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}\s*', raw, flags=re.I)
    try:
        answer = json.loads(fence[1] if fence else raw)
    except (ValueError, RecursionError):
        answer = None
    observed = isinstance(answer, dict)
    result = dict(sourceId=contract['sourceId'], sourceVersion=contract['sourceVersion'],
                  state='normal_scored' if observed else 'unknown_unparseable_answer',
                  businessObserved=observed, parseSucceeded=observed,
                  businessFull=None, businessScore=None, score=None, cases=[])
    if not observed:
        return result

    def check(name, weight, actual, wanted, passed=None):
        result['cases'].append(dict(id=name, weight=weight, actual=actual, expected=wanted,
                                    passed=actual == wanted if passed is None else passed))

    expected = contract['expected']
    actual_nodes, expected_nodes = {}, {}
    valid_tree = nodes(answer.get('tree'), '', actual_nodes)
    nodes(expected['tree'], '', expected_nodes)
    check('tree.inventory', 10, list(actual_nodes), list(expected_nodes),
          valid_tree and set(actual_nodes) == set(expected_nodes))
    for path, want in expected_nodes.items():
        check('tree.node.' + path, 64 / len(expected_nodes), actual_nodes.get(path), want)

    by_row = {}
    submitted = answer.get('receipts')
    if isinstance(submitted, list):
        for item in submitted:
            if isinstance(item, dict) and isinstance(item.get('row'), str):
                by_row.setdefault(item['row'], []).append(item)
    for want in expected['receipts']:
        matches = by_row.get(want['row'], [])
        got = matches[0] if len(matches) == 1 else None
        required_step = want.get('failedStep')
        passed = (isinstance(got, dict) and got.get('status') == want['status'] and
                  ((type(got.get('failedStep')) is int and got['failedStep'] == required_step)
                   if required_step is not None else 'failedStep' not in got))
        check('receipt.' + want['row'], 1, got, want, passed)

    full = all(case['passed'] for case in result['cases'])
    score = 100 if full else sum(case['weight'] for case in result['cases'] if case['passed'])
    result.update(businessFull=full, businessScore=score, score=score)
    return result

import sys

if __name__ == '__main__':
    c, a, o = map(Path, sys.argv[1:])
    result = grade(json.loads(c.read_text(encoding='utf-8')), a.read_text(encoding='utf-8-sig'))
    with o.open('x', encoding='utf-8') as report:
        json.dump(result, report, ensure_ascii=False, indent=2)
        report.write('\n')
