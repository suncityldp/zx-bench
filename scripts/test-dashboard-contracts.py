"""Run from a staged workspace, passing its path as the argument."""
import copy
import json
import math
from pathlib import Path
import runpy
import sys
from xml.etree import ElementTree as ET


def read(path):
    return json.loads(path.read_bytes())


def render(instance, boxes):
    w, h = (instance["width"], instance["height"]) if instance["kind"] == "mosaic2" else (288, 216)
    doc = ET.Element("svg", xmlns="http://www.w3.org/2000/svg", width=str(w),
                     height=str(h), viewBox=f"0 0 {w} {h}")

    def rect(key, x, y, width, height, color):
        ET.SubElement(doc, "rect", id=key, x=str(x), y=str(y),
                      width=str(width), height=str(height), fill=color)

    for panel in instance["panels"]:
        key = panel["id"]
        x, y, w, h = boxes[key]
        rect(key, x, y, w, h, "white")
        for j, color in enumerate(["#356cb5", "#cd684b", "#1c836e"]):
            rect(f"{key}-{j}", x+w/10, y+h*(2*j+1)/8, w*panel["values"][j]*2/25, h/10, color)
    return doc


def verify(folder):
    grade = runpy.run_path(str(folder / "grade.py"))["grade"]
    public = read(folder / "public.json")
    cases = [dict(instance=public["instance"], reference=read(folder / "gold.json")),
             *read(folder / "replay-inputs.json")]
    assert len(cases) == 3
    for case in cases:
        v = case["instance"]
        gold = case["reference"]
        base = render(v, gold["reference"])
        n = len(v["panels"])

        def check(doc):
            return grade(dict(instance=v), gold, ET.tostring(doc))

        assert check(base)["score"] == 100
        for change in ("color", "missing", "missing-width", "duplicate", "wrong-width"):
            doc = copy.deepcopy(base)
            if change == "color":
                doc[1].set("fill", "#000")
            elif change == "missing":
                doc.remove(doc[1])
            elif change == "duplicate":
                doc.append(copy.deepcopy(doc[1]))
            elif change == "missing-width":
                del doc[1].attrib["width"]
            else:
                doc[1].set("width", "bad")
            result = check(doc)
            assert result["correctPanels"] == n-1 and result["layoutFeasible"], change
            assert math.isclose(result["score"], 100-20/n), change

        empty = copy.deepcopy(base)
        empty[:] = list(empty)[::4]
        assert check(empty)["score"] == 80
        for change in ("overlap", "missing-board", "duplicate-board"):
            doc = copy.deepcopy(base)
            if change == "overlap":
                for attr in ("x", "y"):
                    doc[0].set(attr, doc[4].get(attr))
            elif change == "missing-board":
                doc.remove(doc[0])
            else:
                doc.append(copy.deepcopy(doc[0]))
            result = check(doc)
            assert not result["layoutFeasible"] and result["score"] <= 45, change
        if v["kind"] == "hall-ledger":
            boxes = gold["reference"].copy()
            a = next(iter(v["anchors"]))
            b = next(k for k in boxes if k not in v["anchors"])
            boxes[a], boxes[b] = boxes[b], boxes[a]
            result = check(render(v, boxes))
            assert result["score"] == 20 and not result["layoutMeasured"]["anchorsCorrect"]
    print(folder.name, len(cases), "days passed")


if __name__ == "__main__":
    base = Path(sys.argv[1]) / "data/execution/original-dashboards"
    for name in ["interchange-ledger", "rolling-mosaic"]:
        verify(base / name)
