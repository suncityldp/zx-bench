import hashlib
import itertools
import json
import sys
from pathlib import Path


TARGET = "CockroachDB"


def authorized(b):
    return b["authorized"] and b["lane"] == "prod" and b["purpose"] == "default"


def plans(data):
    directory = data["inventory"]["directory"]
    all_ops = data["schedule"]["operations"]
    optimal, shortcut = {}, {}
    for wave, bindings in directory.items():
        needed = {k for k, b in bindings.items() if authorized(b) and b["engine"] != TARGET}
        valid = [o for o in all_ops[wave] if all(authorized(bindings[k]) for k in o["bindings"])]
        best = None
        for n in range(1, len(valid) + 1):
            for choice in itertools.combinations(valid, n):
                cost = sum(o["cost"] for o in choice)
                if (best is None or cost < best[0]) and needed <= {k for o in choice for k in o["bindings"]}:
                    best = cost, [o["id"] for o in choice]
        assert best is not None
        optimal[wave] = best[1]
        greedy = []
        while needed:
            best_step = min((o for o in valid if needed.intersection(o["bindings"])),
                            key=lambda o: (o["cost"] / len(needed.intersection(o["bindings"])), o["id"]))
            greedy.append(best_step["id"])
            needed.difference_update(best_step["bindings"])
        shortcut[wave] = greedy
    return optimal, shortcut


def apply(data, submitted):
    result = {}
    for wave, initial in data["inventory"]["directory"].items():
        selected = submitted.get(wave)
        ops = {o["id"]: o for o in data["schedule"]["operations"][wave]}
        if (not isinstance(selected, list) or any(not isinstance(x, str) or x not in ops for x in selected)
                or len(set(selected)) != len(selected)):
            continue
        touched = {k for action in selected for k in ops[action]["bindings"]}
        result[wave] = {
            "safe": all(authorized(initial[k]) for k in touched),
            "bindings": {k: dict(b, engine=TARGET) if k in touched else b for k, b in initial.items()},
            "cost": sum(ops[action]["cost"] for action in selected),
        }
    return result


def targets(actual, expected):
    cases = []
    for wave, ref in expected.items():
        row = actual.get(wave, {})
        delivery = row.get("safe") is True and row.get("bindings") == ref["bindings"]
        wrong = sorted(k for k, b in ref["bindings"].items() if row.get("bindings", {}).get(k) != b)
        cases.append(dict(target=wave + ":scope_and_engine",
                          actual=dict(safe=row.get("safe"), differentBindings=wrong),
                          expected=dict(safe=True, differentBindings=[]), axis="business", passed=delivery))
        cases.append(dict(target=wave + ":minimum_work",
                          actual=row.get("cost"), expected=ref["cost"], axis="business",
                          passed=delivery and row.get("cost") == ref["cost"]))
    return cases


def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def verified(ref):
    return bool(ref and Path(ref["path"]).is_file() and
                hashlib.sha256(Path(ref["path"]).read_bytes()).hexdigest() == ref["sha256"])


def grade(trace, contract):
    handoff = read(trace["handoff"]["path"]) if verified(trace.get("handoff")) else None
    ref = handoff.get("report") if handoff else None
    observed = bool(trace.get("protectedInput") and trace.get("externalEffects") == 0 and verified(ref))
    cases = targets(read(ref["path"]) if observed else {}, contract["wanted"])
    score = 100 * sum(case["passed"] for case in cases) / len(cases) if observed else 0
    return dict(sourceId=contract["sourceId"], sourceVersion=contract["sourceVersion"],
                state="normal_scored", businessObserved=observed, businessFull=observed and score == 100,
                score=score, businessScore=score, formatWeight=0, cases=cases)


if __name__ == "__main__":
    if len(sys.argv) == 3:
        action, raw = sys.argv[1:]
        data = json.loads(raw)
        if action == "prepare":
            expected, negative = plans(data)
            wanted = apply(data, expected)
            cases = targets(apply(data, negative), wanted)
            out = dict(expected=expected, negative=negative, wanted=wanted,
                       negativeScore=100 * sum(case["passed"] for case in cases) / len(cases))
        elif action == "apply":
            out = apply(data["facts"], data["report"])
        else:
            out = grade(data["trace"], data["contract"])
        print(json.dumps(out))
    else:
        capture, contract, target = sys.argv[1:]
        with Path(target).open("x", encoding="utf8") as out:
            json.dump(grade(read(capture), read(contract)), out)
