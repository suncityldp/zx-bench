from decimal import Decimal
from pathlib import Path
import json
import re
import sys

folder, answer_path, output_path = map(Path, sys.argv[1:])
sys.path.insert(0, str(folder.resolve()))
from rubric import grade


def numbers(value):
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    if isinstance(value, list):
        return [numbers(item) for item in value]
    if isinstance(value, dict):
        return {key: numbers(item) for key, item in value.items()}
    return value


def parse(text):
    return numbers(json.loads(text, parse_float=Decimal))


text = answer_path.read_text(encoding='utf-8-sig').strip()
try:
    answer = parse(text)
except ValueError:
    candidates = []
    for block in re.findall('```(?:json)?\s*\n(.*?)```', text, re.S | re.I):
        try:
            value = parse(block.strip())
        except ValueError:
            continue
        if isinstance(value, dict):
            candidates.append(value)
    answer = candidates[0] if len(candidates) == 1 else None
if isinstance(answer, dict):
    if folder.name == 'ZX-HR-SHARED-PROBE-003' and answer.get('panel') is None and isinstance(answer.get('feasible'), dict):
        answer = dict(answer, panel=answer['feasible'].get('panel'))
    parts = grade(answer)
    result = {**parts, 'state': 'normal_scored', 'businessScore': parts['score'], 'businessObserved': True,
              'full': parts['score'] == 100, 'comparisonPolicy': 'json-number-equivalence-v2'}
else:
    result = {'state': 'carrier_unknown', 'score': None, 'businessObserved': False}
with output_path.open('x', encoding='utf-8') as output:
    json.dump(result, output, ensure_ascii=False)
