from pathlib import Path
import argparse
import datetime
import hashlib
import json
import re
import unicodedata

R = Path(__file__).resolve().parent

def ref(p):
    return {'path': p.as_posix(), 'sha256': hashlib.sha256(p.read_bytes()).hexdigest()}

def key(value):
    return ''.join(c for c in unicodedata.normalize('NFKC', value).casefold() if c.isalnum())

parser = argparse.ArgumentParser()
parser.add_argument('--answer', required=True, type=Path)
parser.add_argument('--output', required=True, type=Path)
args = parser.parse_args()
host_path = R / 'host/facts-and-aliases.json'
host = json.loads(host_path.read_text(encoding='utf-8'))
aliases = {key(alias): entity for entity, names in host['entityAliases'].items() for alias in names}
capture_error = None
try:
    text = args.answer.read_bytes().decode('utf-8-sig')
    fence = re.fullmatch(r'\s*```(?:json)?\s*\n(.*)\n```\s*', text, flags=re.I | re.S)
    answer = json.loads(fence.group(1) if fence else text)
    if not isinstance(answer, dict):
        capture_error = {'errorClass': 'AnswerSchemaError', 'error': 'Top-level answer is not an object.'}
except (OSError, UnicodeDecodeError, json.JSONDecodeError) as error:
    capture_error = {'errorClass': type(error).__name__, 'error': str(error)}

rows = []
for fact in host['facts']:
    row = {'id': fact['id'], 'path': fact['path'], 'weight': fact['weight'], 'topic': fact['topic'],
           'expected': fact['expected'], 'verdict': None}
    issue = capture_error
    if issue is None:
        value = answer
        for segment in fact['path']:
            if not isinstance(value, dict) or segment not in value:
                issue = {'errorClass': 'MissingOrMalformedField', 'error': 'Required field is absent or its enclosing record is not an object.'}
                break
            value = value[segment]
    if issue is None:
        row['actual'] = value
        if fact['kind'] == 'tri':
            if value is not None and type(value) is not bool:
                issue = {'errorClass': 'DecisionTypeError', 'error': 'Decision must be a JSON boolean or null.'}
            else:
                row['verdict'] = value == fact['expected']
        else:
            if value is None:
                row['verdict'] = fact['expected'] is None
            elif isinstance(value, str) or isinstance(value, list):
                values = [value] if isinstance(value, str) else value
                if not values or any(not isinstance(item, str) or not item.strip() for item in values):
                    issue = {'errorClass': 'EntityFieldTypeError', 'error': 'Use an entity string, a nonempty entity-string set, or null.'}
                else:
                    entities = []
                    unresolved = []
                    for item in values:
                        normalized = key(item)
                        if normalized in aliases:
                            entities.append(aliases[normalized])
                            continue
                        # A legal single string may express a complete co-publisher set.
                        pieces = re.split(r'\s*(?:;|\||、|\s+and\s+|\s*&\s*|,\s+)\s*', item, flags=re.I)
                        if len(pieces) > 1 and all(key(piece) in aliases for piece in pieces):
                            entities.extend(aliases[key(piece)] for piece in pieces)
                        else:
                            unresolved.append(item)
                    if unresolved:
                        issue = {'errorClass': 'UnmappedEntityExpression', 'error': 'No frozen equivalence for this entity expression; retain unknown rather than invent a semantic mismatch.', 'expressions': unresolved}
                    else:
                        row['normalizedActualEntities'] = sorted(set(entities))
                        row['verdict'] = fact['expected'] is not None and set(entities) == set(fact['expected'])
            else:
                issue = {'errorClass': 'EntityFieldTypeError', 'error': 'Entity field has a non-string/non-array/non-null value.'}
    if issue is not None:
        row['unknownReason'] = issue
    rows.append(row)

known_points = sum(row['weight'] for row in rows if row['verdict'] is True)
unknown_points = sum(row['weight'] for row in rows if row['verdict'] is None)
full = False if any(row['verdict'] is False for row in rows) else (None if unknown_points else True)
result = {'at': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'sourceId': host['sourceId'],
          'sourceVersion': host['sourceVersion'], 'state': 'normal_scored' if not unknown_points else 'partial_unknown',
          'score': known_points if not unknown_points else None, 'knownScoreLower': known_points,
          'possibleScoreUpper': known_points + unknown_points, 'full': full, 'answer': ref(args.answer) if args.answer.exists() else {'path': args.answer.as_posix(), 'available': False},
          'reference': ref(host_path), 'scorer': ref(Path(__file__)), 'facts': rows,
          'observedBusinessRelations': {row['id']: row['verdict'] for row in rows if row['topic'] in ['copyright_subject', 'closing_condition', 'operational_condition']},
          'attribution': 'Fixed stated outcomes only. Incorrect entity/condition outcomes, unsupported withholding and unresolved carrier/alias cases remain separate. No claim about private reasoning, no proof or wording score, no repeated basis penalty.',
          'newModelHTTP': 0, 'APIJudge': 0, 'perAnswerSemanticReview': 0}
args.output.parent.mkdir(parents=True, exist_ok=True)
with args.output.open('x', encoding='utf-8') as handle:
    json.dump(result, handle, ensure_ascii=False, indent=2)
    handle.write('\n')
print(json.dumps({k: result[k] for k in ['state', 'score', 'knownScoreLower', 'possibleScoreUpper', 'full']}))
