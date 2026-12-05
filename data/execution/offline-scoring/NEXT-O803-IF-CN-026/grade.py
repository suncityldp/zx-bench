from pathlib import Path

SID = 'IF-CN-026'

SLUG = 'organization-transfer-waves'

VERSION = f'2.0.0-{SLUG}'

import json

ROLES = [
    ('R1', 'P', 'P', "P", 1),
    ('R2', 'P', 'D', "PDH", 2),
    ('R3', 'P', 'G', "PGH", 1),
    ('R4', 'D', 'P', "PD", 1),
    ('R5', 'D', 'G', "PDG", 2),
    ('R6', 'D', 'P', "PDH", 2),
    ('R7', 'G', 'D', "DG", 1),
    ('R8', 'G', 'G', "PGH", 2),
    ('R9', 'G', 'D', "DG", 3),
]

INDEX = {role[0]: i for i, role in enumerate(ROLES)}

INITIAL = tuple(role[1] for role in ROLES)

TARGET = tuple(role[2] for role in ROLES)

def change(state, moves):
    result = list(state)
    for index, department in moves:
        result[index] = department
    return tuple(result)

def eligible(state, buffer):
    if state.count('H') > buffer:
        return False
    for team in 'PDG':
        skills = [role[4] for role, department in zip(ROLES, state) if department == team]
        if not (2 <= len(skills) <= 3 and any(v & 1 for v in skills) and any(v & 2 for v in skills)):
            return False
    return True

def run(plan, buffer):
    if not isinstance(plan, list):
        return None
    state = INITIAL
    for ordinal, block in enumerate(plan, 1):
        if not isinstance(block, dict) or len(block) not in (1, 2):
            return dict(wave=ordinal, problem='invalid batch')
        moves = []
        for key, department in block.items():
            if key not in INDEX:
                return dict(wave=ordinal, problem='unknown role')
            index = INDEX[key]
            if (not isinstance(department, str) or len(department) != 1
                    or department not in ROLES[index][3] or department == state[index]):
                return dict(wave=ordinal, problem='unauthorized destination', role=key)
            moves.append((index, department))
        state = change(state, moves)
        if not eligible(state, buffer):
            return dict(wave=ordinal, problem='coverage or capacity', placement=state)
    return dict(waves=len(plan), placement=state, reached=state == TARGET)

def grade(text, contract):
    basis = dict(sourceId=SID, sourceVersion=VERSION, formatWeight=0)
    text = text.strip()
    fence = '\x60' * 3
    if text.startswith(fence) and text.endswith(fence) and '\n' in text:
        text = text.split('\n', 1)[1][:-3]
    try:
        answer = json.loads(text)
    except json.JSONDecodeError:
        answer = None
    if isinstance(answer, dict) and set(answer) == {'report'}:
        answer = answer['report']
    if not isinstance(answer, dict) or not any(key in answer for key in ('staging', 'unavailable')):
        return dict(basis, state='carrier_unknown', businessObserved=False, businessScore=None, businessFull=None)
    cases = []
    for mode, buffer in (('staging',1), ('unavailable',0)):
        actual = run(answer.get(mode), buffer)
        reached = bool(actual and actual.get('reached'))
        expected = len(contract['reference'][mode])
        for target, weight, passed in (('coverage_and_target',25,reached),
                                       ('minimum_waves',25,reached and actual['waves'] == expected)):
            cases.append(dict(target=f'{mode}_{target}', axis='business', weight=weight,
                              earned=weight if passed else 0, actual=actual, expected=expected, passed=passed))
    score = sum(case['earned'] for case in cases)
    return dict(basis, state='normal_scored', businessObserved=True, businessScore=score,
                businessFull=score == 100, score=score, cases=cases)

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def save(path, value):
    with Path(path).open('x', encoding='utf-8', newline='\n') as output:
        output.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + '\n')

import sys

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    save(output, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
