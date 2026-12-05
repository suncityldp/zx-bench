from pathlib import Path

def opens_group(node, name, count):
    return (isinstance(node, dict) and node.keys() == {'kind','name','children'}
            and node['kind'] == 'group' and node['name'] == name
            and isinstance(node['children'],list) and len(node['children']) == count)

def assess_nodes(node, readers, decisions, used):
    if not isinstance(node, dict):
        return False
    if node.get('kind') == 'leaf':
        return node.keys()=={'kind','name','value'} and node['name']=='结论' and node['value'] in decisions
    name = node.get('name')
    return (isinstance(name,str) and name in readers and name not in used
            and opens_group(node,name,3)
            and all(assess_nodes(child,readers,decisions,used|{name}) for child in node['children']))

import json

import re

def replay(node, case, contract):
    fees = 0
    connected = set()
    steps = []
    while node['kind'] == 'group':
        name = node['name']
        check = contract['readers'][name]
        source = check['provider']
        entrance = 0 if source in connected else contract['firstUse'][source]
        charged = check['cost'] + entrance
        observed = case['observations'][name]
        steps.append(dict(check=name, reply=observed, fee=charged))
        fees += charged
        connected.add(source)
        node = node['children'][observed]
    return dict(decision=node['value'], pathCost=fees, steps=steps)

def grade(contract, text):
    fence = re.fullmatch(r'\s*\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}\s*',text,flags=re.I)
    try:
        answer = json.loads(fence[1] if fence else text)
    except (ValueError,RecursionError):
        answer = None
    observed = isinstance(answer,dict)
    report = dict(sourceId=contract['sourceId'],sourceVersion=contract['sourceVersion'],
                  state='normal_scored' if observed else 'unknown_unparseable_answer',
                  parseSucceeded=observed,businessObserved=observed,businessFull=None,
                  businessScore=None,score=None,cases=[])
    if not observed:
        return report

    def check(key,weight,actual,expected,valid):
        report['cases'].append(dict(id=key,weight=weight,actual=actual,expected=expected,passed=valid))

    wrapped=opens_group(answer,'根',3)
    children=answer['children'] if wrapped else [None,None,None]
    first, nested, router = children
    route=router['children'][0] if opens_group(router,'router',1) else None
    usable=assess_nodes(route,contract['readers'],contract['decisions'],set())
    envelope=(first=={'kind':'leaf','name':'a/b~c','value':None}
              and opens_group(nested,'nested',1)
              and nested['children'][0]=={'kind':'leaf','name':'empty','value':''}
              and usable)
    check('usable_tree_envelope',12,envelope,True,envelope)
    weighted=0
    max_path=0
    correct=usable
    worst_case=None
    for case in contract['cases']:
        actual=replay(route,case,contract) if usable else None
        valid=actual is not None and actual['decision']==case['label']
        check('decision.'+case['id'],1,actual,case['label'],valid)
        correct=correct and valid
        if actual is not None:
            weighted+=actual['pathCost']*case['weight']
            if max_path<actual['pathCost']:
                max_path=actual['pathCost']
                worst_case=dict(case=case['id'],path=actual)
    budget=contract['budget']
    bounded=usable and max_path<=budget
    check('hard_path_budget',15,dict(maximum=max_path,worstCase=worst_case),budget,bounded)
    target=contract['minimumWeightedCost']
    check('minimum_weighted_legal_policy',25,weighted if usable else None,target,
          correct and bounded and weighted==target)
    full=all(case['passed'] for case in report['cases'])
    score=sum(case['weight'] for case in report['cases'] if case['passed'])
    report.update(businessFull=full,businessScore=score,score=score)
    return report

import sys

if __name__ == '__main__':
    c, a, o = map(Path, sys.argv[1:])
    report = grade(json.loads(c.read_text(encoding='utf-8')), a.read_text(encoding='utf-8-sig'))
    with o.open('x', encoding='utf-8') as out:
        json.dump(report, out, ensure_ascii=False, indent=2)
        out.write('\n')
