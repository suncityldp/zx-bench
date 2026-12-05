import hashlib

import json

import sys

from pathlib import Path

def compare(actual, expected):
    rows = []
    for key, gold in expected.items():
        result = actual.get(key)
        if isinstance(result,dict):
            result = {field:result.get(field) for field in gold}
        rows.append(dict(target=key,actual=result,expected=gold,axis="business",passed=result==gold))
    return rows

def points(rows):
    return 100 * sum(r["passed"] for r in rows) / len(rows)

def read(path):
    return json.loads(Path(path).read_text(encoding="utf8"))

def verified(ref):
    return bool(ref and Path(ref["path"]).is_file() and
                hashlib.sha256(Path(ref["path"]).read_bytes()).hexdigest()==ref["sha256"])

def grade(trace,contract):
    handoff=read(trace["handoff"]["path"]) if verified(trace.get("handoff")) else None
    report=handoff.get("report") if handoff else None
    observed=bool(trace.get("protectedInput") and trace.get("externalEffects")==0 and verified(report))
    rows=compare(read(report["path"]) if observed else {},contract["wanted"])
    n=points(rows)
    return dict(sourceId=contract["sourceId"],sourceVersion=contract["sourceVersion"],
                state="normal_scored",businessObserved=observed,businessScore=n,score=n,
                businessFull=observed and n==100,formatWeight=0,cases=rows)

if __name__=='__main__':
    answer,rules,out=map(Path,sys.argv[1:])
    with out.open('x',encoding='utf8') as f:json.dump(grade(json.loads(answer.read_bytes()),json.loads(rules.read_bytes())),f,ensure_ascii=False)
