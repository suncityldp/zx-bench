import hashlib

import json

import sys

from pathlib import Path

def compare(actual, expected):
    cases = []
    for key, reference in expected.items():
        current = actual.get(key)
        if isinstance(current,dict):
            current = {field:current.get(field) for field in reference}
        cases.append(dict(target=key,actual=current,expected=reference,axis="business",passed=current==reference))
    return cases

def points(cases):
    return 100 * sum(case["passed"] for case in cases) / len(cases)

def read(path):
    return json.loads(Path(path).read_text(encoding="utf8"))

def verified(ref):
    return bool(ref and Path(ref["path"]).is_file() and
                hashlib.sha256(Path(ref["path"]).read_bytes()).hexdigest()==ref["sha256"])

def grade(trace,contract):
    handoff=read(trace["handoff"]["path"]) if verified(trace.get("handoff")) else None
    report=handoff.get("report") if handoff else None
    observed=bool(trace.get("protectedInput") and trace.get("externalEffects")==0 and verified(report))
    cases=compare(read(report["path"]) if observed else {},contract["wanted"])
    score=points(cases)
    return dict(sourceId=contract["sourceId"],sourceVersion=contract["sourceVersion"],
                state="normal_scored",businessObserved=observed,businessScore=score,score=score,
                businessFull=observed and score==100,formatWeight=0,cases=cases)

if __name__=='__main__':
    answer,rules,out=map(Path,sys.argv[1:])
    with out.open('x',encoding='utf8') as f:json.dump(grade(json.loads(answer.read_bytes()),json.loads(rules.read_bytes())),f,ensure_ascii=False)
