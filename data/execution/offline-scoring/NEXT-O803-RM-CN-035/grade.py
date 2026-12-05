"""Score the exact cohort totals and an attained real-weight extremum."""
import ast
import json
from pathlib import Path
import re
import sys

import sympy as sp


def number(value):
    if type(value) not in (int, float, str):
        return None
    text = str(value).replace('^', '**').strip()

    def parse(node):
        if isinstance(node, ast.Constant) and type(node.value) in (int, float):
            return sp.Rational(ast.get_source_segment(text, node))
        if isinstance(node, ast.UnaryOp):
            operand = parse(node.operand)
            if isinstance(node.op, ast.UAdd):
                return operand
            if isinstance(node.op, ast.USub):
                return -operand
        if isinstance(node, ast.BinOp):
            left, right = parse(node.left), parse(node.right)
            if isinstance(node.op, ast.Add):
                return left + right
            if isinstance(node.op, ast.Sub):
                return left - right
            if isinstance(node.op, ast.Mult):
                return left * right
            if isinstance(node.op, ast.Div):
                return left / right
            if isinstance(node.op, ast.Pow) and right.is_integer:
                return left ** right
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == 'sqrt' and len(node.args) == 1 and not node.keywords:
            return sp.sqrt(parse(node.args[0]))
        raise ValueError('Unrecognized exact real expression')

    try:
        result = sp.simplify(parse(ast.parse(text, mode='eval').body))
    except (SyntaxError, TypeError, ValueError, ZeroDivisionError, RecursionError):
        return None
    return result if result.is_real and result.is_finite else None


def same(value, expected):
    if isinstance(expected, bool):
        return value is expected
    parsed = number(value)
    return parsed is not None and sp.simplify(parsed - number(expected)) == 0


def matrix_values(value):
    if not isinstance(value, list) or len(value) != 3:
        return None
    if any(not isinstance(row, list) or len(row) != 3 for row in value):
        return None
    return [[number(item) for item in row] for row in value]


def witness(matrix, contract):
    rows = matrix_values(matrix)
    if rows is None or any(v is None or v.is_nonnegative is not True for row in rows for v in row):
        return dict(feasible=False, maximum=False)
    row_weights = [sum(row) for row in rows]
    col_weights = [sum(rows[i][j] for i in range(3)) for j in range(3)]
    if any((w - 3).is_nonnegative is not True or (5 - w).is_nonnegative is not True
           for w in row_weights + col_weights):
        return dict(feasible=False, maximum=False)
    feasible = (sp.simplify(sum(row_weights) - 12) == 0
               and sp.simplify(sum(rows[i][i] for i in range(3)) - 6) == 0
               and sp.simplify(sum(abs(i-j) * rows[i][j] for i in range(3) for j in range(3)) - 8) == 0
               and (rows[0][2] - 1).is_nonnegative is True
               and (1 - rows[1][0]).is_nonnegative is True
               and rows[2][0] == 0)
    if not feasible:
        return dict(feasible=False, maximum=False)
    old, new = contract['oldPrices'], contract['newPrices']
    plain = sum(rows[i][j] * sp.Rational(new[j], old[i]) for i in range(3) for j in range(3))/12
    weighted = sum(col_weights[i]*new[i] for i in range(3))/sum(row_weights[i]*old[i] for i in range(3))
    gap = sp.simplify(100*(plain - weighted))
    return dict(feasible=True, maximum=sp.simplify(gap - number(contract['expected']['gapBounds']['max'])) == 0,
                gap=str(gap))


def grade(contract, raw):
    fence = re.fullmatch(r'\s*```(?:json)?\s*([\s\S]*?)\s*```\s*', raw, flags=re.I)
    try:
        answer = json.loads(fence[1] if fence else raw)
    except (ValueError, RecursionError):
        answer = None
    observed = isinstance(answer, dict)
    result = dict(sourceId=contract['sourceId'], sourceVersion=contract['sourceVersion'],
        state='normal_scored' if observed else 'unknown_unparseable_answer', businessObserved=observed,
        parseSucceeded=observed, score=None, businessScore=None, businessFull=None, cases=[])
    if not observed:
        return result
    def get(value, key):
        return value.get(key) if isinstance(value, dict) else None
    def case(name, weight, actual, expected, correct=None):
        result['cases'].append(dict(id=name,weight=weight,actual=actual,expected=expected,
                                    passed=same(actual,expected) if correct is None else correct))
    expected = contract['expected']
    actual = get(answer, 'originalReview')
    for key, value in expected['originalReview'].items():
        got = get(actual, key)
        case('original.'+key,2,got,value,got==value if key=='errorType' else None)
    submitted = matrix_values(answer.get('individualPercentByMigration'))
    for i in range(3):
        for j in range(3):
            value = submitted[i][j] if submitted else None
            wanted = expected['individualPercentByMigration'][i][j]
            case(f'individual.{i}.{j}',2,str(value),wanted,
                 value is not None and sp.simplify(value-number(wanted)) == 0)
    for kind, values in expected['bounds'].items():
        got = get(answer.get('bounds'), kind)
        for end, value in values.items():
            case(f'bounds.{kind}.{end}',6,get(got,end),value)
    for end,value in expected['jointExtrema'].items():
        case('joint.'+end,5,get(answer.get('jointExtrema'),end),value)
    for end,value in expected['gapBounds'].items():
        case('gap.'+end,10 if end=='min' else 14,get(answer.get('gapBounds'),end),value)
    testimony = witness(answer.get('maximumGapMatrix'),contract)
    case('maximizing_matrix',16,testimony,'feasible mass matrix attaining the exact maximum',testimony['maximum'])
    score = sum(c['weight'] for c in result['cases'] if c['passed'])
    result.update(score=score,businessScore=score,businessFull=score==100)
    return result


if __name__ == '__main__':
    contract_path, answer_path, output_path = map(Path, sys.argv[1:])
    result = grade(json.loads(contract_path.read_text(encoding='utf-8')),
                   answer_path.read_text(encoding='utf-8'))
    with output_path.open('x', encoding='utf-8') as stream:
        json.dump(result, stream, ensure_ascii=False, indent=2)
        stream.write('\n')
