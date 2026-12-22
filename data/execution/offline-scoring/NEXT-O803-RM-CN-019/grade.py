import ast
import json
import re
import sys
from pathlib import Path
import sympy as sp

contract_path,answer_path,output_path=map(Path,sys.argv[1:]);k=json.loads(contract_path.read_text('utf-8'));raw=answer_path.read_text('utf-8').strip();t=sp.Symbol('t')
out=dict(sourceId=k['sourceId'],sourceVersion=k['sourceVersion'],state='carrier_unknown',score=None,businessScore=None,businessFull=None,formatWeight=0,proofWeight=0)
def rational(value):
    if not isinstance(value,(str,int)) or isinstance(value,bool):raise ValueError('rational function string required')
    text=str(value).replace('^','**')
    def walk(node):
        if isinstance(node,ast.Constant) and type(node.value) in [int,float]:return sp.Rational(ast.get_source_segment(text,node))
        if isinstance(node,ast.Name) and node.id in ['t','z']:return t
        if isinstance(node,ast.UnaryOp) and isinstance(node.op,(ast.UAdd,ast.USub)):return walk(node.operand)*(1 if isinstance(node.op,ast.UAdd) else -1)
        if isinstance(node,ast.BinOp):
            a,b=walk(node.left),walk(node.right)
            if isinstance(node.op,ast.Add):return a+b
            if isinstance(node.op,ast.Sub):return a-b
            if isinstance(node.op,ast.Mult):return a*b
            if isinstance(node.op,ast.Div):return a/b
            if isinstance(node.op,ast.Pow) and b.is_Integer:return a**b
        raise ValueError('unsupported rational expression; only numbers, generator and rational arithmetic are accepted')
    result=walk(ast.parse(text,mode='eval').body)
    if not result.is_rational_function(t):raise ValueError('finite rational function required')
    return sp.cancel(result)
def pair(value):
    if isinstance(value,dict):
        if 'all' in value and 'primitive' in value:return [value['all'],value['primitive']]
        if 'G' in value and 'H' in value:return [value['G'],value['H']]
        if 'G' in value and 'P' in value:return [value['G'],value['P']]
    raise ValueError('complete all/primitive rational function object required')
try:
    decoder=json.JSONDecoder();candidates=[]
    try:candidates.append((len(raw),pair(decoder.decode(raw))))
    except json.JSONDecodeError:pass
    for match in re.finditer(r'(?m)^```(?:json)?[ \t]*\r?\n(.*?)\r?\n```[ \t]*$',raw,re.S|re.I):
        try:candidates.append((match.end(),pair(decoder.decode(match[1]))))
        except (json.JSONDecodeError,ValueError):pass
    position=0
    while position<len(raw):
        if raw[position]!='{':position+=1;continue
        try:value,end=decoder.raw_decode(raw,position)
        except json.JSONDecodeError:position+=1;continue
        try:candidates.append((end,pair(value)))
        except ValueError:pass
        position=end
    if not candidates:raise ValueError('no complete two-target object decoded')
    values=max(candidates,key=lambda x:x[0])[1];cases=[]
    for name,value in zip(['all','primitive'],values):
        expected=rational(k['reference'][name])
        try:
            actual=rational(value)
        except SyntaxError:
            # Independent targets: a malformed expression cannot invalidate its sibling.
            cases.append(dict(target=name,passed=False,error='invalid_expression_syntax',weight=k['weights'][name]))
            continue
        passed=sp.cancel(actual-expected)==0
        cases.append(dict(target=name,actual=str(actual),expected=str(expected),passed=passed,weight=k['weights'][name]))
    score=sum(c['weight'] for c in cases if c['passed'])
    out.update(state='normal_scored',score=score,businessScore=score,businessFull=score==100,parseSucceeded=True,cases=cases,formatOnlyNonFull=False,formatIssues=[],interpretation='Exact rational function equality for the two all-k counting targets, not text or finite coefficient matching. Safe AST constructs SymPy expressions; candidate code is never evaluated. Root must bind an actual structural lifting/valuation/branch conclusion in the complete answer before conditional DeepSeek; a coefficient discrepancy alone, pure arithmetic, transcription, optional proof or unsupported carrier is not automatic admission.')
except (json.JSONDecodeError,SyntaxError,ValueError,TypeError,KeyError,ZeroDivisionError,OverflowError) as e:out.update(parseSucceeded=False,errorCategory='rational_function_carrier_unknown',error=str(e))
output_path.parent.mkdir(parents=True,exist_ok=True)
with output_path.open('x',encoding='utf-8') as f:f.write(json.dumps(out,ensure_ascii=False,indent=2)+'\n')
print(json.dumps(dict(state=out['state'],score=out['score'],businessScore=out['businessScore'],businessFull=out['businessFull'])))
