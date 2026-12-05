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

SOURCE = "RM-CN-016"

SLUG = "optical-four-scan-physical-witness"

VERSION = "6.0.0-" + SLUG

OBSERVED = dict(rows=[7,6,7,5,7,6,8,3,5,3,7],
                columns=[5,6,5,6,8,7,9,5,6,2,5],
                rising=[0,1,0,3,3,4,5,5,6,7,6,4,6,2,4,3,3,0,2,0,0],
                falling=[1,2,2,1,3,2,3,6,6,3,5,6,5,3,5,4,3,1,1,1,1])

PINS = [(2,6,1),(5,3,0),(5,8,0),(5,9,0),(6,2,1),(6,3,0),(6,4,1),(6,6,1),
        (7,0,0),(7,7,0),(7,9,0),(8,1,0),(10,7,0)]

SIZE = 11

TARGET = (8, 4)

def decode(raw):
    if isinstance(raw,dict) and isinstance(raw.get("active"),list):
        pins = set()
        for item in raw["active"]:
            if (not isinstance(item,list) or len(item)!=2 or
                    any(type(value) is not int or not 0 <= value < SIZE for value in item)):
                return None
            pins.add(tuple(item))
        if len(pins)!=len(raw["active"]):
            return None
        return [[int((r,c) in pins) for c in range(SIZE)] for r in range(SIZE)]
    if not isinstance(raw,list) or len(raw)!=SIZE:
        return None
    result = []
    for row in raw:
        if isinstance(row,str) and len(row)==SIZE and set(row)<=set("01"):
            result.append(list(map(int,row)))
        elif (isinstance(row,list) and len(row)==SIZE and
              all(type(value) is int and value in (0,1) for value in row)):
            result.append(row)
        else:
            return None
    return result

def readback(raw, required):
    board = decode(raw)
    if board is None:
        return {"wellFormed":False,"matches":False}
    rising,falling = ([0]*(2*SIZE-1) for _ in range(2))
    for r,row in enumerate(board):
        for c,value in enumerate(row):
            rising[r+c] += value
            falling[r-c+SIZE-1] += value
    totals = dict(rows=list(map(sum,board)),columns=list(map(sum,zip(*board))),rising=rising,falling=falling)
    pin_errors = [[r,c,value,board[r][c]] for r,c,value in PINS if board[r][c]!=value]
    target = board[TARGET[0]][TARGET[1]]
    errors = [name for name,values in totals.items() if values!=OBSERVED[name]]
    return dict(wellFormed=True,matches=not (errors or pin_errors or target!=required),
                target=target,readings=totals,incorrectScans=errors,pinErrors=pin_errors)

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
    actual = {label:readback(answer.get(label),value) for label,value in (("off",0),("on",1))}
    cases = [dict(target=f"{label}_full_physical_configuration",weight=40,actual=result,
                  expected="all four readbacks and pinned states",passed=result["matches"])
             for label,result in actual.items()]
    decision = answer.get("canConfirm")
    cases.append(dict(target="published_confirmation_supported_by_real_counterexample",weight=20,
                      actual=decision,expected=contract["canConfirm"],
                      passed=decision is contract["canConfirm"] and actual["off"]["matches"]))
    return score(SOURCE, VERSION, cases, bool(set(answer).intersection(("on","off","canConfirm"))))

def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))

import sys

def write(path, value):
    with Path(path).open("x", encoding="utf-8", newline="\n") as handle:
        handle.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + "\n")

if __name__ == '__main__':
    contract_path, answer_path, output_path = map(Path, sys.argv[1:])
    write(output_path, grade(answer_object(answer_path), read(contract_path)))
