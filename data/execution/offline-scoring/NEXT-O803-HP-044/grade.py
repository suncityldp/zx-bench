import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
ROOT=Path(__file__).resolve().parent
import inspect

import io

import json

from pathlib import Path

import platform

from subprocess import PIPE, run

import sys

import tarfile

from local_io import answer_object, read, ref, write

SOURCE = "HP-044"

SLUG = "charter-archive-release-path-evidence"

VERSION = "4.0.0-" + SLUG

IMAGE = "sha256:661e99543f1a8ac4c15a96aba687ac6b327f849e3070a2157168435052992834"

HISTORY = ["C2", "C3", "C4"]

RECORDS = [
    ("material", "file", "V1;e1 K F AR;e2 F W A;e3 K G RT;e4 G W RT;e5 F G R"),
    ("company", "hard", "material"),
    ("material", "file", "V2;q1 K H AT;q2 H W AT;q3 K J AR;q4 J W AR;q5 H J T"),
    ("carry", "hard", "material"),
    ("renewed", "sym", "material"),
    ("future", "hard", "later"),
    ("material", "file", "V3;s1 K N RT;s2 N W T;s3 K M AR;s4 M W R;s5 K P ART;s6 P W ART"),
    ("later", "file", "V4;u1 K W T"),
]

REQUESTS = {"company":"company", "carry":"carry", "renewed":"renewed", "savedEntry":2, "future":"future"}

def acquire(records, requests):
    file = io.BytesIO()
    with tarfile.open(fileobj=file, mode="w") as archive:
        for name, kind, value in records:
            member = tarfile.TarInfo(name)
            if kind == "file":
                body = value.encode("ascii")
                member.size = len(body)
                archive.addfile(member, io.BytesIO(body))
            else:
                member.type = tarfile.LNKTYPE if kind == "hard" else tarfile.SYMTYPE
                member.linkname = value
                archive.addfile(member)
    file.seek(0)
    output = {}
    with tarfile.open(fileobj=file, mode="r") as archive:
        for key, locate in requests.items():
            member = archive.getmembers()[locate] if isinstance(locate,int) else locate
            try:
                output[key] = archive.extractfile(member).read().decode("ascii")
            except KeyError:
                output[key] = None
    return output

def path_choices(body):
    if body is None:
        return dict(version=None, paths={})
    version, *lines = body.split(";")
    edges = [line.split() for line in lines]
    reachable = {}

    def visit(node, rights, previous, steps):
        if node == "W":
            reachable.setdefault("".join(sorted(rights)), []).append(steps)
            return
        for edge, src, dst, allowed in edges:
            if src == node and dst not in previous and (common := rights.intersection(allowed)):
                visit(dst, common, previous | {dst}, [*steps,edge])

    visit("K",set("ART"),{"K"},[])
    maximal = {power:steps for power,steps in reachable.items()
               if not any(set(power) < set(other) for other in reachable)}
    return dict(version=version,paths=maximal)

def grade(answer, contract):
    submitted = answer.get("exhibits")
    history = answer.get("history")
    observed = "history" in answer or "exhibits" in answer
    case = (isinstance(history,list) and all(isinstance(x,str) for x in history) and
            sorted(history) == contract["history"])
    checks = [dict(target="historical_claims",axis="business",actual=history,passed=case)]
    for name, allowed in contract["exhibits"].items():
        actual = submitted.get(name) if isinstance(submitted,dict) else None
        paths = actual.get("paths") if isinstance(actual,dict) else None
        verified = (isinstance(paths,dict) and set(paths)==set(allowed["paths"]) and
                    all(p in allowed["paths"][key] for key,p in paths.items()) and
                    "version" in actual and actual["version"] == allowed["version"])
        checks.append(dict(target=name,actual=actual,expected=allowed,axis="business",passed=verified))
    score = 100*sum(r["passed"] for r in checks)/len(checks) if observed else None
    return dict(sourceId=SOURCE,sourceVersion=VERSION,state="normal_scored" if observed else "carrier_unknown",
                businessObserved=observed,businessFull=observed and score==100,
                businessScore=score,score=score,formatWeight=0,cases=checks)

def isolated(answer, contract):
    runtime = "\n".join(("import json,sys", f"SOURCE = {SOURCE!r}", f"VERSION = {VERSION!r}",
                         inspect.getsource(grade), "print(json.dumps(grade(*json.load(sys.stdin))))"))
    result = run(['docker', 'run', '--rm', '--network', 'none', '--read-only', '--pull=never',
                  '-i', contract["expectedImageId"], 'python', '-c', runtime],
                 input=json.dumps([answer,contract]),encoding="utf8",stdout=PIPE,check=True,timeout=30)
    return json.loads(result.stdout)

if __name__ == '__main__':
    c, a, o = map(Path, sys.argv[1:])
    write(o, isolated(answer_object(a), read(c)))
