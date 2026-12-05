
from pathlib import Path
from fractions import Fraction
import re,json,sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
from grade_redesign import parse_format
def compare(a,b):
 if isinstance(b,dict):return isinstance(a,dict) and a.keys()==b.keys() and all(compare(a[k],b[k]) for k in b)
 if isinstance(b,list):return isinstance(a,list) and len(a)==len(b) and all(compare(x,y) for x,y in zip(a,b))
 if isinstance(b,str) and re.fullmatch(r'-?\d+(?:/\d+)?',b):
  if type(a) not in (int,str):return False
  if isinstance(a,str) and not re.fullmatch(r'[+-]?\d+(?:/\d+)?',a.strip()):return False
  try:return Fraction(a)==Fraction(b)
  except (ValueError,ZeroDivisionError,OverflowError):return False
 return type(a)==type(b) and a==b

c,a,o=map(Path,sys.argv[1:])
rules=json.loads(c.read_text(encoding='utf-8'))
try:actual=parse_format(a.read_text(encoding='utf-8-sig').strip(),{'format':'json'})
except ValueError:actual=None
parsed=isinstance(actual,dict)
goals=rules['expected']
marks={g['id']:parsed and all(k in actual and compare(actual[k],goals[k]) for k in g['keys']) for g in rules['groups']}
report={'state':'normal_scored','parseSucceeded':parsed,'score':sum(g['weight'] for g in rules['groups'] if marks[g['id']]),
   'full':all(marks.values()),'facts':marks,'gradingCoverage':'whole_source','perAnswerSemanticCertificateRequired':False}
with o.open('x',encoding='utf-8') as f:json.dump(report,f,ensure_ascii=False,indent=2)
