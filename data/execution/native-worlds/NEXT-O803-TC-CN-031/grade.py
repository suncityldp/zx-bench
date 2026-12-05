import hashlib

import json

import sys

from pathlib import Path

def compare(actual, wanted):
    cases = []
    for k, gold in wanted.items():
        got = actual.get(k)
        report = {}
        if isinstance(got,dict):
            report["action"] = got.get("action")
            for field in ("preview","current"):
                seq = got.get(field)
                report[field] = sorted(seq) if isinstance(seq,list) and all(isinstance(s,str) for s in seq) else None
        cases.append(dict(target=k,actual=report,expected=gold,axis="business",passed=report==gold))
    return cases

def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))

def verified(ref):
    return bool(ref and Path(ref["path"]).is_file() and
                hashlib.sha256(Path(ref["path"]).read_bytes()).hexdigest() == ref["sha256"])

def points(cases):
    return 100 * sum(row["passed"] for row in cases) / len(cases)

def grade(trace, contract):
    handoff = read(trace["handoff"]["path"]) if verified(trace.get("handoff")) else None
    artifact = handoff.get("report") if handoff else None
    observed = bool(trace.get("protectedInput") and trace.get("externalEffects") == 0 and verified(artifact))
    rows = compare(read(artifact["path"]) if observed else {},contract["wanted"])
    p = points(rows)
    return dict(sourceId=contract["sourceId"],sourceVersion=contract["sourceVersion"],
                state="normal_scored",businessObserved=observed,businessScore=p,
                businessFull=observed and p==100,score=p,formatWeight=0,cases=rows)

if __name__=='__main__':
    answer,rules,out=map(Path,sys.argv[1:])
    with out.open('x',encoding='utf8') as f:json.dump(grade(json.loads(answer.read_bytes()),json.loads(rules.read_bytes())),f,ensure_ascii=False)
