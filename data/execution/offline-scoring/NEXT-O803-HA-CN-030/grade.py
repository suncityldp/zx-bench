import hashlib
import json
import re
import subprocess
import sys
import time
from pathlib import Path

IMAGE = "sha256:d09d15e60962ca365d1cd544a48773bac9d33f2fb1b00f2aa0deec78ade7dc31"
DOCKER = ['docker', 'run', '-i', '--rm', '--pull=never', '--network', 'none',
          '--read-only', '--tmpfs', '/tmp', '--pids-limit', '64', '--memory', '256m',
          IMAGE, 'python', '-c']
WRAPPER = r"""
import json, os, subprocess, sys
payload = json.load(sys.stdin)
os.makedirs("/tmp/w/out")
with open("/tmp/w/program.py", "w", encoding="utf-8", newline="") as f:
    f.write(payload["program"])
subprocess.run([sys.executable, "program.py", "/tmp/w/out"], cwd="/tmp/w",
               capture_output=True, text=True, check=True)
with open("/tmp/w/out/report.json", encoding="utf-8") as f:
    report = json.load(f)
print(json.dumps({"python": sys.version.split()[0], "report": report,
                  "files": sorted(os.listdir("/tmp/w/out"))}, ensure_ascii=False))
"""


def parse_answer(text):
    """Line-based fence scanner: a closing fence of a non-JSON block can never open the next block."""
    text = text.strip().lstrip("\ufeff")
    blocks, cur, opener, lang = [], None, None, ""
    for line in text.splitlines():
        s = line.strip()
        if cur is None:
            m = re.match(r"^(`{3,}|~{3,})\s*([\w+.-]*)\s*$", s)
            if m:
                cur, opener, lang = [], m.group(1), m.group(2).lower()
        elif s and set(s) == {opener[0]} and len(s) >= len(opener):
            blocks.append((lang, "\n".join(cur)))
            cur = None
        else:
            cur.append(line)
    preferred = [b for l, b in blocks if l in ("json", "")]
    for chunk in reversed([text] + [b for _, b in blocks] + preferred):
        try:
            value = json.loads(chunk)
        except ValueError:
            continue
        if isinstance(value, dict):
            return value
    return None


def canon(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True)


def write(out, report):
    with out.open("x", encoding="utf-8", newline="\n") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
        f.write("\n")


contract_path, answer_path, out = map(Path, sys.argv[1:])
contract = json.loads(contract_path.read_text(encoding="utf-8"))
stage = contract_path.parent
meta = dict(sourceId=contract["sourceId"], sourceVersion=contract["sourceVersion"], formatWeight=0)
program = (stage / "legacy" / "program.py").read_text(encoding="utf-8")
assert hashlib.sha256(program.encode("utf-8")).hexdigest() == contract["legacySha256"]["program.py"], "LEGACY_FILE_DRIFT"
started = time.monotonic()
done = subprocess.run(DOCKER + [WRAPPER], input=json.dumps({"program": program}, ensure_ascii=False),
                      capture_output=True, text=True, timeout=120)
if done.returncode != 0:
    raise RuntimeError("PINNED_RUNTIME_FAILED: " + done.stderr[-2000:])
facts = json.loads(done.stdout)
elapsed = round(time.monotonic() - started, 3)
assert facts["python"] == contract["runtime"]["python"], "RUNTIME_VERSION_DRIFT"
assert facts["files"] == contract["runtime"]["assertFacts"]["producedFiles"], "RUNTIME_FACT_DRIFT:producedFiles"
frozen = contract["expected"]
assert canon(facts["report"]) == canon(frozen), "FROZEN_EXPECTATION_DRIFT"
answer = parse_answer(answer_path.read_text(encoding="utf-8-sig"))
if not isinstance(answer, dict):
    write(out, dict(**meta, state="carrier_unknown", businessObserved=False, businessScore=None, businessFull=None))
    raise SystemExit(0)
cases = []
for case in contract["cases"]:
    scenario, field = case["scenario"], case["field"]
    block = answer.get(scenario)
    actual = block.get(field) if isinstance(block, dict) else None
    expected = frozen[scenario][field]
    passed = isinstance(block, dict) and field in block and canon(actual) == canon(expected)
    cases.append(dict(target=scenario + "." + field, weight=case["weight"], actual=actual, expected=expected,
                      passed=passed, axis="business", earned=case["weight"] if passed else 0))
score = round(sum(c["earned"] for c in cases), 2)
full = all(c["passed"] for c in cases)
write(out, dict(**meta, state="normal_scored", businessObserved=True, businessScore=100.0 if full else score,
                businessFull=full, score=100.0 if full else score, cases=cases, containerImage=IMAGE,
                runtimeFacts=dict(python=facts["python"], producedFiles=len(facts["files"])),
                graderElapsedSeconds=elapsed, candidateExecuted=False,
                networkDisabled=True, modelCalls=0, APIJudgeCalls=0))
