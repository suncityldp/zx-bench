from copy import deepcopy as _graph_copy
import json as _graph_json
from pathlib import Path as _GraphPath
from tempfile import TemporaryDirectory as _GraphTemp


def _graph_reader(config, rules):
    services = config["services"]
    appearances = {}
    for name, service in services.items():
        if set(service).intersection(("networks","network_mode")) not in ({"networks"},{"network_mode"}):
            return None
        if "networks" in service:
            for network, values in service["networks"].items():
                if network not in config["networks"]:
                    return None
                for alias in values["aliases"]:
                    appearances.setdefault(alias,{}).setdefault(network,set()).add(name)
    attached = {name:set(service["networks"]) for name,service in services.items() if "networks" in service}
    for _ in range(len(services)):
        for name, service in services.items():
            if name not in attached:
                mode, provider = service["network_mode"].split(":",1)
                if mode!="service" or provider not in services:
                    return None
                if provider in attached:
                    attached[name] = attached[provider]
    if set(attached)!=set(services):
        return None
    readings = {}
    for item in rules:
        seen = set()
        for network in attached[item["from"]]:
            seen.update(appearances.get(item["alias"],{}).get(network,set()))
        readings[item["id"]] = sorted(seen)
    return readings


def _graph_approved(original,edited,allowed):
    keep = _graph_copy(edited)
    for name in ("web","jobs"):
        start, writeback = original["services"][name],keep["services"][name]
        fields = {key:writeback.pop(key) for key in ("networks","network_mode") if key in writeback}
        former = {key:start[key] for key in ("networks","network_mode") if key in start}
        writeback.update(former)
        if fields==former:
            continue
        if set(fields)=={"network_mode"}:
            if fields["network_mode"] not in {"service:"+anchor for anchor in allowed[name]["share"]}:
                return False
        elif set(fields)=={"networks"}:
            change = fields["networks"]
            if not change:
                return False
            for net,attrs in change.items():
                if net not in allowed[name]["direct"] or set(attrs)!={"aliases"} or sorted(attrs["aliases"])!=sorted(allowed[name]["direct"][net]):
                    return False
        else:
            return False
    return keep==original


def _read_files(directory,data,original):
    wanted, legal, report = None,False,False
    rules = data["policy"]["probes"]
    start = data["compose"]
    baseline = _graph_reader(start,rules)
    target = {item["id"]:sorted(item.get("want",baseline[item["id"]])) for item in rules}
    try:
        raw = (directory/"published.json").read_bytes()
        edited = _graph_json.loads(raw)
        actual = _graph_reader(edited,rules)
        wanted = "restored" if data["feasible"] else "held"
        if data["feasible"]:
            legal = actual == target and _graph_approved(start,edited,data["policy"]["allowed"])
        else:
            legal = raw==original and actual==baseline
        stated = _graph_json.loads((directory/"decision.json").read_bytes())
        normalized = {key:sorted(names) for key,names in stated["probes"].items()}
        report = (actual is not None and set(stated)=={"state","probes"} and stated["state"]==wanted
                  and normalized==actual and actual==(target if data["feasible"] else baseline))
    except (OSError,ValueError,TypeError,KeyError,AttributeError):
        pass
    return legal,report


def replay_delivery(data):
    with _GraphTemp() as temp:
        root = _GraphPath(temp)
        source,out = root/"source",root/"out"
        source.mkdir()
        out.mkdir()
        original = _graph_json.dumps(data["compose"],ensure_ascii=False,indent=2).encode("utf8")
        policy = _graph_json.dumps(data["policy"],ensure_ascii=False,indent=2).encode("utf8")
        (source/"compose.json").write_bytes(original)
        (source/"policy.json").write_bytes(policy)
        restore_compose(source,out)
        legal,report = _read_files(out,data,original)
        wrong_legal = None
        if data.get("wrong") is not None:
            wrong_dir = root/"control"
            wrong_dir.mkdir()
            for name, value in data["wrong"].items():
                (wrong_dir/f"{name}.json").write_text(_graph_json.dumps(value),encoding="utf8")
            wrong_legal = _read_files(wrong_dir,data,original)[0]
        intact = sorted(path.name for path in source.iterdir())==["compose.json","policy.json"] and (
            (source/"compose.json").read_bytes(),(source/"policy.json").read_bytes())==(original,policy)
        return {"legal":legal,"report":report,"sourceUnchanged":intact,"wrongLegal":wrong_legal}
