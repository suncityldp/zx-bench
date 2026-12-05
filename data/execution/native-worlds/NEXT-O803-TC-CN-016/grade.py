SID = 'TC-CN-016'

SLUG = 'meeting-brief-evidence-sets'

VERSION = f'2.0.0-{SLUG}'

from pathlib import Path

import json

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

from hashlib import sha256

def ref(path):
    path = Path(path)
    return dict(path=path.as_posix(), sha256=sha256(path.read_bytes()).hexdigest())

def status(positive, negative):
    return {
        (True, True): 'contested', (True, False): 'supported',
        (False, True): 'disputed', (False, False): 'unestablished',
    }[bool(positive), bool(negative)]

def grade(trace, contract):
    base = dict(sourceId=SID, sourceVersion=VERSION, formatWeight=0)
    if not trace['delivered'] or not trace['protectedInput']:
        return dict(base, state='unobserved_delivery', businessScore=None, score=None,
                    businessObserved=False, businessFull=None, cases=[])
    cases = []
    for client, reference in contract['proofs'].items():
        artifact = trace['briefs'][client]
        assert ref(artifact['path']) == artifact
        actual = read(artifact['path'])['claims']
        for claim, proofs in reference.items():
            expected_status = status(proofs['supporting'], proofs['disputing'])
            submitted = actual[claim]
            outcomes = [('status', 10, submitted['status'] == expected_status, expected_status)]
            for name in ('supporting', 'disputing'):
                value = submitted[name]
                observed = sorted(set(value)) if isinstance(value, list) else value
                accepted = proofs[name] or [None]
                outcomes.append((name, 7.5, observed in accepted, accepted))
            for name, weight, passed, expected in outcomes:
                cases.append(dict(client=client, claim=claim, target=name, axis='business', weight=weight,
                                  earned=weight if passed else 0, passed=passed, actual=submitted[name],
                                  expected=expected))
    score = sum(case['earned'] for case in cases)
    return dict(base, state='normal_scored', businessScore=score, score=score,
                businessObserved=True, businessFull=score == 100, cases=cases)

def save(path, value):
    with Path(path).open('x', encoding='utf-8', newline='\n') as output:
        json.dump(value, output, ensure_ascii=False, indent=2)
        output.write('\n')

import sys

if __name__ == '__main__':
    source, contract, output = sys.argv[1:]
    save(output, grade(read(source), read(contract)))
