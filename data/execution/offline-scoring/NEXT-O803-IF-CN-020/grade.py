from pathlib import Path

import json

def answer_object(path):
    raw = Path(path).read_text(encoding="utf-8-sig").strip()
    fence = chr(96) * 3
    if raw.startswith(fence) and raw.endswith(fence) and "\n" in raw:
        raw = raw.split("\n", 1)[1][:-3]
    try:
        value = json.loads(raw)
    except json.JSONDecodeError:
        return {}
    return value if isinstance(value, dict) else {}

SOURCE = "IF-CN-020"

SLUG = "film-single-receipt-policy"

VERSION = "5.0.0-" + SLUG

def branches(histories, inspection):
    left, right = inspection
    return {label: [history for history in histories if (history.index(left) < history.index(right)) == before]
            for label, before in (("before", True), ("after", False))}

def legal(cut, histories, cards):
    return (isinstance(cut, (str, list)) and len(cut) >= 2 and cut[0] == "A" and cut[-1] == "J"
            and all(isinstance(card, str) and card in cards for card in cut) and len(set(cut)) == len(cut)
            and sum(cards[card][0] for card in cut) <= 29
            and all([card for card in story if card in cut] == list(cut) for story in histories))

def score(source, version, cases, observed):
    info = dict(sourceId=source, sourceVersion=version, formatWeight=0)
    if not observed:
        return dict(info, state="carrier_unknown", businessObserved=False, businessScore=None, businessFull=None)
    for row in cases:
        row.update(axis="business", earned=row["weight"] if row["passed"] else 0)
    points = sum(row["earned"] for row in cases)
    return dict(info, state="normal_scored", businessObserved=True, businessScore=points,
                businessFull=points == 100, score=points, cases=cases)

def value(cut, cards):
    return sum(cards[card][1] for card in cut)

def grade(answer, contract):
    answer = answer.get("report", answer)
    if not isinstance(answer, dict):
        answer = {}
    inspection = answer.get("inspection")
    cuts = answer.get("cuts", {})
    if not isinstance(cuts, dict):
        cuts = {}
    groups = branches(contract["histories"], inspection) if inspection in contract["inspections"] else {}
    cards = contract["cards"]
    checks = []
    scores = []
    for label in ("before", "after"):
        cut = cuts.get(label)
        passed = label in groups and legal(cut, groups[label], cards)
        scores.append(value(cut, cards) if passed else None)
        checks.append(dict(id=label + "_ready_to_air", weight=30, passed=passed))
    guaranteed = all(number is not None for number in scores) and min(scores) == answer.get("guarantee") == contract["optimum"]
    checks.append(dict(id="optimal_binding_guarantee", weight=40, passed=guaranteed))
    return score(SOURCE, VERSION, checks, bool(answer))

def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))

import sys

def write(path, value):
    with Path(path).open("x", encoding="utf-8", newline="\n") as handle:
        handle.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + "\n")

if __name__ == '__main__':
    contract, response, output = sys.argv[1:]
    write(output, grade(answer_object(response), read(contract)))
