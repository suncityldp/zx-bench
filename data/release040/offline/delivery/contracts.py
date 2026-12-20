"""Independent checks on pinned task data. No model code is executed here."""
from itertools import combinations, product
import re
import tomllib

import json
from pathlib import Path
from functools import lru_cache

NONE = object()


def unique(pairs):
    if len(dict(pairs)) != len(pairs):
        raise ValueError("duplicate field")
    return dict(pairs)


def invalid(text):
    raise ValueError(text)


def decode(raw):
    try:
        return json.loads(raw, object_pairs_hook=unique, parse_constant=invalid)
    except (TypeError, ValueError):
        return NONE


def locate(raw):
    obj = decode(raw)
    if obj is not NONE:
        return obj, "对象"
    matches = list(re.finditer(r'```(?:json)?\s*\n(.*?)```',raw.strip(),re.S|re.I))
    if len(matches)==1:
        obj = decode(matches[0][1])
        if obj is not NONE:
            return obj, "围栏" if matches[0][0]==raw.strip() else "说明与围栏"
    return NONE, "未定位"


def equal(x,y):
    if type(x) is not type(y):
        return False
    if type(x) is list:
        return len(x)==len(y) and all(equal(a,b) for a,b in zip(x,y))
    if type(x) is dict:
        return x.keys()==y.keys() and all(equal(x[k],y[k]) for k in x)
    return x==y


def compare(x,y):
    if equal(x,y):
        return True
    if x==y and not isinstance(x,bool) and not isinstance(y,bool):
        return None
    if type(x) is type(y) is list:
        if sorted(json.dumps(a,sort_keys=True) for a in x)==sorted(json.dumps(a,sort_keys=True) for a in y):
            return None
    return False


@lru_cache(maxsize=1)
def registry():
    return json.loads(Path(__file__).with_name("registry.json").read_text(encoding="utf8"))


def combine(values):
    values = list(values)
    if False in values:
        return False
    return True if values and all(v is True for v in values) else None


def code_evidence(g, d, raw, prompt):
    obs = d.get("suite") or d.get("cases") or []
    byid = {c.get("testId", c.get("id")): c for c in obs}
    same = len(obs) == len(byid) == len(g["cases"]) and byid.keys() == {c["id"] for c in g["cases"]}
    checks = {}
    abnormal = []
    for case in g["cases"]:
        key = case["id"]
        c = byid.get(key, {})
        x = c["value"] if c.get("observed") is True and "value" in c else decode(c.get("actualOutput"))
        if c.get("timedOut") or c.get("outputLimitExceeded") or c.get("exitCode") is None:
            checks[key] = None
        elif c["exitCode"] != 0:
            checks[key] = False if c.get("stderr") and c["exitCode"] == 1 else None
            if checks[key] is False:
                abnormal.append(key)
        else:
            checks[key] = None if x is NONE else compare(x, case["expected"])
    core = combine(checks.values())
    if not same and core is True:
        core = None
    unadorned = raw.count('~~~') == 0 and ('```' not in raw or
        (raw.count('```') == 2 and raw.strip().startswith('```') and raw.strip().endswith('```')))
    carrier = True if unadorned and raw.strip() else None
    if carrier is None and re.search('只交付完整模块|只交源码|只提交源码|只交付完整类', prompt):
        carrier = False
    if carrier is None and "至多一句说明" in prompt and raw.count('```') == 2:
        before, _, after = raw.split('```')
        text = (before + after).strip()
        carrier = len(re.findall(r'[。！？]', text)) <= 1 if text.endswith('。') else None
    return {"business": core, "compliance": carrier, "finalAnswer": bool(raw.strip()),
            "observable": same and None not in checks.values()}, {
        "check": "源文件交付范围、退出状态、唯一用例 ID、实际返回值与冻结期望逐项核对",
        "cases": checks, "nonzeroExit": abnormal, "sameCaseInventory": same}


def test_stand(a, g):
    def read(bank, seq):
        def state(d, u):
            on = False
            for z in seq:
                on = z >= u or (on and z > d)
            return on
        return sum(x for d, row in enumerate(bank, 1) for u, x in enumerate(row, 6) if state(d,u))
    for k, gap in g["gaps"].items():
        b = a[k]["bank"]
        if isinstance(b, dict):
            b = [[b.get(str(r), {}).get(str(c), 0) for c in range(6,10)] for r in range(1,5)]
        if len(b) != 4 or any(len(row) != 4 or any(type(x) != int or not 0 <= x <= 3 for x in row) for row in b):
            return False
        if [read(b, s) for s in [[9],[9,3,6,5],[7,3,6,5],[9,3,7,5],[9,4,7,5],[6],[9,3],[7,4,6,5],[9,3,8,5]]] != [22,12,8,14,18,6,9,10,17]:
            return False
        if a[k]["gap"] != gap or read(b, [9,2,7,5]) - read(b, [8,4,6,5]) != gap:
            return False
    return a["replace"] == "approve" and a["guaranteedReduction"] is False


def quality_policy(a, g, prompt):
    probes = {k: ([int(n)-1 for n in re.findall(r'G(\d)', ids)], kind, int(fee))
              for k, ids, kind, fee in re.findall(r'\|(P\d)\|([^|]+)\|([^|]+)\|(\d+)\|',prompt)}
    assert len(probes) == 6
    costs = []
    for w in g["worlds"]:
        release = all(sum((x >> 1) - (x & 1) for x in group) > 0 for group in [w[:4], w[4:]])
        node, used, cost = a, set(), 0
        while isinstance(node, dict):
            if "probe" not in node:
                return False
            k = node["probe"]
            if k in used or k not in probes:
                return False
            used.add(k)
            indices, kind, fee = probes[k]
            cost += fee
            n = sum((w[i] >> 1) if kind == "旧流程误判数" else (w[i] & 1)
                    if kind == "新流程误判数" else int(w[i] in (1, 2)) for i in indices)
            node = node["after"].get(str(n))
        if node != ("release" if release else "hold"):
            return False
        costs.append(cost)
    return max(costs) == g["bestWorstFee"]


def wildlife(a, g):
    scores = []
    def visit(node, worlds, used, cost):
        if cost > 6:
            return False
        if "pairs" in node:
            pairs = {tuple(w[0]) for w in worlds}
            scores.append([len(pairs), cost])
            return sorted(pairs) == sorted(map(tuple,node["pairs"]))
        k = node.get("check")
        if k in used or k not in g["prices"]:
            return False
        index = list(g["prices"]).index(k)
        for value, branch in ((True, "same"), (False, "different")):
            ws = [w for w in worlds if w[1][index] == value]
            if ws and (branch not in node or not visit(node[branch], ws, used | {k}, cost+g["prices"][k])):
                return False
        return True
    return (a["population"] == "insufficient" and visit(a["policy"], g["worlds"], set(), 0)
            and list(map(max,zip(*scores))) == g["optimum"])


def receipts(a, g, prompt):
    words = re.findall(r'^[WSBN]\d \| (\w+) \| ([01]{12})',prompt,re.M)
    fees = [int(v) for v in re.findall(r'\d+',next(s for s in prompt.splitlines() if s.startswith("费用 |")))]
    assert len(words) == 8 and len(fees) == 12
    chosen = a["plan"]
    if len(chosen) != len(set(chosen)) or any(not re.fullmatch(r'R(0[1-9]|1[0-2])',s) for s in chosen):
        return False
    indices = [int(k[1:])-1 for k in chosen]
    return (sum(fees[i] for i in indices) == g["reference"]["bestCost"]
            and all(sum(s[i] != t[i] for i in indices) >= 3
                    for (x,s), (y,t) in combinations(words,2) if x != y)
            and all(a[k] == v for k,v in g["reference"]["readings"].items()))


def packet(a,g):
    rows = {k:(price, src) for k,price,src in g["rows"]}
    ids = set(a["packet"])
    if len(ids) != len(a["packet"]) or not ids <= rows.keys():
        return False
    price = sum(rows[k][0] for k in ids)
    coverage = {}
    for idx,w in enumerate(g["worlds"]):
        def trace(k):
            visited = set()
            while k not in g["origins"]:
                if k in visited:
                    raise ValueError("cycle")
                visited.add(k)
                k = "G" if k=="C0" else rows[k][1][idx]
            return k
        origins = {trace(k) for k in ids}
        coverage[w] = {event for event in g["weights"] if sum(event in g["origins"][o] for o in origins) >= 2}
    supported = set.intersection(*coverage.values())
    score = [sum(g["weights"][e] for e in supported), sum(map(len,coverage.values())), -price]
    return (price <= g["budget"] and score == g["optimum"] and a["visit"] == "unsupported"
            and a["coverage"].keys() == coverage.keys() and sorted(a["release"]) == sorted(supported)
            and all(sorted(a["coverage"][k]) == sorted(v) for k,v in coverage.items())
            and a["blocked"].keys() == g["weights"].keys() - supported
            and all(e not in coverage[w] for e,w in a["blocked"].items()))


def workflows(a,g):
    options = {o["id"]:(w["name"], w["cell"], o) for w in g["workflows"] for o in w["options"]}
    selected = [options[k] for k in a["enable"]]
    names = {w[0] for w in selected}
    if not set(g["required"]) <= names or len(names) != len(selected) or len(names) != g["maxEnabled"]:
        return False
    for n in range(3):
        for failed in combinations(selected,n):
            if n == 2 and failed[0][1] != failed[1][1]:
                continue
            allocated = [token for w in selected if w not in failed for token in w[2]["primary"]]
            for choice in product(*(w[2]["recoveries"] for w in failed)):
                tokens = allocated + [k for pool in choice for k in pool]
                if len(set(tokens)) == len(tokens):
                    break
            else:
                return False
    return True


def council(a,g):
    if a["12日G席机构"] != "北湾事务署" or a["23日G席机构"] != "北湾议事会":
        return False
    query = {f"Q{i}":v for i,v in enumerate(zip(["G","B","C","D","E","F","GB","GD","BF"],[8,2,9,8,3,6,9,9,10]),1)}
    for k,worlds in g["worlds"].items():
        results, costs = set(), []
        for w in worlds:
            y,n = w.count("Y"),w.count("N")
            effect = "生效" if y+n>=4 and y>n else "未生效"
            results.add((y,n,effect))
            if k in g["optima"]:
                node, fee = a[k+"方案"],0
                while isinstance(node,dict):
                    seats,f = query[node["read"]]
                    fee += f
                    node = node["branches"]["".join(w["GBCDEF".index(s)] for s in seats)]
                if node != effect:
                    return False
                costs.append(fee)
        if {tuple(x) for x in a[k]} != results or (costs and max(costs) != g["optima"][k]):
            return False
    return True


def extract(q,raw,observations):
    """Use only the caller's answer, trusted observations and private contracts."""
    if not isinstance(raw,str) or not isinstance(observations,dict):
        raise TypeError("raw must be text and observations a dictionary")
    i = q.get("id",q.get("scenarioId"))
    entry = registry().get(i)
    if entry is None:
        return {}, {"check":"无单题附加合同"}
    d, g, method = observations, entry["contract"], entry["method"]
    proof = {"check":method}
    prompt = entry.get("prompt","")
    plain = bool(raw.strip())
    if not plain and d.get("transportFailure") is True:
        return {"observable":False},proof
    if method == "program":
        return code_evidence(g,d,raw,prompt)
    if method=="label":
        return {"compliance":raw.startswith("ANSWER:"),"finalAnswer":plain},proof
    if method == "native":
        native,trace = d.get("nativeSource",{}), d.get("executionWorldTrace",{})
        protected = decode(raw)
        passed = protected.get("protectedOk") if isinstance(protected,dict) else None
        tests = (native.get("sourceGrade") or {}).get("testResults") or []
        proof["observedTests"] = len(tests)
        actual = None
        if passed is True and len(tests)==(native.get("sourceGrade") or {}).get("totalTests") and tests:
            actual = combine([None if v.get("timedOut") else v.get("passed") for v in tests])
        elif passed is True and native.get("businessFull") is True:
            actual = True
        final = False if d.get("finishReason")=="tool_calls" or trace.get("terminationReason")=="turn_limit" else d.get("summaryDelivered")
        proof.update(finish=d.get("finishReason"), termination=trace.get("terminationReason"), protected=passed)
        return {"business":actual,"compliance":passed,"finalAnswer":final,
                "observable":actual is not None},proof
    if method == "exact":
        return {"business":raw.strip()==g["reference"],"compliance":raw==g["reference"],
                "finalAnswer":plain,"observable":True},proof
    if method == "handoff":
        trace = d.get("executionWorldTrace",{})
        completion = trace.get("physicalDeliveryAvailable")
        proof["termination"] = trace.get("terminationReason")
        return {"finalAnswer":completion, "observable":trace.get("businessScoreObserved")},proof
    if method in ("project","factual","gap"):
        proof["requires"] = entry["requires"]
        if method == "project":
            proof["fileHeaders"] = len(re.findall(r"(?mi)^### file: ",raw))
        if method == "gap":
            required = entry["observations"]
            proof["needed"] = required
            proof["missing"] = [key for key in required if d.get(key) is not True]
            proof["failed"] = [key for key in required if d.get(key) is False]
            if i.endswith("MX3-01-P3") and isinstance(decode(raw),dict) and set(decode(raw))=={"error"}:
                return {"business":False,"compliance":False,"observable":True,"finalAnswer":True},proof
            if i.endswith("UB-021") and isinstance(decode(raw),dict) and "returned" in decode(raw) and decode(raw).get("errors"):
                return {"business":False,"observable":True,"finalAnswer":True},proof
            # Environment prerequisites only gate observability. Failed obligations remain failed.
            ready = not proof["missing"]
            return {"observable":ready,
                    "business":False if d.get("businessChecks") is False else (True if ready else None),
                    "compliance":False if d.get("carrierChecks") is False else (True if ready else None),
                    "finalAnswer":False if d.get("terminalAnswer") is False else (plain if ready else None)},proof
        return {"finalAnswer":plain,"observable":True if method=="factual" else None},proof
    a,carrier = locate(raw)
    proof["carrier"] = carrier
    core = compliant = None
    observable = True
    try:
        if method in ("claims","yaml","schema"):
            observable = type(d.get("stdout")) is list
            core = program_groups(g,d,proof,method)
            compliant = True if core is True and plain else None
        elif method == "parts":
            if isinstance(a,dict):
                compliant = set(a)==set(g["independentParts"])
                proof["memberJson"] = {k:locate(a.get(k,""))[1] for k in g["independentParts"]}
        elif method == "html":
            from html.parser import HTMLParser
            class Body(HTMLParser):
                def handle_data(self, data):
                    text.append(data)
            text = []
            Body().feed(raw)
            doc = "".join(text)
            proof["profile"] = [x in doc for x in g["profile"]]
            proof["projects"] = {k:g["projects"][k]["title"] in doc for k in g["selected"]}
        elif method == "diagram":
            match = re.search(r"state\s+Installing\s*\{([^}]+)\}",raw)
            if match:
                proof["nestedTransitions"] = re.findall(r"(?m)^\s*(\w+)\s*-->\s*(\w+)",match[1])
                proof["crossBoundary"] = [v for v in proof["nestedTransitions"]
                    if not set(v) <= {"Writing","TrialBoot","Committing"}]
        elif method == "markdown":
            blocks = re.findall(r'(?ms)^```(\w+)\s*\n(.*?)^```',raw)
            compliant = sorted(k for k,v in blocks)==["bash","sql","yaml"]
            if compliant:
                import yaml
                actual = yaml.safe_load(dict(blocks)["yaml"])
                proof["runbook"] = {k:sorted(v)==sorted(actual.get(k,[])) for k,v in g["runbook"].items()}
                if not all(proof["runbook"].values()):
                    core = False
        elif method == "rdf":
            proof["quadRows"] = sum(bool(re.search(r'\.\s*$',line)) for line in raw.splitlines())
        elif a is not NONE:
            compliant = True if carrier=="对象" or (carrier=="围栏" and "围栏" in prompt) else None
            if "只交付 JSON" in prompt or "仅交付 JSON" in prompt:
                compliant = carrier=="对象"
            if isinstance(a,dict) and set(a)=={"report"} and "report" in prompt:
                a = a["report"]
            if method=="anchor":
                proof["anchor"] = equal(a["anchor"],g["anchor"])
                proof["products"] = sorted(a["reaction"]["products"])==sorted(g["products"])
                if not proof["products"]:
                    core = False
            elif method in ("operation","pointer"):
                op = a["operation"]
                expected = g["operation"]["expected"]
                proof["operationExact"] = equal(op,expected)
                if method=="operation" and op["eligibleModels"]!=expected["eligibleModels"]:
                    core = False
                if method=="pointer" and op["twoSessions"]["cost"]!=expected["twoSessions"]["cost"]:
                    core = False
            elif method=="reference":
                expected = next(g[k] for k in ("expected","wanted","reference") if k in g)
                if equal(a,expected):
                    core = True
                elif isinstance(a,dict):
                    proof["differingFields"] = [k for k,x in expected.items() if not equal(a.get(k,NONE),x)]
                    if "tree" in expected or "one_by_one" in expected:
                        core = False
                    elif any(key not in a or not multiset_equal(a[key],x) for key,x in expected.items()):
                        core = False
            elif method=="stand":
                core = test_stand(a,g)
            elif method=="quality":
                core = quality_policy(a,g,prompt)
            elif method=="wildlife":
                core = wildlife(a,g)
            elif method=="receipts":
                core = receipts(a,g,prompt)
            elif method=="certificates":
                proof["windows"] = {k:all(equal(a[k][v],x[v]) for v in ("minimum","coverage")) for k,x in g["reference"].items()}
                if not all(proof["windows"].values()):
                    core = False
                elif equal(a,g["reference"]):
                    core = True
            elif method=="decisions":
                table = {str(row["id"]):dict(row,id=str(row["id"])) for row in a["decisions"]}
                core = len(table)==len(a["decisions"])==len(g["expectedRows"]) and equal(table,{v["id"]:v for v in g["expectedRows"]})
            elif method=="vote":
                core = vote(a,g)
            elif method=="exhibits":
                proof["versions"] = {k:a["exhibits"][k]["version"]==x["version"] for k,x in g["exhibits"].items()}
                if not all(proof["versions"].values()) or set(a["history"])!=set(g["history"]):
                    core=False
            elif method=="council":
                core=council(a,g)
            elif method=="jsonschema":
                tests=[(v["instance"],v["expected"]) for group in g["groups"] for v in group["observations"]]
                passed=schema_tests(a,tests,proof)
                proof["metadata"] = all(k in a for k in g["metadataRequired"])
                if passed is False:
                    core=False
                elif passed and proof["metadata"] and "#/$defs/User" in raw:
                    core=True
            elif method=="route":
                core=route(a,g,proof)
            elif method=="sql":
                compliant = raw.strip().startswith('```json') and raw.count('```')==4 and '```sql' in raw
                actual=sorted([[v[k] for k in ["request_id","status","min_years","max_years"]] for v in a])
                proof["publicRows"] = equal(actual,sorted(g["cases"]["public"]["result"]))
                if not proof["publicRows"]:
                    core=False
            elif method=="packet":
                core=packet(a,g)
            elif method=="workflow":
                core=workflows(a,g)
            elif method=="toml":
                core=rollout(a,g)
            elif method=="soap":
                proof["headers"] = {v["id"]:multiset_equal(a["headers"].get(v["id"]),v["claim"])
                                    for v in g["facts"] if "headerUid" in v}
                if False in proof["headers"].values():
                    core = False
            elif method=="damaged":
                core=damaged(a,g)
        else:
            proof["requires"]="未从原文唯一提取合同载体，需核对允许的等价交付"
    except (KeyError,IndexError,TypeError,ValueError,AttributeError,ImportError,RecursionError) as error:
        proof["unresolved"] = type(error).__name__ + " " + str(error)[:100]
        core = None
    return {"business":core,"compliance":compliant,"finalAnswer":plain,"observable":observable},proof


def multiset_equal(a,b):
    def canon(x):
        if isinstance(x,list):
            return sorted(map(canon,x))
        if isinstance(x,dict):
            return sorted((k,canon(v)) for k,v in x.items())
        return json.dumps(x,ensure_ascii=False)
    return canon(a)==canon(b)


def vote(a,g):
    from collections import Counter
    history = a["history"]
    if isinstance(history,dict):
        history = [history[k] for k in ("member","own_constituency","strategic_partner")]
    if not equal(history,[False,False,True]):
        return False
    ballots = Counter()
    receipt = g["publicReceipt"]
    winners = set()
    for k in ["ballots1", "ballots2"]:
        data = a[k]
        if data is None:
            return False
        if k == "ballots2" and isinstance(data,dict) and "adjustments" in data:
            data = data["adjustments"]
        else:
            ballots.clear()
        for row, count in (data.items() if isinstance(data,dict) else data):
            key = "".join(re.findall(r'[A-F]',row)) if isinstance(row,str) else "".join(row)
            if sorted(key) != list("ABCDEF") or type(count) != int:
                return False
            ballots[key] += count
        if (any(v<0 for v in ballots.values()) or sum(ballots.values()) != 56 or
                sum(v for s,v in ballots.items() if s.startswith("FE")) != 2):
            return False
        if any([sum(v for s,v in ballots.items() if s[i]==letter) for i in range(6)] != values
               for letter, values in receipt["positions"].items()):
            return False
        if any(sum(v for s,v in ballots.items() if s.index(x)<s.index(y)) != count
               for (x,y),count in receipt["pairwise"].items()):
            return False
        live = set("ABCDEF")
        while live:
            tally = Counter({x:0 for x in live})
            for s,v in ballots.items():
                tally[next(x for x in s if x in live)] += v
            if max(tally.values()) > 28:
                winners.add(max(tally,key=tally.get))
                break
            live.remove(min(live,key=lambda x:(tally[x],x)))
    return len(winners) == 2


def route(a,g,details):
    entry = a["children"][2]["children"][0]
    costs, errors = [], []
    for case in g["cases"]:
        used, providers, node, cost = set(), set(), entry, 0
        while node["kind"] == "group":
            reader = node["name"]
            if reader in used or reader not in g["readers"] or len(node["children"]) != 3:
                return False
            used.add(reader)
            source = g["readers"][reader]["provider"]
            cost += g["readers"][reader]["cost"] + (0 if source in providers else g["firstUse"][source])
            providers.add(source)
            node = node["children"][case["observations"][reader]]
        if node["value"] != case["label"] or cost > g["budget"]:
            errors.append(case["id"])
        costs.append(cost*case["weight"])
    details.update(badPaths=errors, weightedCost=sum(costs), optimum=g["minimumWeightedCost"])
    return not errors and sum(costs) == g["minimumWeightedCost"]


def yaml_delivery(text,target):
    """Compare graph identity in both directions. No recursive object expansion."""
    import yaml
    try:
        doc = yaml.safe_load(text)
    except yaml.YAMLError:
        return False
    mapping, reverse = {}, {}
    def check(x,n):
        if not isinstance(x,dict):
            return False
        if id(x) in mapping or n in reverse:
            return mapping.get(id(x)) == n and reverse.get(n) == id(x)
        mapping[id(x)], reverse[n] = n, id(x)
        expected = target["nodes"][n]
        if expected.keys() != x.keys():
            return False
        return all(check(x[k],v[1]) if v[0] == "node" else
                   type(x[k]).__name__ == v[1] and equal(x[k],v[2]) for k,v in expected.items())
    return (isinstance(doc,dict) and doc.keys() == target["views"].keys()
            and all(check(doc[k],v) for k,v in target["views"].items()))


def schema_tests(schema,tests,details):
    from jsonschema import Draft202012Validator, FormatChecker
    from jsonschema.exceptions import SchemaError
    def local(x):
        if isinstance(x,dict):
            return all((k not in ("$ref","$dynamicRef","$recursiveRef") or
                        isinstance(v,str) and v.startswith("#")) and local(v) for k,v in x.items())
        return not isinstance(x,list) or all(map(local,x))
    if not local(schema):
        details.update(remoteRef=True)
        return None
    try:
        Draft202012Validator.check_schema(schema)
    except SchemaError:
        return False
    checker = FormatChecker()
    if "date-time" not in checker.checkers:
        from datetime import datetime
        @checker.checks("date-time",raises=ValueError)
        def check_time(value):
            if not isinstance(value,str):
                return True
            return bool(re.fullmatch(r"\d{4}-\d\d-\d\d[Tt]\d\d:\d\d:\d\d(?:\.\d+)?(?:[Zz]|[+-]\d\d:\d\d)",value)
                        and datetime.fromisoformat(value.upper()).tzinfo is not None)
    validator = Draft202012Validator(schema, format_checker=checker)
    failures = [n for n,(x,v) in enumerate(tests) if validator.is_valid(x) != v]
    details.update(samples=len(tests), mismatches=failures)
    return len(failures) == 0


def program_groups(g,d,details,kind):
    cases = [c for group in g["groups"] for c in group.get("cases", [group])]
    rows = d["stdout"]
    if type(rows) != list or len(cases) != len(rows):
        return None
    checks = {}
    for case,row in zip(cases,rows):
        x = row.get("result")
        key = case["id"]
        if x is None:
            checks[key] = None
        elif kind == "yaml":
            checks[key] = yaml_delivery(x,case["expected"])
        elif kind == "claims":
            y = case["expected"]
            if not equal(x["claims"],y["claims"]) or sorted(x["compatible"]) != sorted(y["compatible"]):
                checks[key] = False
            else:
                ex = x.get("example")
                if not y["compatible"]:
                    checks[key] = ex is None
                elif not isinstance(ex,dict) or ex.get("mode") not in y["compatible"]:
                    checks[key] = False
                else:
                    w = ex["outcomes"]
                    match = {"old": ["10","11"], "new":["01","11"], "harm":["10"], "gain":["01"]}
                    inp = case["input"]
                    checks[key] = (inp["units"].keys() == w.keys()
                                   and all(w[k] in v for k,v in inp["units"].items())
                                   and all(sum(w[k] in match[r["metric"]] for k in r["units"]) == r["count"]
                                           for r in inp["modes"][ex["mode"]]))
        else:
            info = {}
            schema = x.get("schema",x)
            if schema.get("$schema") != "https://json-schema.org/draft/2020-12/schema":
                checks[key] = False
            else:
                checks[key] = schema_tests(schema,case["checks"],info)
            if "minimum" in case:
                w = x.get("manualWitness")
                if (len(w) if isinstance(w,list) else None) != case["minimum"]:
                    checks[key] = False
                elif checks[key] is True:
                    checks[key] = None  # witness path itself still needs a state replay
            details[key] = info
    details["cases"] = checks
    return combine(checks.values())


def rollout(a,g):
    for project,case in g["cases"].items():
        seq = a["rollouts"][project]["receipts"]
        values = list(case["seed"])
        if [k for k,_,_ in case["changes"] if k in seq] != seq:
            return False
        cost = 0
        for k,fee,text in case["changes"]:
            if k not in seq:
                continue
            cost += fee
            values = [s+"\n"+text for s in values]
            try:
                left,right = map(tomllib.loads,values)
            except tomllib.TOMLDecodeError:
                return False
            if not equal(left,right):
                return False
        score = 0
        for path,value,weight in case["value"]:
            x = tomllib.loads(values[0])
            try:
                for key in path:
                    x = x[key]
            except (TypeError, KeyError, IndexError):
                continue
            if equal(x,value):
                score += weight
        if cost > case["budget"] or [score,-cost] != case["best"]:
            return False
    return True


def damaged(a, g):
    if any(not equal(a[k], g[k]) for k in ["verdict", "bounds", "endpoints"]):
        return False
    for k, endpoint in zip(("lower","upper"),g["range"]):
        table = a[k]
        if not (len(table) == 4 and all(len(row)==4 and all(type(x) is int and x>=0 for x in row) for row in table)
                and list(map(sum,table)) == [4,5,3,4] and list(map(sum,zip(*table))) == [3,4,5,4]):
            return False
        def count(cond):
            return sum(x for i,row in enumerate(table) for j,x in enumerate(row) if cond(j-i))
        if (count(lambda x:x==0 or abs(x)==3) != 5 or
            sorted([count(lambda x:abs(x)==2),count(lambda x:x==1)]) != [2,4] or
            count(lambda x:x>0)-count(lambda x:x<0) != endpoint):
            return False
    return True
