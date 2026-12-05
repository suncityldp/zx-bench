from pathlib import Path

import json

import re

def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))

def save(path, data):
    with path.open('x', encoding='utf8') as stream:
        json.dump(data, stream, ensure_ascii=False, indent=2)
        stream.write('\n')

def grade(contract_path, answer_path, output_path):
    contract = read(contract_path)
    raw = answer_path.read_text(encoding='utf-8-sig').strip()
    fence = re.fullmatch(r'\x60\x60\x60(?:json)?[^\S\n]*\n([\s\S]+?)\n\x60\x60\x60', raw, re.IGNORECASE)
    try:
        answer = json.loads(fence[1] if fence else raw)
    except ValueError:
        answer = None
    observed = isinstance(answer, dict)
    cases = []
    if observed:
        expected = contract['expected']
        effects = answer.get('effects')
        for label, wanted in expected['effects'].items():
            given = effects.get(label) if isinstance(effects, dict) else None
            cases.append(dict(target=f'effects/{label}', axis='business', weight=5,
                              passed=given is wanted, expected=wanted, actual=given))
        snapshots = answer.get('snapshots')
        for label, expected_view in expected['snapshots'].items():
            view = snapshots.get(label) if isinstance(snapshots, dict) else None
            for name, want in expected_view.items():
                actual = view.get(name) if isinstance(view, dict) else None
                if name == 'net':
                    equivalent = isinstance(actual, dict) and actual == want and all(type(x) is int for x in actual.values())
                else:
                    equivalent = isinstance(actual, list) and all(isinstance(x, str) for x in actual) and sorted(actual) == sorted(want)
                cases.append(dict(target=f'snapshots/{label}/{name}', axis='business', weight=3.5,
                                  passed=equivalent, expected=want, actual=actual))
    score = sum(case['weight'] for case in cases if case['passed']) if observed else None
    save(output_path, dict(sourceId=contract['sourceId'], sourceVersion=contract['sourceVersion'],
                           state='normal_scored' if observed else 'unresolved_ledger',
                           parseSucceeded=observed, businessObserved=observed, businessScore=score,
                           score=score, businessFull=score==100 if observed else None, cases=cases))

import sys

if __name__ == '__main__':
    grade(*map(Path, sys.argv[1:]))
