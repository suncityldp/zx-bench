from fractions import Fraction
from pathlib import Path
import ast
import hashlib
import json
import re
import sys
import unicodedata

contract_file, answer_file, output_file = map(Path, sys.argv[1:])
contract = json.loads(contract_file.read_text(encoding='utf-8-sig'))
facts_file = Path(contract['facts']['path'])
raw = facts_file.read_bytes()
if hashlib.sha256(raw).hexdigest() != contract['facts']['sha256']:
    raise ValueError('Frozen scoring catalog changed')
facts = json.loads(raw.decode('utf-8-sig'))['facts']
answer = unicodedata.normalize('NFKC', answer_file.read_text(encoding='utf-8-sig')).strip()
answer = answer.replace('−', '-').replace('\\;', '').replace('\\,', '').replace('\\!', '')
integer = r'-?\d+'

def selected_line(text):
    final = re.findall(r'(?im)^\s*(?:final answer|answer|答案|结论)\s*[:：]\s*([^\n]+)', text)
    return final[-1] if final else text

def tuples(text, n):
    values = []
    for inner in re.findall(r'\(([0-9\s,;+-]+)\)|\[([0-9\s,;+-]+)\]', text):
        parts = re.findall(integer, next(x for x in inner if x))
        if len(parts) == n:
            value = tuple(map(int, parts))
            values.append(value)
    return values

def statement_numbers(text):
    # Judge an explicit complete set. Numbers from calculations or code
    # snippets outside the selected statement list never count as line IDs.
    line = selected_line(text)
    blocks = re.findall(r'\[([0-9\s,]+)\]|\{([0-9\s,]+)\}', line)
    if len(blocks) == 1:
        return sorted(set(map(int, re.findall(r'\d+', next(x for x in blocks[0] if x)))))
    names = re.findall(r'(?im)^\s*(?:[-*]\s*)?(?:line|行)\s+(\d+)\b', line)
    if names:
        return sorted(set(map(int, names)))
    raw_line = re.fullmatch(r'[\s`$]*(\d+(?:\s*,\s*\d+)*)[\s`$.]*', line)
    if raw_line:
        return sorted(set(map(int, re.findall(r'\d+', raw_line[1]))))
    if re.fullmatch(r'[\s`$]*\[\s*\][\s`$.]*', line):
        return []
    frozen = contract['publicInput']
    raw = Path(frozen['path']).read_bytes()
    if hashlib.sha256(raw).hexdigest() != frozen['sha256']:
        raise ValueError('Frozen statement labels changed')
    statements = {body.strip().rstrip(','):int(label) for label, body in
                  re.findall(r'(?m)^(\d+)\s*\|\s*([^\r\n]+)', raw.decode('utf-8-sig')) if body.strip()}
    identified = set()
    for row in line.splitlines():
        snippet = re.match(r'^\s*(?:[-*]\s+)?\x60([^\x60]+)\x60',row)
        normalized = (snippet[1] if snippet else row.strip()).strip().rstrip(',')
        if normalized in statements:
            identified.add(statements[normalized])
    return sorted(identified) if identified else None

def parse_relation(text):
    selected = selected_line(text).strip(' `$*().')
    prefix = re.split(r'[.\n—–;（(]|,\s+i\.e\.', selected, maxsplit=1)[0]
    word = prefix.lower().strip(' `$*')
    if re.fullmatch(r'(?:the )?(?:final (?:projected )?(?:operator|relation) is )?(?:the )?cover(?:ing)?(?: relation| operator)?', word):
        return 'cover'
    if word in ('⌣', r'\smile', r'\mathbin{\smile}') or selected in ('⌣', r'\smile', r'\mathbin{\smile}'):
        return 'cover'
    if re.search(r'\b(?:subalternation|forward entailment|reverse entailment|alternation|negation|equivalence|independence)\b', selected, re.I):
        return 'other'
    return None

# Exponents over N, log N, log log N, log log log N.
ZERO = (Fraction(0),) * 4
def basis(index):
    return tuple(Fraction(i == index) for i in range(4))
def scale(p, exp):
    return tuple(x * exp for x in p)
def add(a, b, sign=1):
    return tuple(x+sign*y for x,y in zip(a,b))
def exponent(node):
    if isinstance(node, ast.Constant) and type(node.value) in (int, float):
        return Fraction(str(node.value))
    if isinstance(node, ast.UnaryOp) and isinstance(node.op,(ast.USub,ast.UAdd)):
        n=exponent(node.operand)
        return -n if isinstance(node.op,ast.USub) else n
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Div):
        return exponent(node.left)/exponent(node.right)
    raise ValueError('Unsupported exponent')

def monomial(expression, regime):
    text = expression.replace('\u00d7','*').replace('·','*').replace('√','sqrt')
    text = re.sub(r'\\(?:left|right|quad|qquad)', '', text)
    text = text.replace(r'\cdot','*').replace(r'\times','*')
    text = re.sub(r'\\(?:log|ln)(?:_\{?\d+\}?)?', 'log', text)
    text = re.sub(r'\b(?:log|ln)(?:_\{?\d+\}?)?', 'log', text)
    text = text.replace(r'\sqrt','sqrt').replace(r'\frac{1}{2}','(1/2)')
    text = text.replace('{','(').replace('}',')').replace('^','**')
    for _ in range(4):
        text = re.sub(r'\blog\s+(N\b|L\b)', r'log(\1)', text)
        text = re.sub(r'\blog\s+log\(([^()]*)\)', r'log(log(\1))', text)
    text = re.sub(r'(?<=[NL)])\s*(?=(?:log|sqrt)\(|[NL]\b)', '*',text)
    text = re.sub(r'(?<=[NL)])\s*(?=\()', '*',text)
    node=ast.parse(text.strip(), mode='eval').body
    def term(n):
        if isinstance(n,ast.Name) and n.id=='N':return basis(0)
        if isinstance(n,ast.Name) and n.id=='L' and regime==0:return scale(basis(1),2)
        if isinstance(n,ast.Constant) and type(n.value) in (int,float) and n.value>0:return ZERO
        if isinstance(n,ast.Call) and isinstance(n.func,ast.Name) and len(n.args)==1 and not n.keywords:
            a=n.args[0]
            if n.func.id=='sqrt': return scale(term(a),Fraction(1,2))
            if n.func.id=='log':
                if isinstance(a,ast.Name) and a.id=='L':
                    return basis(2) if regime==0 else scale(basis(1),Fraction(1,2))
                p=term(a)
                for i,v in enumerate(p):
                    if v>0 and i+1<4:return basis(i+1)
                raise ValueError('Unsupported logarithm argument')
        if isinstance(n,ast.BinOp):
            if isinstance(n.op,ast.Mult):return add(term(n.left),term(n.right))
            if isinstance(n.op,ast.Div):return add(term(n.left),term(n.right),-1)
            if isinstance(n.op,ast.Pow):return scale(term(n.left),exponent(n.right))
        raise ValueError('Unsupported expression')
    return term(node)

def thetas(text):
    cleaned=text.replace(r'\left','').replace(r'\right','').replace(r'\!','')
    spans=[]
    for m in re.finditer(r'(?:\\Theta|Θ|Theta)\s*\(',cleaned):
        level=1
        for i in range(m.end(),len(cleaned)):
            if cleaned[i]=='(':level+=1
            if cleaned[i]==')':
                level-=1
                if level==0:
                    spans.append(cleaned[m.end():i])
                    break
    return spans

def regimes(text):
    text=selected_line(text)
    # Explicit original regime headers disambiguate formulas in a derivation.
    headers=list(re.finditer(r'(?m)N\s*=\s*2\^\{',text))
    if len(headers)==2:
        pieces=[text[headers[0].start():headers[1].start()],text[headers[1].start():]]
    else:
        triple=tuples(text,3)
        if len(triple)==2:
            return [[Fraction(a,2),Fraction(b,2),Fraction(c,2),Fraction(0)] for a,b,c in triple]
        spans=thetas(text)
        pieces=[f'Theta({s})' for s in spans] if len(spans)==2 else []
    result=[]
    for i,p in enumerate(pieces):
        choices=[]
        for s in thetas(p):
            try: choices.append(monomial(s,i))
            except (ValueError, SyntaxError, RecursionError, ZeroDivisionError): continue
        triple=tuples(p,3)
        if len(triple)==1:
            a,b,c=triple[0]; choices.append((Fraction(a,2),Fraction(b,2),Fraction(c,2),Fraction(0)))
        result.append(choices[0] if choices and all(c==choices[0] for c in choices) else None)
    return result if len(result)==2 else [None,None]

def soap_records(text):
    decoder = json.JSONDecoder()
    objects = []
    for m in re.finditer(r'\{\s*"(?=headers"|outcome")', text):
        try:
            item, _ = decoder.raw_decode(text[m.start():])
        except json.JSONDecodeError:
            continue
        if isinstance(item.get('headers'), dict) and isinstance(item.get('outcome'), dict):
            objects.append(item)
    if objects:
        return objects[0] if all(item == objects[0] for item in objects) else None
    names = ('receivedBy','processedBy','forwardedBy','mustUnderstandFaultAt')
    headers = {}
    columns = None
    for line in text.splitlines():
        if not line.lstrip().startswith('|'):
            continue
        cells = [x.strip().strip('\x60*') for x in line.strip().strip('|').split('|')]
        if all(name in cells for name in names):
            columns = [cells.index(name) for name in names]
        elif columns and len(cells) > max(columns) and re.fullmatch(r'[A-Z][0-9]+', cells[0]):
            if cells[0] in headers:
                return None
            headers[cells[0]] = {name: re.findall(r'\b[A-Z][0-9]+\b', cells[i])
                                 for name, i in zip(names, columns)}
    outcome = {}
    for name, pattern in [('terminalNode', r'[A-Z][0-9]+'),('disposition', r'delivered|fault'),('bodyProcessed', r'true|false')]:
        values = re.findall(r'\b'+name+r'[\s\x60*|]*[:=|][\s\x60*|]*('+pattern+r')\b',text,re.I)
        if len(set(values)) == 1:
            outcome[name] = values[0].lower() == 'true' if name == 'bodyProcessed' else values[0]
    return {'headers':headers, 'outcome':outcome} if headers or outcome else None

def soap_grade(text):
    actual = soap_records(text)
    correct = []
    tp = fp = 0
    headers = actual['headers'] if actual else {}
    for f in facts:
        uid, expected = f['id'], f['claim']
        actual_row = headers.get(uid) if 'headerUid' in f else actual['outcome'] if actual else None
        if 'headerUid' in f:
            yes = isinstance(actual_row, dict) and all(
                isinstance(actual_row.get(key), list) and
                all(isinstance(node, str) for node in actual_row[key]) and
                set(actual_row[key]) == set(value) for key, value in expected.items())
        else:
            yes = isinstance(actual_row, dict) and all(
                type(actual_row.get(key)) is type(value) and actual_row[key] == value
                for key, value in expected.items())
        correct.append(yes)
        tp += yes
        fp += not yes and bool(actual_row)
    fp += len(set(headers) - {f['headerUid'] for f in facts if 'headerUid' in f})
    return correct, 100 * 2 * tp / (tp + fp + len(facts)), actual is not None

mode=contract['kind']
score = None
parse_succeeded = True
if mode=='line_set':
    actual=statement_numbers(answer)
    correct=[actual is not None and actual in facts[0]['claim']['acceptedLineSets']]
elif mode=='natural_logic_relation':
    actual=parse_relation(answer)
    correct=[actual==facts[0]['claim']['operator']]
elif mode=='ordered_decidability_counts':
    qs=list(dict.fromkeys(tuples(selected_line(answer),4)))
    actual=qs[0] if len(qs)==1 else None
    if actual is None:
        pair=[re.findall(r'(?i)\b'+key+r'\s*[:=]\s*(\d+)\b',answer) for key in ('P','W','Y_?0','Y_?1')]
        if all(len(x)==1 for x in pair):actual=tuple(int(x[0]) for x in pair)
    correct=[actual is not None and actual[i]==f['claim'] for i,f in enumerate(facts)]
elif mode=='asymptotic_regimes':
    actual=regimes(answer)
    correct=[actual[i] is not None and tuple(actual[i])==monomial(f['claim']['theta'],i) for i,f in enumerate(facts)]
elif mode=='soap_headers':
    correct, score, parse_succeeded=soap_grade(answer)
else:
    raise ValueError('Unregistered scoring contract '+mode)

result={'sourceId':contract['sourceId'],'sourceVersion':contract['sourceVersion'],'state':'normal_scored',
        'score':score if score is not None else 100*sum(correct)/len(facts),
        'full':score == 100 if score is not None else all(correct),'parseSucceeded':parse_succeeded,
        'facts':[{'id':f['id'],'correct':yes} for f,yes in zip(facts,correct)],'perAnswerSemanticCertificateRequired':False}
output_file.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
