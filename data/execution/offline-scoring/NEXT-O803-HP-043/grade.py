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

SOURCE = "HP-043"

SLUG = "runoff-aggregate-compatible-ballots"

VERSION = f"5.0.0-{SLUG}"

CANDIDATES = "ABCDEF"

from collections import Counter

import re

def integer(value):
    if type(value) is int:
        return value
    if isinstance(value, str) and re.fullmatch(r"[+-]?[0-9]+", value.strip()):
        return int(value)
    return None

def raw_counts(value, signed=False):
    if isinstance(value, list) and all(isinstance(row, list) and len(row) == 2 for row in value):
        records = value
    elif isinstance(value, dict):
        records = value.items()
    else:
        return None
    result = Counter()
    for key, count in records:
        if isinstance(key, list) and all(isinstance(item, str) and len(item.strip()) == 1 for item in key):
            key = ''.join(item.strip() for item in key)
        if not isinstance(key, str):
            return None
        key = re.sub(r'[\s,>→]', '', key).upper()
        if ''.join(sorted(key)) != CANDIDATES:
            return None
        count = integer(count)
        if count is None or (not signed and count <= 0):
            return None
        result[key] += count
    return result

from itertools import combinations

PAIRS = ["".join(pair) for pair in combinations(CANDIDATES, 2)]

def playback(counts):
    live = set(CANDIDATES)
    total = sum(counts.values())
    rounds = []
    first_transfer = None
    while live:
        tally = Counter(dict.fromkeys(live, 0))
        for ranking, count in counts.items():
            vote = next(name for name in ranking if name in live)
            tally[vote] += count
        winner = next((name for name in live if 2 * tally[name] > total), None)
        if winner is not None:
            rounds.append(dict(tally=dict(sorted(tally.items())), winner=winner))
            return winner, first_transfer, rounds
        if len(live) == 1:
            return None, first_transfer, rounds
        removed = min(live, key=lambda name: (tally[name], name))
        live.remove(removed)
        if not rounds:
            transfer = Counter()
            for ranking, count in counts.items():
                if ranking[0] == removed:
                    transfer[next(name for name in ranking if name in live)] += count
            first_transfer = dict(eliminated=removed, transfer=dict(sorted(transfer.items())))
        rounds.append(dict(tally=dict(sorted(tally.items())), eliminated=removed))

def receipt(counts):
    positions = {name: [0] * len(CANDIDATES) for name in CANDIDATES}
    duels = dict.fromkeys(PAIRS, 0)
    for ranking, count in counts.items():
        at = {name: i for i, name in enumerate(ranking)}
        for name, i in at.items():
            positions[name][i] += count
        for a, b in PAIRS:
            if at[a] < at[b]:
                duels[a + b] += count
    winner, first_transfer, runs = playback(counts)
    return dict(positions=positions, pairwise=duels, firstElimination=first_transfer), winner, runs

def score(source, version, cases, observed):
    info = dict(sourceId=source, sourceVersion=version, formatWeight=0)
    if not observed:
        return dict(info, state="carrier_unknown", businessObserved=False, businessScore=None, businessFull=None)
    for row in cases:
        row.update(axis="business", earned=row["weight"] if row["passed"] else 0)
    points = sum(row["earned"] for row in cases)
    return dict(info, state="normal_scored", businessObserved=True, businessScore=points,
                businessFull=points == 100, score=points, cases=cases)

def second_profile(value, first):
    if isinstance(value, dict) and set(value) == {"adjustments"}:
        changes = raw_counts(value["adjustments"], signed=True)
        if first is None or changes is None:
            return None
        combined = Counter(first)
        combined.update(changes)
        if any(count < 0 for count in combined.values()):
            return None
        return {key: count for key, count in combined.items() if count}
    return raw_counts(value)

def grade(answer, contract):
    history = answer.get("history")
    correct_history = [False, False, True]
    if isinstance(history, dict):
        history = [history.get(name) for name in ("member", "own_constituency", "strategic_partner")]
    passes_history = isinstance(history, list) and len(history) == 3 and all(
        reported is expected for reported, expected in zip(history, correct_history)
    )
    cases = [dict(target="history", weight=5, actual=history, expected=correct_history, passed=passes_history)]
    first = raw_counts(answer.get("ballots1"))
    second = second_profile(answer.get("ballots2"), first)
    winners = []
    for i, profile in enumerate((first, second), start=1):
        data, winner, _ = receipt(profile) if profile else (None, None, None)
        valid = data == contract["publicReceipt"]
        winners.append(winner if valid else None)
        cases.append(dict(target=f"actual_compatible_ballots_{i}", weight=25, actual=valid,
                          expected=True, passed=valid))
    different = None not in winners and winners[0] != winners[1]
    cases.append(dict(target="different_actual_winners", weight=45, actual=winners,
                      expected="Two different winners from complete compatible election replays", passed=different))
    return score(SOURCE, VERSION, cases, bool({"history", "ballots1", "ballots2"}.intersection(answer)))

def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))

import sys

def write(path, value):
    with Path(path).open("x", encoding="utf-8", newline="\n") as handle:
        handle.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + "\n")

if __name__ == '__main__':
    contract_path, answer_path, output_path = map(Path, sys.argv[1:])
    write(output_path, grade(answer_object(answer_path), read(contract_path)))
