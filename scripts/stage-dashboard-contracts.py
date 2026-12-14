"""Stage the two dashboard graders in a new development workspace.

python scripts/stage-dashboard-contracts.py <release root> <new directory>
The original registry, release files and historical scores stay unchanged.
"""
from hashlib import sha256
import json
from pathlib import Path
import sys

GRADERS = {
    "ZX-SO-ROLLING-SERVICE-WALL-010": "9a2fe754f06ea8ef04e4875117f66c98079921e5e0727f8769516c088e4422a4",
    "ZX-SO-INTERCHANGE-LOAD-BOARD-013": "731fd7b114870b386a619ad293f109995990b99c5c64333260ef7fffdafe9e29",
}
CLAUSE = (
    "布局按板框检查。某板柱条缺失、编号重复、几何参数缺失或读数不符时，"
    "该板不计图表分，其他板的图表分与布局分单独计算。板框编号仍须唯一。"
)


def revise_grader(data, expected):
    source = data.decode().replace("\r\n", "\n")
    if sha256(source.encode()).hexdigest() != expected:
        raise ValueError("Unexpected dashboard grader")
    source = source.replace(
        "    ok=set(keys)==expected and len(keys)==len(expected)",
        """    counts=Counter(keys)
    ok=set(keys)<=expected and all(counts[s['id']]==1 for s in panels)""",
    )
    source = source.replace("if box is None:", "if counts[key]!=1:")
    source = source.replace(
        "            if node is None:correct=False;continue",
        """            if counts[bar]!=1:correct=False;continue
            try:geometry=nums(node,'x y width height')
            except (KeyError,ValueError):
                correct=False
                continue""",
    )
    return source.replace("zip(nums(node,'x y width height'),target)", "zip(geometry,target)").encode()


def encode(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode()


def stage(root, dest):
    registry = Path("data/execution/native-artifacts.json")
    sources = json.loads((root / registry).read_bytes())["sources"]
    selected = [s for s in sources if s["sourceId"] in GRADERS]
    if {s["sourceId"] for s in selected} != GRADERS.keys() or len(selected) != len(GRADERS):
        raise ValueError("Missing or duplicate dashboard")
    files = {}
    for s in selected:
        refs = [s[k] for k in ("public", "runtime", "artifactContract", "qualification")]
        refs.extend(s["requiredArtifacts"] + s["candidateVisible"])
        for ref in refs:
            path = ref["path"]
            data = (root / path).read_bytes()
            if sha256(data).hexdigest() != ref["sha256"]:
                raise ValueError(path)
            if path.endswith("/grade.py"):
                data = revise_grader(data, GRADERS[s["sourceId"]])
            elif path == s["public"]["path"]:
                public = json.loads(data)
                public["task"] += "\n" + CLAUSE
                data = encode(public)
            files[path] = data
            ref["sha256"] = sha256(data).hexdigest()
        s.update(sourceVersion="1.0.1-review-charts", integrationRevision="dashboard-chart-credit-1",
                 reviewStatus="candidate", formalAdoption=False, outputRoot="logs/review/" + s["sourceId"])
    dest.mkdir()
    files[registry] = encode({"sources": selected})
    for name, data in files.items():
        target = dest / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)


if __name__ == "__main__":
    stage(Path(sys.argv[1]), Path(sys.argv[2]))
