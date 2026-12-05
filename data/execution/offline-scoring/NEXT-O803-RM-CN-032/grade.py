"""Grade a pinned-runtime factual delivery; never executes the candidate answer."""
import hashlib
import json
import subprocess
import sys
from pathlib import Path

contract_path, answer_path, output_path = map(Path, sys.argv[1:4])
contract = json.loads(contract_path.read_text(encoding='utf8'))
legacy_path = contract_path.parent / contract['legacyPath']
legacy = legacy_path.read_bytes()
if hashlib.sha256(legacy).hexdigest() != contract['legacySha256']:
    raise SystemExit('LEGACY_FILE_DRIFT')
image = subprocess.run(['docker', 'image', 'inspect', contract['expectedImageId'],
                        '--format', '{{.Id}}'], capture_output=True, text=True,
                       check=True).stdout.strip()
if image != contract['expectedImageId']:
    raise SystemExit('RUNTIME_VERSION_DRIFT')
run = subprocess.run(['docker', 'run', '--rm', '--network', 'none', '--read-only',
                      '--pull=never', '-i', image, *contract.get('runCommand', ['python', '-c']),
                      legacy.decode('utf8')],
                     capture_output=True, text=True, check=True, timeout=30)
observed = json.loads(run.stdout)
if observed != contract['expectedRuntimeOutput']:
    raise SystemExit('FROZEN_EXPECTATION_DRIFT: ' + json.dumps(observed, ensure_ascii=False))
text = answer_path.read_text(encoding='utf-8-sig').strip()
try:
    answer = json.loads(text)
except json.JSONDecodeError:
    answer = None
    decoder = json.JSONDecoder()
    for index, char in enumerate(text):
        if char == '{':
            try:
                candidate, _ = decoder.raw_decode(text[index:])
            except json.JSONDecodeError:
                continue
            if isinstance(candidate, dict) and contract['answerKey'] in candidate:
                answer = candidate
                break
items = answer.get(contract['answerKey']) if isinstance(answer, dict) else None
ident = contract['idField']
def case_id(row):
    value = row.get(ident) if isinstance(row, dict) else None
    return str(value) if type(value) in (str, int) else None

rows = {case_id(row): row for row in items if case_id(row) is not None} if isinstance(items, list) else {}
counts = {key: sum(case_id(row) == key for row in items) for key in rows} if isinstance(items, list) else {}
details = []
for expected in contract['expectedRows']:
    key = expected[ident]
    actual = rows.get(key)
    def equal(field):
        left = actual.get(field)
        right = expected[field]
        if field in contract.get('unorderedArrayFields', []):
            return isinstance(left, list) and sorted(left) == sorted(right)
        return left == right
    passed = (actual is not None and counts[key] == 1 and
              all(equal(field) for field in contract['businessFields']))
    details.append({'id': key, 'businessPass': passed, 'expected': expected, 'actual': actual})
score = 100 * sum(row['businessPass'] for row in details) / len(details)
if 'expectedSummary' in contract:
    summary = contract['expectedSummary']
    summary_pass = all(answer.get(key) == value for key, value in summary.items()) if isinstance(answer, dict) else False
    score = 80 * sum(row['businessPass'] for row in details) / len(details) + 20 * summary_pass
    details.append({'id': 'summary', 'businessPass': summary_pass,
                    'expected': summary,
                    'actual': {key: answer.get(key) for key in summary} if isinstance(answer, dict) else None})
if not isinstance(items, list) or len(items) != len(contract['expectedRows']) or set(rows) != {row[ident] for row in contract['expectedRows']}:
    score = 0
result = {'state': 'normal_scored' if answer is not None else 'carrier_unknown',
          'businessObserved': answer is not None,
          'score': score if answer is not None else None,
          'businessScore': score if answer is not None else None,
          'businessFull': score == 100 if answer is not None else None,
          'sourceId': contract['sourceId'], 'sourceVersion': contract['sourceVersion'],
          'runtimeOutput': observed, 'details': details}
output_path.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf8')
