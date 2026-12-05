from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys


TOOL = "submit_sparse_packing_program"


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def checked(ref):
    path = Path(ref["path"])
    if sha256(path.read_bytes()).hexdigest() != ref["sha256"]:
        raise ValueError(f"Frozen packing artifact changed: {path}")
    return path


def write(path, value):
    with path.open("x", encoding="utf-8", newline="\n") as handle:
        json.dump(value, handle, ensure_ascii=False, indent=2)
        handle.write("\n")


def submitted_program(capture_path):
    capture = read(capture_path)
    events = capture["events"]
    if not (capture["protectedInput"] and capture["externalEffects"] == 0 and capture["handoff"]
            and len(events) == 1 and events[0]["name"] == TOOL and events[0]["result"]["delivered"]):
        return None
    owned = capture_path.parent.resolve() / "tool-context"
    handoff = checked(capture["handoff"])
    if handoff.resolve() != owned / "sparse-packing-handoff.json":
        raise ValueError("Native handoff does not belong to the candidate run")
    program = read(handoff)["program"]
    source = checked(program)
    if source.resolve() != owned / "pack_medium.py":
        raise ValueError("Submitted source does not belong to the candidate run")
    if source.read_bytes() != events[0]["args"]["code"].encode("utf-8"):
        raise ValueError("Submitted source bytes differ from the native function argument")
    return program


def main():
    args = sys.argv[1:]
    if len(args) == 3:
        verb = "grade"
        capture, config, output = args
    else:
        verb, capture, config, output = args
    contract = read(Path(config))
    program = submitted_program(Path(capture))
    destination = Path(output)
    node = "node"
    scorer = checked(contract["originalScorer"])
    business_contract = checked(contract["originalContract"])
    for artifact in contract["runtimeInputs"]:
        checked(artifact)
    if verb == "validate":
        if program is None:
            raise ValueError("Expected one complete local program handoff")
        write(destination, {"program": program, "scorer": contract["originalScorer"],
                            "gradingContract": contract["originalContract"], "graderInvocations": 0})
    elif verb == "grade":
        if program is None:
            write(destination, {"sourceId": contract["sourceId"], "sourceVersion": contract["sourceVersion"],
                                "state": "native_delivery_unknown", "score": None, "businessScore": None,
                                "businessObserved": False, "businessFull": None, "formatOnlyNonFull": False})
        else:
            subprocess.run([node, scorer, business_contract, checked(program), destination], check=True)
    else:
        raise ValueError("Expected validate or grade")


if __name__ == "__main__":
    main()
