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

SOURCE = "RM-CN-034"

SLUG = "inspection-route-ordered-seal-crossings"

VERSION = f"5.0.0-{SLUG}"

SEALED = {"A": (5, 10), "B": (13, 10)}

START = ((3, 19), (3, 3), (30, 3), (30, 29), (8, 29), (8, 16))

ENDPOINTS = (START[0], START[-1])

def is_route(path):
    if path is None or (path[0], path[-1]) != ENDPOINTS or len(path) != len(set(path)):
        return False
    position = {node: i for i, node in enumerate(path)}
    for node, i in position.items():
        x, y = node
        for neighbor in ((x + 1, y), (x, y + 1)):
            if neighbor in position and abs(position[neighbor] - i) != 1:
                return False
    return True

def flip(path, q, s):
    if q is None or s is None or q not in path[1:-1] or s in path:
        return None
    index = path.index(q)
    p, r = path[index - 1], path[index + 1]
    if p[0] == r[0] or p[1] == r[1]:
        return None
    if s != (p[0] + r[0] - q[0], p[1] + r[1] - q[1]):
        return None
    tile = (min(p[0], r[0]), min(p[1], r[1]))
    if tile in SEALED.values():
        return None
    resulting = [*path[:index], s, *path[index+1:]]
    return resulting if is_route(resulting) else None

SIDE = 32

import re

def integer(value):
    if type(value) is int:
        return value
    if isinstance(value, str) and re.fullmatch(r"[0-9]+", value.strip()):
        return int(value)
    return None

def point(value):
    if isinstance(value, dict):
        value = [value.get("x"), value.get("y")]
    if not isinstance(value, list) or len(value) != 2:
        return None
    coords = tuple(integer(item) for item in value)
    return coords if all(x is not None and 0 <= x <= SIDE for x in coords) else None

def apply_moves(raw, original):
    if not isinstance(raw, list):
        return None
    current = original
    for move in raw:
        if isinstance(move, dict):
            move = [move.get("from"), move.get("to")]
        if not isinstance(move, list) or len(move) != 2:
            return None
        current = flip(current, *map(point, move))
        if current is None:
            return None
    return current

def crossings(path):
    events = []
    for (x, y), (a, b) in zip(path, path[1:]):
        if y != b:
            continue
        for label, (column, row) in SEALED.items():
            if min(x, a) == column and y <= row:
                events.append(label + ("+" if a > x else "-"))
    return events

def expand(raw):
    if isinstance(raw, dict):
        raw = raw.get("path")
    if not isinstance(raw, list) or len(raw) < 2:
        return None
    waypoints = [point(item) for item in raw]
    if None in waypoints:
        return None
    result = [waypoints[0]]
    for (x, y), (a, b) in zip(waypoints, waypoints[1:]):
        diff_x, diff_y = a - x, b - y
        if bool(diff_x) == bool(diff_y):
            return None
        dx, dy = (diff_x > 0) - (diff_x < 0), (diff_y > 0) - (diff_y < 0)
        result.extend((x + i * dx, y + i * dy) for i in range(1, abs(diff_x) + abs(diff_y) + 1))
    return result

from collections import Counter

def net(word):
    counts = Counter(word)
    return [counts[label + "+"] - counts[label + "-"] for label in SEALED]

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
    initial = expand(contract["initial"])
    target = expand(contract["target"])
    path = apply_moves(answer.get("moves"), initial)
    alternative = expand(answer.get("counterexample"))
    same_metrics = False
    opposing_word = False
    if is_route(alternative):
        original, alternate = crossings(initial), crossings(alternative)
        same_metrics = len(alternative) == len(initial) and net(alternate) == net(original)
        opposing_word = same_metrics and alternate != original
    cases = [
        dict(target="actual_construction", weight=50, actual=answer.get("moves"),
             expected="Any legal move sequence that reaches the exact target route", passed=path == target),
        dict(target="actual_counterexample_road", weight=20, actual=same_metrics,
             expected="An actual conforming route with all coarse checks unchanged", passed=same_metrics),
        dict(target="ordered_crossings_counterexample", weight=30,
             actual=crossings(alternative) if same_metrics else None,
             expected="A different actual crossing order after matching all coarse checks", passed=opposing_word),
    ]
    return score(SOURCE, VERSION, cases, bool({"moves", "counterexample"}.intersection(answer)))

def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))

import sys

def write(path, value):
    with Path(path).open("x", encoding="utf-8", newline="\n") as handle:
        handle.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + "\n")

if __name__ == '__main__':
    contract_path, answer_path, output_path = map(Path, sys.argv[1:])
    write(output_path, grade(answer_object(answer_path), read(contract_path)))
