from pathlib import Path

import json

def normal(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'))

import re

def same_support(actual, expected):
    return (
        isinstance(actual, dict) and actual.keys() == expected.keys()
        and all(isinstance(actual[key], list)
                and {normal(row) for row in actual[key]} == {normal(row) for row in rows}
                for key, rows in expected.items())
    )

def grade(contract, text):
    fence = re.fullmatch(r'\s*\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}\s*', text, flags=re.I)
    try:
        answer = json.loads(fence[1] if fence else text)
    except (ValueError, RecursionError):
        answer = None
    observed = isinstance(answer, dict)
    result = dict(sourceId=contract['sourceId'], sourceVersion=contract['sourceVersion'],
                  state='normal_scored' if observed else 'unknown_unparseable_answer',
                  businessObserved=observed, parseSucceeded=observed,
                  businessScore=None, businessFull=None, score=None, cases=[])
    if not observed:
        return result

    def check(key, weight, actual, wanted, passed):
        result['cases'].append(dict(id=key, weight=weight, actual=actual, expected=wanted, passed=passed))

    expected = contract['expected']
    real = answer.get('actual_ages')
    check('actual_ages', 8, real, expected['actual_ages'], normal(real) == normal(expected['actual_ages']))
    public = answer.get('public_after_archive')
    wanted = expected['public_after_archive']
    check('public_after_archive', 22, public, wanted, same_support(public, wanted))
    private = answer.get('private_after_archive')
    private = private if isinstance(private, dict) else {}
    for person, wanted in expected['private_after_archive'].items():
        got = private.get(person)
        check('private_after_archive.'+person, 5, got, wanted, normal(got) == normal(wanted))

    reports = answer.get('releases')
    reports = reports if isinstance(reports, dict) else {}
    for kind, plan in expected['releases'].items():
        given = reports.get(kind)
        given = given if isinstance(given, dict) else {}
        check(kind+'.public', 9, given.get('public'), plan['public'],
              same_support(given.get('public'), plan['public']))
        for key in ('utility', 'privacy'):
            check(kind+'.'+key, 3, given.get(key), plan[key], given.get(key) is plan[key])
    allowed = answer.get('allowed')
    check('allowed', 10, allowed, expected['allowed'],
          isinstance(allowed, list) and sorted(map(normal, allowed)) == sorted(map(normal, expected['allowed'])))
    score = sum(row['weight'] for row in result['cases'] if row['passed'])
    result.update(businessScore=score, businessFull=score == 100, score=score)
    return result

import sys

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    result = grade(json.loads(contract.read_text(encoding='utf-8')), answer.read_text(encoding='utf-8-sig'))
    with output.open('x', encoding='utf-8') as handle:
        json.dump(result, handle, ensure_ascii=False, indent=2)
        handle.write('\n')
