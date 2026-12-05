import hashlib

import json

import sys

from pathlib import Path

def comparisons(actual,wanted):
    items=actual.get("items") if isinstance(actual,dict) else None
    have=items if isinstance(items,list) else []
    want=wanted["items"]
    rows=[(f"rank-{i+1}",have[i] if i<len(have) else None, row) for i,row in enumerate(want)]
    rows.append(("shortlist_length",len(have),len(want)))
    return rows

def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))

def verified(ref):
    return bool(ref and Path(ref["path"]).is_file() and
                hashlib.sha256(Path(ref["path"]).read_bytes()).hexdigest()==ref["sha256"])

def grade(trace,contract):
    handoff=read(trace["handoff"]["path"]) if verified(trace.get("handoff")) else None
    f=handoff.get("report") if handoff else None
    observed=bool(trace.get("protectedInput") and trace.get("externalEffects")==0 and verified(f))
    report=read(f["path"]) if observed else {}
    cases=[]
    for key,actual,want in comparisons(report,contract["wanted"]):
        ok=observed and actual==want
        cases.append(dict(target=key,actual=actual,expected=want,axis="business",passed=ok))
    score=100*sum(x["passed"] for x in cases)/len(cases)
    return dict(sourceId=contract["sourceId"],sourceVersion=contract["sourceVersion"],
                state="normal_scored",businessObserved=observed,businessFull=observed and score==100,
                score=score,businessScore=score,formatWeight=0,cases=cases)

if __name__=='__main__':
    answer,rules,out=map(Path,sys.argv[1:])
    with out.open('x',encoding='utf8') as f:json.dump(grade(json.loads(answer.read_bytes()),json.loads(rules.read_bytes())),f,ensure_ascii=False)
