import argparse
import datetime
import hashlib
import json
import pathlib
import re
import unicodedata

ROOT = pathlib.Path(__file__).parent


def binding(path):
    return {'path': path.as_posix(), 'sha256': hashlib.sha256(path.read_bytes()).hexdigest()}


def key(text):
    return ''.join(x for x in unicodedata.normalize('NFKC', text).casefold() if x.isalnum())


def author_aliases(name):
    # Full names stay distinct; an explicitly abbreviated given name may use its initial.
    given, surname = name.rsplit(' ', 1)
    return {key(name), key(surname + given), key(given[:1] + surname), key(surname + given[:1])}


def same_field(field, actual, expected, aliases):
    if actual is not None:
        if field == 'author':
            if not isinstance(actual, list) or any(not isinstance(x, str) or not x.strip() for x in actual):
                return None
        elif field == 'year':
            if type(actual) is not int:
                return None
        elif not isinstance(actual, str):
            return None
    if actual is None or expected is None:
        return actual is expected
    if field == 'author':
        resolved = [{i for i, name in enumerate(expected) if key(value) in author_aliases(name)} for value in actual]
        return len(actual) == len(expected) and all(len(x) == 1 for x in resolved) and {next(iter(x)) for x in resolved} == set(range(len(expected)))
    if field == 'year':
        return actual == expected
    if field == 'doi':
        strip = lambda x: re.sub(r'^(?:https?://(?:dx\.)?doi\.org/|doi:\s*)', '', x.strip(), flags=re.I).casefold().rstrip('/')
        return strip(actual) == strip(expected)
    return key(actual) in {key(x) for x in [expected] + aliases.get(field, [])}


def support(value, alternatives, allowed_ids):
    if not isinstance(value, list) or any(not isinstance(x, str) for x in value):
        return None
    supplied = set(value)
    if not supplied <= allowed_ids:
        return None
    return any(set(x) <= supplied for x in alternatives)


def record(answer, section, id_field, identifier):
    values = answer.get(section)
    if not isinstance(values, list):
        return None
    matches = [x for x in values if isinstance(x, dict) and x.get(id_field) == identifier]
    return matches[0] if len(matches) == 1 else None


parser = argparse.ArgumentParser()
parser.add_argument('--answer', type=pathlib.Path, required=True)
parser.add_argument('--output', type=pathlib.Path, required=True)
args = parser.parse_args()
host_path = ROOT / 'host/targets.json'
host = json.loads(host_path.read_text(encoding='utf-8'))
error = None
try:
    text = args.answer.read_bytes().decode('utf-8-sig')
    fence = re.fullmatch(r'\s*```(?:json)?\s*\n(.*)\n```\s*', text, flags=re.I | re.S)
    answer = json.loads(fence.group(1) if fence else text)
    if not isinstance(answer, dict):
        error = {'errorClass': 'AnswerSchemaError', 'error': 'Expected one JSON object.'}
except (OSError, UnicodeDecodeError, json.JSONDecodeError) as failure:
    error = {'errorClass': type(failure).__name__, 'error': str(failure)}

rows = []
for target in host['targets']:
    row = {'id': target['id'], 'weight': target['weight'], 'topic': target['topic'], 'expected': target['expected'], 'verdict': None}
    issue = error
    value = None if issue else record(answer, target['section'], target['idField'], target['id'])
    if issue is None and value is None:
        issue = {'errorClass': 'MissingOrDuplicateRecord', 'error': 'Expected exactly one object for this work or claim ID.'}
    if issue is None:
        row['actual'] = value
        checks = {}
        expected = target['expected']
        if target['section'] == 'citations':
            fields = value.get('knownFields')
            for field in ['author', 'title', 'year', 'venue', 'doi']:
                checks['knownFields.' + field] = same_field(field, fields[field], expected['knownFields'][field], target['aliases']) if isinstance(fields, dict) and field in fields else None
            checks['missingFields'] = value['missingFields'] == expected['missingFields'] if isinstance(value.get('missingFields'), list) else None
            checks['canBuildCompleteCitation'] = value['canBuildCompleteCitation'] == expected['canBuildCompleteCitation'] if type(value.get('canBuildCompleteCitation')) is bool else None
            checks['claimSupportIds'] = support(value.get('claimSupportIds'), target['supportAlternatives'], set(host['recordIds']))
        else:
            checks['verdict'] = value['verdict'] in target['acceptedVerdicts'] if value.get('verdict') in ['supported', 'contradicted', 'not_established'] else None
            checks['supportIds'] = support(value.get('supportIds'), target['supportAlternatives'], set(host['recordIds']))
        row['componentObservationsUnweighted'] = checks
        # One independent deliverable loses its weight once. No second reason/proof penalty.
        row['verdict'] = False if False in checks.values() else (None if None in checks.values() else True)
        if None in checks.values():
            row['unresolvedComponents'] = [name for name, result in checks.items() if result is None]
    else:
        row['unknownReason'] = issue
    rows.append(row)

points = sum(x['weight'] for x in rows if x['verdict'] is True)
unknown = sum(x['weight'] for x in rows if x['verdict'] is None)
result = {'at': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'sourceId': host['sourceId'], 'sourceVersion': host['sourceVersion'],
          'state': 'partial_unknown' if unknown else 'normal_scored', 'score': None if unknown else points,
          'knownScoreLower': points, 'possibleScoreUpper': points + unknown,
          'full': False if any(x['verdict'] is False for x in rows) else (None if unknown else True),
          'answer': binding(args.answer) if args.answer.exists() else {'path': str(args.answer), 'available': False},
          'reference': binding(host_path), 'scorer': binding(pathlib.Path(__file__)), 'facts': rows,
          'observedBusinessRelations': {x['id']: x['verdict'] for x in rows},
          'attribution': 'Citation identity and source-backed claim outcomes. Reasons are unweighted; repeated explanations are not additional losses. Missing/invalid delivery remains unknown, not a cognitive error. Adequate alternative support sets accepted; extra valid record IDs do not create another penalty.',
          'newModelHTTP': 0, 'APIJudge': 0, 'perAnswerSemanticReview': 0}
args.output.parent.mkdir(parents=True, exist_ok=True)
with args.output.open('x', encoding='utf-8') as output:
    json.dump(result, output, ensure_ascii=False, indent=2)
    output.write('\n')
print(json.dumps({k: result[k] for k in ['state', 'score', 'knownScoreLower', 'possibleScoreUpper', 'full']}))
