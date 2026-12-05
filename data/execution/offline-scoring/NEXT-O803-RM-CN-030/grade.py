import json
import re
import sys
from pathlib import Path

c_path, a_path, out = map(Path,sys.argv[1:])
contract=json.loads(c_path.read_bytes())
meta=dict(sourceId=contract["sourceId"],sourceVersion=contract["sourceVersion"],formatWeight=0)
raw=a_path.read_text(encoding="utf-8-sig").strip()
if raw.startswith("```") and raw.endswith("```"):
    raw=raw.split("\n",1)[1].removesuffix("```").strip()
try:
    answer=json.loads(raw)
except ValueError:
    answer=None

def write(report):
    with out.open("x",encoding="utf-8",newline="\n") as f:
        json.dump(report,f,ensure_ascii=False,indent=2)
        f.write("\n")

if not isinstance(answer,dict):
    write(dict(**meta,state="carrier_unknown",businessObserved=False,businessScore=None,businessFull=None))
    raise SystemExit(0)

def equals(actual,expected):
    if type(actual) is int:
        return actual==expected
    return (isinstance(actual,str) and re.fullmatch(r"[0-9]+",actual) is not None
            and (actual.lstrip("0") or "0")==str(expected))

cases=[]
for version, fields in contract["expected"].items():
    supplied=answer.get(version)
    supplied=supplied if isinstance(supplied,dict) else {}
    for key,expected in fields.items():
        actual=supplied.get(key)
        passed=equals(actual,expected)
        points=contract["weights"][key]
        cases.append(dict(target=version+"."+key,weight=points,actual=actual,expected=expected,passed=passed,
                          axis="business",earned=points if passed else 0))
score=sum(row["earned"] for row in cases)
write(dict(**meta,state="normal_scored",businessObserved=True,businessScore=score,businessFull=score==100,score=score,cases=cases))
