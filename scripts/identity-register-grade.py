"""Offline grader for the two published identity-register heads."""
import json
import sys
from hashlib import sha256
from pathlib import Path


def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def lookup(record, key):
    for part in key.split("."):
        if not isinstance(record, dict) or part not in record:
            return object()  # Missing phone is distinct from an explicit null.
        record = record[part]
    return record


def supported(head, field, alternatives):
    group = field.split(".")[0]
    for key in (head + "." + field, field, head + "." + group, group):
        if key in evidence:
            ids = evidence[key]
            return (isinstance(ids, list) and all(isinstance(x, str) and x in documents for x in ids)
                    and set(ids) != documents and any(set(option) <= set(ids) for option in alternatives))
    return False


def correct(head, field):
    required = contract["heads"][head]
    if not isinstance(answer.get(head), dict):
        return False
    if field == "evidence":
        return all(supported(head, k, options) for k, options in required["evidenceSets"].items())
    if field.startswith("appliedDocumentIds."):
        actual = lookup(answer.get(head), "appliedDocumentIds")
        expected = required["reference"]["appliedDocumentIds"]
        if not isinstance(actual, list) or not all(isinstance(x, str) for x in actual):
            return False
        return sorted(actual) == sorted(expected) if field.endswith(".members") else actual == expected
    expected = lookup(required["reference"], field)
    actual = lookup(answer.get(head), field)
    return type(actual) is type(expected) and actual == expected


path, candidate, output = map(Path, sys.argv[1:])
contract = read(path)
for source in contract["frozenInputs"]:
    if sha256(Path(source["path"]).read_bytes()).hexdigest() != source["sha256"]:
        raise ValueError("FROZEN_FACTS_CHANGED")
text = candidate.read_text(encoding="utf-8-sig").strip()
if text.startswith(("\x60\x60\x60json\n", "\x60\x60\x60\n")) and text.endswith("\x60\x60\x60"):
    text = text[text.index("\n") + 1:-3]
try:
    answer = json.loads(text)
except json.JSONDecodeError:
    answer = None
parsed = isinstance(answer, dict)
answer = answer if parsed else {}
documents = set(contract["documentIds"])
evidence = answer.get("evidence")
if not isinstance(evidence, dict):
    evidence = {}
facts = []
scores = {}
for head, rule in contract["heads"].items():
    scores[head] = 0
    for field, weight in rule["weights"].items():
        passed = correct(head, field)
        facts.append(dict(id=head + "." + field, field=field, weight=weight, correct=passed))
        if passed:
            scores[head] += weight
score = min(scores.values())
result = dict(state="normal_scored", score=score, full=score == 100, parseSucceeded=parsed,
              headScores=scores, facts=facts, neutralSameCause=[], perAnswerSemanticCertificateRequired=False)
output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
