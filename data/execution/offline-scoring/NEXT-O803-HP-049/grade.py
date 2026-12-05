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

HISTORY = [False, True, True]

SOURCE = "HP-049"

SLUG = "fossil-projected-graft-count"

VERSION = f"4.0.0-{SLUG}"

def canonical(node):
    if isinstance(node, str):
        return node
    if isinstance(node, (list, tuple)) and len(node) == 2:
        a, b = map(canonical, node)
        if a is not None and b is not None:
            return tuple(sorted((a, b), key=repr))
    return None

def contains_pair(node, pair):
    if isinstance(node, str):
        return False
    return node == pair or any(contains_pair(child, pair) for child in node)

def leaves(node):
    if isinstance(node, str):
        return (node,)
    return leaves(node[0]) + leaves(node[1])

def project(node, keep):
    if isinstance(node, str):
        return node if node in keep else None
    a, b = (project(child, keep) for child in node)
    if a is None or b is None:
        return a if b is None else b
    return canonical((a, b))

def certificate_status(value, sources, pair):
    node = canonical(value)
    if node is None:
        return None
    source_labels = [set(leaves(tree)) for tree in sources]
    if sorted(leaves(node)) != sorted(set.union(*source_labels)):
        return None
    if any(project(node, keep) != source for keep, source in zip(source_labels, sources)):
        return None
    return contains_pair(node, pair)

def score(source, version, cases, observed):
    info = dict(sourceId=source, sourceVersion=version, formatWeight=0)
    if not observed:
        return dict(info, state="carrier_unknown", businessObserved=False, businessScore=None, businessFull=None)
    for row in cases:
        row.update(axis="business", earned=row["weight"] if row["passed"] else 0)
    points = sum(row["earned"] for row in cases)
    return dict(info, state="normal_scored", businessObserved=True, businessScore=points,
                businessFull=points == 100, score=points, cases=cases)

def grade(answer, contract):
    history = answer.get("history")
    cases = [dict(target="history", weight=5, actual=history, expected=HISTORY,
                  passed=(isinstance(history, list) and len(history) == 3
                          and all(given is expected for given, expected in zip(history, HISTORY))))]
    for field, weight in (("total_trees", 32), ("sister_trees", 33)):
        actual = answer.get(field)
        expected = contract[field]
        passed = type(actual) is int and actual == expected
        if isinstance(actual, str):
            passed = actual.strip() == str(expected)
        cases.append(dict(target=field, weight=weight, actual=actual, expected=expected, passed=passed))
    pair = canonical(contract["pair"])
    sources = [canonical(tree) for tree in contract["catalogues"]]
    for field, sisters in (("tree_with_sisters", True), ("tree_without_sisters", False)):
        actual = answer.get(field)
        cases.append(dict(target=field, weight=15, actual=actual, expected=dict(sisters=sisters, bothArchives=True),
                          passed=certificate_status(actual, sources, pair) is sisters))
    return score(SOURCE, VERSION, cases, any(case["target"] in answer for case in cases))

def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))

import sys

def write(path, value):
    with Path(path).open("x", encoding="utf-8", newline="\n") as handle:
        handle.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + "\n")

if __name__ == '__main__':
    contract_path, answer_path, output_path = map(Path, sys.argv[1:])
    write(output_path, grade(answer_object(answer_path), read(contract_path)))
