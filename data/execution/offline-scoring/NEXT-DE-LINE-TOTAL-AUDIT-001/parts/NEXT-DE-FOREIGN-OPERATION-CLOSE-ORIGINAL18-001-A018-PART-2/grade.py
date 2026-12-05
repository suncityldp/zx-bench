from fractions import Fraction
from pathlib import Path
import json
import re
import sys

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def parse_amount(value):
    if type(value) is int:
        return Fraction(value)
    if type(value) is str and len(value)<80 and (
        re.fullmatch(r'[+-]?\d+(?:\.\d+|/[1-9]\d*)?',value)
        or re.fullmatch(r'[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?',value)):
        return Fraction(value.replace(',',''))
    raise ValueError('An exact number or correctly rounded currency amount is required.')

def equivalent(actual,expected,tolerance):
    if expected is None or type(expected) is bool:
        return type(actual) is type(expected) and actual==expected
    try:
        return abs(parse_amount(actual)-parse_amount(expected))<=tolerance
    except ValueError:
        return False

contract=read(sys.argv[1])
raw=Path(sys.argv[2]).read_text(encoding='utf-8-sig').strip()
if raw.startswith(('\x60\x60\x60json\n','\x60\x60\x60\n')) and raw.endswith('\x60\x60\x60'):
    raw=raw[raw.index('\n')+1:-3]
try:
    answer=json.loads(raw,parse_float=str)
except (json.JSONDecodeError,UnicodeError):
    answer=None
parsed=isinstance(answer,dict)
outcomes={}
for item in contract['groups']:
    row=answer.get(item['group']) if parsed else None
    outcomes[item['id']]=isinstance(row,dict) and set(item['answer'])<=set(row) and all(
        equivalent(row[k],v,0 if k=='closingRateEurPerUsd' else Fraction(1,200)) for k,v in item['answer'].items())
score=sum(x['weight'] for x in contract['groups'] if outcomes[x['id']])
result={'state':'normal_scored','score':score,'full':all(outcomes.values()),'parseSucceeded':parsed,
        'facts':outcomes,'perAnswerSemanticCertificateRequired':False}
Path(sys.argv[3]).write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')

