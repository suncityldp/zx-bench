from pathlib import Path

GROUPS = {'dispatch': ('R', 45), 'receipt': ('A', 35), 'registration': ('C', 20)}

PROBES = {
    'R1': 'packet.apply(packet.input);',
    'R2': 'const {kind, apply, input} = packet;\nif (kind === "publish") apply(input);',
    'R3': 'const {kind, ...rest} = packet;\nif (kind === "publish") rest.apply(rest.input);',
    'R4': 'function run<K extends Key>(entry: Packet<K>) { return entry.apply(entry.input); }',
    'R5': 'function run<K extends Key>(entry: Filtered<K>) { return entry.apply(entry.input); }',
    'R6': 'function run<K extends Key>(entry: NoInfer<Packet<K>>) { return entry.apply(entry.input); }',
    'A1': 'type Check = Assert<Equal<Receipt<"legacy">, never>>;',
    'A2': 'type Check = Assert<Equal<Receipt<"multi">, {waiting: true}>>;',
    'A3': 'type Check = Assert<Equal<Receipt<"multi">, {saved: true} | {waiting: true}>>;',
    'A4': 'type Check = Assert<Equal<Receipt<"manual">, BadKey>>;',
    'C1': 'const p = register("publish", {revision: 1});\nconst ok: {saved: true} = p.apply(p.input);',
    'C2': 'const p = register("publish", {job: "p"});',
    'C3': 'const ctl = { state: true } satisfies { state: boolean };\nctl.state = false;',
    'C4': 'const ctl: { state: boolean } = { state: true };\nctl.state = false;',
}

SID = 'CP-L3-TS-003'

SLUG = 'route-compiler-receipts'

VERSION = '4.0.0-' + SLUG

import json

def grade(text, contract):
    base = dict(sourceId=SID, sourceVersion=VERSION, formatWeight=0)
    text = text.strip()
    fence = '\x60' * 3
    if text.startswith(fence) and text.endswith(fence) and '\n' in text:
        text = text.split('\n',1)[1][:-3]
    try:
        answer = json.loads(text)
    except json.JSONDecodeError:
        answer = None
    if not isinstance(answer, dict) or not any(key in answer for key in GROUPS):
        return dict(base, state='carrier_unknown', businessObserved=False, businessScore=None, businessFull=None)
    cases = []
    for group, (prefix, weight) in contract['groups'].items():
        allowed = {label for label in PROBES if label.startswith(prefix)}
        expected = contract['reference'][group]
        actual = answer.get(group)
        valid = isinstance(actual, list) and all(isinstance(label, str) and label in allowed for label in actual)
        passed = valid and sorted(set(actual)) == expected
        cases.append(dict(target=group, axis='business', weight=weight, earned=weight if passed else 0,
                          actual=actual, expected=expected, passed=passed))
    score = sum(item['earned'] for item in cases)
    return dict(base, state='normal_scored', businessObserved=True, score=score,
                businessScore=score, businessFull=score == 100, cases=cases)

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def save(path, data):
    with Path(path).open('x', encoding='utf-8', newline='\n') as output:
        output.write(data if isinstance(data, str) else json.dumps(data, ensure_ascii=False, indent=2) + '\n')

import sys

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    save(output, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
