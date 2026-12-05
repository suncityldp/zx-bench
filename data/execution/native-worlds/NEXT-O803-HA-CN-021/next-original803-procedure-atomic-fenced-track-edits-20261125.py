import hashlib
import json
import re
import sys
from pathlib import Path

HEADING = re.compile(r"^##(?: +|$)")
FENCE = re.compile(r"^\s{0,3}(["+chr(96)+r"~])\1{2,}")


def outside(lines):
    fence=None
    for i,line in enumerate(lines):
        candidate=FENCE.match(line)
        if fence is not None:
            if candidate and candidate[1]==fence[0] and len(candidate[0].strip())>=fence[1] and not line[candidate.end():].strip():
                fence=None
            continue
        if candidate:
            fence=(candidate[1],len(candidate[0].strip()))
        else:
            yield i,line


def choose(text, shortcut=False):
    lines=text.splitlines()
    visible=list(enumerate(lines)) if shortcut else list(outside(lines))
    headings=[i for i,line in visible if line=="## Procedure (approved)"]
    hold={"status":"clarify_step","afterLine":None}
    if len(headings)!=1:
        return hold
    start=headings[0]
    stop=next((i for i,line in visible if i>start and HEADING.match(line)),len(lines))
    section=[(i,line) for i,line in visible if start<i<stop]
    anchors=[i for i,line in section if line=="2. Record rollout receipt"]
    if len(anchors)!=1:
        return hold
    i=anchors[0]
    third=[(j,line) for j,line in section if line.startswith("3.")]
    if not third:
        return {"status":"patch","afterLine":i+1}
    if third==[(i+1,"3. Verify rollback plan")]:
        return {"status":"already_current","afterLine":None}
    return hold


def apply(data,proposals):
    manuals=data["screens"]["manuals"]
    if not isinstance(proposals,dict) or set(proposals)!=set(manuals):
        return {}
    actual={}
    for key,text in manuals.items():
        edit=proposals[key]
        if not isinstance(edit,dict) or edit.get("status") not in {"patch","clarify_step","already_current"}:
            continue
        mode=edit["status"]
        if mode=="patch":
            lines=text.splitlines(keepends=True)
            after=edit.get("afterLine")
            if type(after) is not int or not 1<=after<=len(lines):
                continue
            if not lines[after-1].endswith("\n"):
                lines[after-1]+="\n"
            lines.insert(after,data["scope"]["approvedStep"]+"\n")
            text="".join(lines)
        actual[key]={"status":mode,"text":text}
    return actual


def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def verified(ref):
    return bool(ref and Path(ref["path"]).is_file() and
                hashlib.sha256(Path(ref["path"]).read_bytes()).hexdigest() == ref["sha256"])


def grade(trace,contract):
    handoff=read(trace["handoff"]["path"]) if verified(trace.get("handoff")) else None
    f=handoff.get("report") if handoff else None
    observed=bool(trace.get("protectedInput") and trace.get("externalEffects")==0 and verified(f))
    have=read(f["path"]) if observed else {}
    expected=contract["wanted"]
    cases=[]
    for target,want in expected.items():
        actual=have.get(target) if isinstance(have,dict) else None
        ok=observed and actual==want
        cases.append(dict(target=target,actual=actual,expected=want,axis="business",passed=ok))
    score=100*sum(x["passed"] for x in cases)/len(cases)
    return dict(sourceId=contract["sourceId"],sourceVersion=contract["sourceVersion"],
                state="normal_scored",businessObserved=observed,businessFull=observed and score==100,
                score=score,businessScore=score,formatWeight=0,cases=cases)


if __name__=="__main__":
    if len(sys.argv)==3:
        action,raw=sys.argv[1:]
        data=json.loads(raw)
        if action=="prepare":
            catalog=data["screens"]["manuals"]
            expected={k:choose(t) for k,t in catalog.items()}
            negative={k:choose(t,True) for k,t in catalog.items()}
            wanted,wrong=apply(data,expected),apply(data,negative)
            out=dict(expected=expected,negative=negative,wanted=wanted,
                     negativeScore=100*sum(wrong[k]==v for k,v in wanted.items())/len(wanted))
        elif action=="apply":
            out=apply(data["facts"],data["report"])
        else:
            out=grade(data["trace"],data["contract"])
        print(json.dumps(out))
    else:
        capture,contract,target=sys.argv[1:]
        with Path(target).open("x",encoding="utf8") as out:
            json.dump(grade(read(capture),read(contract)),out)

