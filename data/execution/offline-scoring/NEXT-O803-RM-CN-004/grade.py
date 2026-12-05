from pathlib import Path

from fractions import Fraction

def balance(holdings, assets):
    return sum(amount * payoff for amount, payoff in zip(holdings, assets))

import json

def payoffs(x, y):
    return 1, (4+x)**2, (4-x)**2, (8+y)**2, (8-y)**2, (12+x+y)**2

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
        answer = json.loads(fence[1] if fence else raw, parse_float=str)
        holdings = [Fraction(str(answer[asset]).replace(' ', '')) for asset in contract['assets']]
    except (KeyError, TypeError, ValueError, ZeroDivisionError):
        holdings = None

    cases = []
    capital = None
    if holdings is not None:
        capital = balance(holdings, list(map(Fraction, contract['prices'])))
        nonnegative = all(h >= 0 for h in holdings)
        cases.append(dict(target='allowed_nonnegative_positions', passed=nonnegative, axis='business', weight=10))
        for (x, y), required in zip(contract['stressPoints'], contract['requiredPayments']):
            actual = balance(holdings, payoffs(x, y))
            cases.append(dict(target=f'contract_pays_at_{x}_{y}', passed=actual >= required, axis='business',
                              weight=10, stress=[x, y], required=required, actual=str(actual)))
        optimal = all(case['passed'] for case in cases) and capital == Fraction(contract['minimumCapital'])
        cases.append(dict(target='guaranteed_global_minimum', passed=optimal, axis='business', weight=30,
                          actualCapital=str(capital), minimumCapital=contract['minimumCapital']))
    observed = holdings is not None
    score = sum(case['weight'] for case in cases if case['passed']) if observed else None
    save(output_path, dict(
        sourceId=contract['sourceId'], sourceVersion=contract['sourceVersion'],
        state='normal_scored' if observed else 'unresolved_portfolio', parseSucceeded=observed,
        businessObserved=observed, businessScore=score, score=score, businessFull=score == 100 if observed else None,
        cases=cases, capital=str(capital) if observed else None,
    ))

import sys

if __name__ == '__main__':
    grade(*map(Path, sys.argv[1:]))
