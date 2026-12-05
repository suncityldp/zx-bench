import csv
import json
import sys
from pathlib import Path

out = Path(sys.argv[1])


def save(name, header, rows):
    path = out / name
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow(header)
        writer.writerows(rows)
    with path.open(newline="", encoding="utf-8") as handle:
        reader = csv.reader(handle)
        next(reader)
        return list(reader)

tree = {"a": "root", "b": "a", "c": "a", "d": "c", "e": "root", "f": "d"}
targets = ("a", "c")


def run(name, mode):
    nodes = dict(tree)
    archived, state = [], "ok"
    if mode == "snapshot":
        order = list(nodes)
    elif mode == "keys_view":
        order = nodes.keys()
    elif mode == "reversed_live":
        order = reversed(nodes)
    else:
        order = nodes
    try:
        for child in order:
            if child in targets and child in nodes:
                parent = nodes.pop(child)
                archived.append([child, parent])
                for key, value in nodes.items():
                    if value == child:
                        nodes[key] = parent
                if mode == "tombstone":
                    nodes[child + "-tomb"] = parent
    except RuntimeError:
        state = "runtime_error"
    return {
        "archived": save(name + "-archived.csv", ["node", "parent"], archived),
        "tree": save(name + "-tree.csv", ["node", "parent"], [[k, v] for k, v in nodes.items()]),
        "state": state,
    }


result = {mode: run(mode, mode) for mode in
          ("live", "keys_view", "snapshot", "reversed_live", "tombstone")}

(out / "report.json").write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
