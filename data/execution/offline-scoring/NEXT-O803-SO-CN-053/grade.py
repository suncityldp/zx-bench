from pathlib import Path

WEIGHTS={'direct':20,'mounted':40,'bridge':40}

import json

import re

def parse(raw):
    try:
        return json.loads(raw,parse_float=str)
    except ValueError:
        blocks = re.findall(r'^\x60\x60\x60(?:json)?[^\S\n]*\n([\s\S]*?)\n\x60\x60\x60[ \t]*$',raw,re.M|re.I)
        if len(blocks)==1:
            try:
                return json.loads(blocks[0],parse_float=str)
            except ValueError:
                return None
        return None

def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))

def save(path,payload):
    with path.open('x',encoding='utf8') as stream:
        json.dump(payload,stream,ensure_ascii=False,indent=2)
        stream.write('\n')

def grade(contract_path,answer_path,output):
    contract=read(contract_path)
    answer=parse(answer_path.read_text(encoding='utf-8-sig').strip())
    observed=isinstance(answer,dict)
    cases=[]
    if observed:
        for target,weight in WEIGHTS.items():
            expected=contract['answer'][target]
            actual=answer.get(target)
            passed=isinstance(actual,list) and all(isinstance(label,str) for label in actual) and set(actual)==set(expected)
            cases.append(dict(target=target,axis='business',weight=weight,passed=passed,actual=actual,expected=expected))
    score=sum(case['weight'] for case in cases if case['passed']) if observed else None
    save(output,dict(sourceId=contract['sourceId'],sourceVersion=contract['sourceVersion'],
                     state='normal_scored' if observed else 'unresolved_kit_registry',parseSucceeded=observed,
                     businessObserved=observed,businessFull=score==100 if observed else None,
                     businessScore=score,score=score,cases=cases))

import sys

if __name__ == '__main__':
    grade(*map(Path, sys.argv[1:]))
