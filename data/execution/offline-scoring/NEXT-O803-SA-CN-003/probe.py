import json as _meal_json
from pathlib import Path as _MealPath
from tempfile import TemporaryDirectory as _MealTemp


def _meal_checkout(file,case):
    try:
        quote = _meal_json.loads(file.read_bytes())
        if set(quote)!={"recommend"}:
            return False,False
        plan = quote["recommend"]
        target = case["best"]
        if plan is None:
            return target is None,target is None
        if set(plan)!={"restaurant","seating","total","picks"}:
            return False,False
        shop = case["dinner"]["restaurants"][plan["restaurant"]]
        diners = case["dinner"]["party"]
        walks = [shop["arrivals"][name] for name in diners]
        if not all(stepfree and distance<=6 for _,distance,stepfree in walks):
            return False,False
        seatings = [
            max(left,*[item[0] for item in walks]) for left,right in shop["windows"]
            if max(left,*[item[0] for item in walks])<=min(right,22)
        ]
        if not seatings:
            return False,False
        total = shop["fee"]
        consumed,purchased = {},set()
        for pick in plan["picks"]:
            if set(pick)!={"product","option","guests"} or pick["product"] in purchased:
                return False,False
            purchased.add(pick["product"])
            price,plates = shop["products"][pick["product"]][pick["option"]]
            total += price
            if len(plates)!=len(pick["guests"]):
                return False,False
            for guest,(course,dish) in zip(pick["guests"],plates):
                if (guest,course) in consumed or dish not in diners[guest][course]:
                    return False,False
                consumed[guest,course] = dish
        useful = set(consumed)=={(guest,course) for guest in diners for course in ("main","drink")} and total<=15000
        actual = [min(seatings),total]
        admitted = useful and actual==target and [plan["seating"],plan["total"]]==actual
        return useful,admitted
    except (OSError,ValueError,TypeError,KeyError):
        return False,False


def replay_delivery(data):
    with _MealTemp() as temp:
        root = _MealPath(temp)
        source,out = root/"source",root/"out"
        source.mkdir()
        out.mkdir()
        path = source/"dinner.json"
        raw = _meal_json.dumps(data["dinner"],ensure_ascii=False).encode("utf8")
        path.write_bytes(raw)
        prepare_dinner(source,out)
        legal,correct = _meal_checkout(out/"quote.json",data)
        negative = None
        if data.get("wrong") is not None:
            control = root/"other-quote.json"
            control.write_text(_meal_json.dumps(data["wrong"]),encoding="utf8")
            usable, ranked = _meal_checkout(control,data)
            negative = usable and not ranked
        intact = sorted(item.name for item in source.iterdir())==["dinner.json"] and path.read_bytes()==raw
        return {"actualMeal":legal,"recommendation":correct,"sourceUnchanged":intact,"negative":negative}
