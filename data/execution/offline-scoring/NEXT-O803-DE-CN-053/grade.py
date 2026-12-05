from pathlib import Path

from fractions import Fraction

def exact(value):
    if isinstance(value,(bool,dict,list)) or value is None:
        return None
    try:
        return Fraction(str(value).strip())
    except (ValueError,ZeroDivisionError):
        return None

def equal_report(actual,expected):
    if isinstance(expected,dict):
        return isinstance(actual,dict) and expected.keys()<=actual.keys() and all(
            equal_report(actual[key],value) for key,value in expected.items())
    if isinstance(expected,list):
        return isinstance(actual,list) and len(actual)==len(expected) and all(
            equal_report(a,b) for a,b in zip(actual,expected))
    return exact(actual)==expected if type(expected) is int else actual==expected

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
        for mode,phases in contract['answer'].items():
            actual=answer.get(mode)
            for phase,expected in phases.items():
                capture=actual.get(phase) if isinstance(actual,dict) else None
                cases.append(dict(target=mode+'_'+phase,axis='business',weight=25,
                                  passed=equal_report(capture,expected),actual=capture,expected=expected))
    score=sum(case['weight'] for case in cases if case['passed']) if observed else None
    save(output,dict(sourceId=contract['sourceId'],sourceVersion=contract['sourceVersion'],
                     state='normal_scored' if observed else 'unresolved_amendment_history',parseSucceeded=observed,
                     businessObserved=observed,businessFull=score==100 if observed else None,
                     businessScore=score,score=score,cases=cases))

import sys

if __name__ == '__main__':
    grade(*map(Path, sys.argv[1:]))
