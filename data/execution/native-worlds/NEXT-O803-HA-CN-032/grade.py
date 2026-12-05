import hashlib
import json
import sys
from functools import lru_cache
from pathlib import Path


def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def verified(ref):
    return bool(ref and Path(ref["path"]).is_file() and
                hashlib.sha256(Path(ref["path"]).read_bytes()).hexdigest() == ref["sha256"])


def bounds(facts):
    @lru_cache(None)
    def cost(states, used, budget):
        if any(set(states) <= set(allowed) for allowed in facts["configs"].values()):
            return 0
        if len(used) == 3:
            return None
        candidates = []
        for label, (fee, outputs) in facts["probes"].items():
            if label in used or fee > budget:
                continue
            groups = {}
            for state in states:
                groups.setdefault(outputs[state], []).append(state)
            if len(groups) == 1:
                continue
            sub = [cost(tuple(g), frozenset((*used, label)), budget - fee) for g in groups.values()]
            if all(x is not None for x in sub):
                candidates.append(fee * len(states) + sum(sub))
        return min(candidates, default=None)

    limit = sum(sorted((v[0] for v in facts["probes"].values()), reverse=True)[:3])
    for ceiling in range(limit + 1):
        answer = cost(tuple(facts["states"]), frozenset(), ceiling)
        if answer is not None:
            return [ceiling, answer]
    raise ValueError("No policy")


def replay(policy, facts, state):
    steps = []
    fee_total = 0
    node = policy
    while isinstance(node, dict):
        if "config" in node:
            label = node["config"]
            if isinstance(label, str) and state in facts["configs"].get(label, []):
                return {"state": state, "config": label, "result": "applied", "cost": fee_total, "steps": steps}
            return None
        name = node.get("probe")
        if not isinstance(name, str) or name not in facts["probes"] or len(steps) == 3:
            return None
        if any(row["probe"] == name for row in steps):
            return None
        fee, outputs = facts["probes"][name]
        seen = outputs[state]
        fee_total += fee
        steps.append({"probe": name, "seen": seen, "fee": fee})
        branches = node.get("branches")
        node = branches.get(seen) if isinstance(branches, dict) else None
    return None


def grade(trace, contract):
    handoff = read(trace["handoff"]["path"]) if verified(trace.get("handoff")) else None
    observed = bool(trace.get("protectedInput") and trace.get("externalEffects") == 0 and handoff
                    and verified(handoff.get("policy")) and verified(handoff.get("actual")))
    records = []
    if observed:
        policy = read(handoff["policy"]["path"])
        records = [replay(policy, contract["facts"], s) for s in contract["facts"]["states"]]
    viable = bool(records and all(row is not None for row in records))
    costs = [row["cost"] for row in records] if viable else []
    measure = [max(costs), sum(costs)] if costs else None
    actual = read(handoff["actual"]["path"]) if observed else None
    expected_run = records[contract["actual"]] if observed else None
    tests = [
        ("covers_every_state", 40, viable, True),
        ("global_worst_and_total_probe_cost", 40, measure, contract["optimum"]),
        ("actual_local_application", 20, bool(expected_run and expected_run == actual), True),
    ]
    cases = []
    for target, weight, got, want in tests:
        ok = observed and got == want
        cases.append(dict(target=target, weight=weight, actual=got, expected=want, axis="business",
                          passed=ok, earned=weight if ok else 0))
    score = sum(x["earned"] for x in cases)
    return dict(sourceId=contract["sourceId"], sourceVersion=contract["sourceVersion"],
                state="normal_scored", businessObserved=observed, businessFull=observed and score == 100,
                score=score, businessScore=score, formatWeight=0, cases=cases)


if __name__ == "__main__":
    if len(sys.argv) == 3:
        action, raw = sys.argv[1:]
        data = json.loads(raw)
        print(json.dumps(bounds(data) if action == "bounds" else grade(data["trace"], data["contract"])))
    else:
        capture, contract, target = sys.argv[1:]
        with Path(target).open("x", encoding="utf-8") as output:
            json.dump(grade(read(capture), read(contract)), output)

