import hashlib

import json

import sys

from pathlib import Path

def compare(actual, expected):
    details = []
    for case, wanted in expected.items():
        row = actual.get(case)
        if isinstance(row,dict) and type(row.get("notice")) is bool:
            row = {k:row.get(k) for k in ("notice","status")}
        details.append(dict(target=case,actual=row,expected=wanted,axis="business",passed=row==wanted))
    return details

def points(details):
    return 100 * sum(row["passed"] for row in details) / len(details)

def read(path):
    return json.loads(Path(path).read_text(encoding="utf8"))

def verified(ref):
    return bool(ref and Path(ref["path"]).is_file() and
                hashlib.sha256(Path(ref["path"]).read_bytes()).hexdigest()==ref["sha256"])

def grade(trace,contract):
    handoff=read(trace["handoff"]["path"]) if verified(trace.get("handoff")) else None
    report=handoff.get("report") if handoff else None
    observed=bool(trace.get("protectedInput") and trace.get("externalEffects")==0 and verified(report))
    results=compare(read(report["path"]) if observed else {},contract["wanted"])
    score=points(results)
    return dict(sourceId=contract["sourceId"],sourceVersion=contract["sourceVersion"],
                state="normal_scored",businessObserved=observed,businessScore=score,score=score,
                businessFull=observed and score==100,formatWeight=0,cases=results)

if __name__=='__main__':
    answer,rules,out=map(Path,sys.argv[1:])
    with out.open('x',encoding='utf8') as f:json.dump(grade(json.loads(answer.read_bytes()),json.loads(rules.read_bytes())),f,ensure_ascii=False)
