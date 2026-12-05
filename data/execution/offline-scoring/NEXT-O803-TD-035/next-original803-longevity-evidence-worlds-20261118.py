import copy
import itertools
import json
import sqlite3
import sys
from hashlib import sha256
from pathlib import Path

from markdown_it import MarkdownIt


ROOT = Path('J:/AI/zxbench-next-data/verification/original803-ceiling-repair-20261116/v1')
SID = 'TD-035'
VERSION = '1.0.0-longevity-evidence-worlds'
SOURCE = ROOT / 'sources' / SID
SCHEMA = {
    'requests': 'request_id TEXT PRIMARY KEY, panel TEXT, study_year INTEGER, cutoff INTEGER, threshold INTEGER',
    'cells': 'panel TEXT, study_year INTEGER, cell TEXT, births INTEGER, baseline INTEGER, lo INTEGER, hi INTEGER',
    'reports': 'record_id TEXT PRIMARY KEY, panel TEXT, study_year INTEGER, block TEXT, received INTEGER, revision INTEGER, series TEXT, signed INTEGER, action TEXT, lo INTEGER, hi INTEGER',
    'members': 'record_id TEXT, cell TEXT',
}
COLUMNS = ['request_id', 'status', 'min_years', 'max_years']
FIXTURE = {
    'requests': [
        ['q1', 'world', 2031, 10, 100], ['q2', 'world', 2031, 20, 100],
        ['q3', 'world', 2031, 34, 100], ['q4', 'world', 2031, 49, 100],
        ['q5', 'world', 2031, 55, 100], ['q6', 'world', 2031, 70, 100],
        ['q7', 'world', 2032, 70, 100],
    ],
    'cells': [
        ['world', 2031, 'A', 2, 197, 0, 3], ['world', 2031, 'B', 3, 299, 0, 3],
        ['world', 2031, 'C', 2, 199, 0, 3], ['world', 2031, 'D', 3, 301, 0, 3],
        ['north', 2031, 'A', 1, 100, 0, 0],
    ],
    'reports': [
        ['a1', 'world', 2031, 'AB', 12, 1, 'birth', 1, 'use', 3, 3],
        ['a2', 'world', 2031, 'AB', 33, 2, 'birth', 1, 'use', 4, 4],
        ['a3', 'world', 2031, 'AB', 34, 8, 'birth', 0, 'use', 6, 6],
        ['a4', 'world', 2031, 'AB', 48, 3, 'birth', 1, 'use', 5, 5],
        ['a5', 'world', 2031, 'AB', 49, 3, 'birth', 1, 'use', 4, 4],
        ['a6', 'world', 2031, 'AB', 55, 4, 'birth', 1, 'withdraw', 0, 0],
        ['a7', 'world', 2031, 'AB', 65, 5, 'birth', 1, 'use', 2, 2],
        ['b1', 'world', 2031, 'BC', 12, 1, 'birth', 1, 'use', 1, 1],
        ['b2', 'world', 2031, 'BC', 22, 2, 'age60', 1, 'use', 6, 6],
        ['b3', 'world', 2031, 'BC', 56, 2, 'birth', 1, 'use', 6, 6],
        ['c1', 'world', 2031, 'CD', 14, 1, 'birth', 1, 'use', 1, 1],
        ['c2', 'world', 2031, 'CD', 33, 2, 'birth', 1, 'use', 3, 3],
        ['d1', 'world', 2031, 'AD', 34, 1, 'birth', 1, 'use', 6, 6],
        ['d2', 'world', 2031, 'AD', 55, 2, 'birth', 1, 'withdraw', 0, 0],
        ['n1', 'north', 2031, 'AB', 15, 9, 'birth', 1, 'use', 0, 0],
    ],
    'members': [[record, cell] for record, names in [
        ('a1', 'AB'), ('a2', 'AB'), ('a3', 'AB'), ('a4', 'AB'), ('a5', 'AB'), ('a7', 'AB'),
        ('b1', 'BC'), ('b2', 'BC'), ('b3', 'BC'), ('c1', 'CD'), ('c2', 'CD'), ('d1', 'AD'), ('n1', 'A'),
    ] for cell in names],
}
SQL = """WITH RECURSIVE
inventory AS (
  SELECT r.request_id,c.cell,c.births,c.baseline,c.lo,c.hi,
         row_number() OVER (PARTITION BY r.request_id ORDER BY c.cell) AS pos
  FROM requests r JOIN cells c ON c.panel=r.panel AND c.study_year=r.study_year
),
counts AS (
  SELECT request_id,count(*) AS n,sum(births) AS births,sum(baseline) AS baseline
  FROM inventory GROUP BY request_id
),
candidates AS (
  SELECT r.request_id,f.*,max(revision) OVER (PARTITION BY request_id,block) AS top
  FROM requests r JOIN reports f ON f.panel=r.panel AND f.study_year=r.study_year
  WHERE f.received<=r.cutoff AND f.series='birth' AND f.signed=1
),
latest AS (
  SELECT f.*, (SELECT group_concat(cell,',') FROM
    (SELECT DISTINCT cell FROM members m WHERE m.record_id=f.record_id ORDER BY cell)) AS keys
  FROM candidates f WHERE revision=top
),
inconsistent AS (
  SELECT request_id FROM latest
  GROUP BY request_id,block
  HAVING count(DISTINCT json_array(action,lo,hi,coalesce(keys,'')))>1
),
digits(v) AS (VALUES (0),(1),(2),(3),(4)),
worlds AS (
  SELECT request_id,0 AS pos,'{}' AS assignment,0 AS delta FROM counts
  UNION ALL
  SELECT w.request_id,i.pos,json_set(w.assignment,'$.'||i.cell,i.lo+d.v),w.delta+i.lo+d.v
  FROM worlds w JOIN inventory i ON i.request_id=w.request_id AND i.pos=w.pos+1
  JOIN digits d ON i.lo+d.v<=i.hi
),
bounds AS (
  SELECT w.request_id,min(c.baseline+w.delta) AS low,max(c.baseline+w.delta) AS high
  FROM worlds w JOIN counts c ON w.request_id=c.request_id AND w.pos=c.n
  WHERE NOT EXISTS (
    SELECT 1 FROM latest f WHERE f.request_id=w.request_id AND f.action='use'
    AND (SELECT sum(json_extract(w.assignment,'$.'||m.cell)) FROM
      (SELECT DISTINCT cell FROM members WHERE record_id=f.record_id) m) NOT BETWEEN f.lo AND f.hi
  )
  GROUP BY w.request_id
)
SELECT r.request_id,
       CASE WHEN c.n IS NULL THEN 'missing'
            WHEN i.request_id IS NOT NULL OR b.low IS NULL THEN 'conflict'
            WHEN b.low>r.threshold*c.births THEN 'above'
            WHEN b.high<=r.threshold*c.births THEN 'not_above'
            ELSE 'uncertain' END AS status,
       CASE WHEN i.request_id IS NULL THEN b.low END AS min_years,
       CASE WHEN i.request_id IS NULL THEN b.high END AS max_years
FROM requests r
LEFT JOIN counts c ON c.request_id=r.request_id
LEFT JOIN (SELECT DISTINCT request_id FROM inconsistent) i ON i.request_id=r.request_id
LEFT JOIN bounds b ON b.request_id=r.request_id;
"""


def read(path):
    return json.loads(path.read_text('utf-8'))


def ref(path):
    return dict(path=path.as_posix(), sha256=sha256(path.read_bytes()).hexdigest())


def save(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    if not isinstance(value, str):
        value = json.dumps(value, ensure_ascii=False, indent=2) + '\n'
    with path.open('x', encoding='utf-8') as f:
        f.write(value)


def oracle(fixture):
    result = []
    membership = {}
    for record, cell in fixture['members']:
        membership.setdefault(record, set()).add(cell)
    for req, panel, year, at, limit in fixture['requests']:
        cells = [row[2:] for row in fixture['cells'] if row[:2] == [panel, year]]
        if not cells:
            result.append([req, 'missing', None, None])
            continue
        blocks = {}
        for record, p, y, block, received, revision, series, signed, action, lo, hi in fixture['reports']:
            if (p, y, series, signed) == (panel, year, 'birth', 1) and received <= at:
                blocks.setdefault(block, []).append((revision, action, lo, hi, frozenset(membership.get(record, ()))))
        latest = [{row[1:] for row in rows if row[0] == max(r[0] for r in rows)} for rows in blocks.values()]
        if any(len(rows) > 1 for rows in latest):
            result.append([req, 'conflict', None, None])
            continue
        constraints = [row for rows in latest for row in rows if row[0] == 'use']
        births = sum(row[1] for row in cells)
        baseline = sum(row[2] for row in cells)
        totals = []
        for values in itertools.product(*(range(row[3], row[4]+1) for row in cells)):
            vals = {row[0]: v for row, v in zip(cells, values)}
            if all(lo <= sum(vals[cell] for cell in members) <= hi for _, lo, hi, members in constraints):
                totals.append(baseline + sum(values))
        if not totals:
            result.append([req, 'conflict', None, None])
        else:
            lo, hi = min(totals), max(totals)
            status = 'above' if lo > limit * births else 'not_above' if hi <= limit * births else 'uncertain'
            result.append([req, status, lo, hi])
    return sorted(result)


def run_query(sql, schema, fixture):
    with sqlite3.connect(':memory:') as conn:
        for table, columns in schema.items():
            conn.execute(f'CREATE TABLE {table}({columns})')
            conn.executemany(f'INSERT INTO {table} VALUES ('+','.join('?' for _ in columns.split(','))+')', fixture[table])
        conn.commit()
        conn.execute('PRAGMA query_only=ON')
        conn.execute('PRAGMA trusted_schema=OFF')
        conn.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 160000)
        conn.setlimit(sqlite3.SQLITE_LIMIT_SQL_LENGTH, 32000)
        conn.setlimit(sqlite3.SQLITE_LIMIT_VDBE_OP, 60000)
        sql_functions = {row[0] for row in conn.execute('PRAGMA function_list') if row[1]}
        sql_functions -= {'load_extension', 'readfile', 'writefile', 'fts3_tokenizer'}

        def authorize(action, name, detail, database, origin):
            if action in (sqlite3.SQLITE_SELECT, sqlite3.SQLITE_RECURSIVE):
                return sqlite3.SQLITE_OK
            if action == sqlite3.SQLITE_READ and name in schema and database in ('main', None):
                return sqlite3.SQLITE_OK
            if action == sqlite3.SQLITE_FUNCTION and detail.lower() in sql_functions:
                return sqlite3.SQLITE_OK
            return sqlite3.SQLITE_DENY

        steps = 0
        def budget():
            nonlocal steps
            steps += 1000
            return int(steps > 12_000_000)

        conn.set_authorizer(authorize)
        conn.set_progress_handler(budget, 1000)
        try:
            cur = conn.execute(sql)
            cols = [item[0] for item in cur.description]
            if cols != COLUMNS:
                return {'columns': cols}
            rows = cur.fetchmany(len(fixture['requests'])+1)
            if any(type(r[0]) is not str or type(r[1]) is not str or
                   any(type(v) not in (int, type(None)) for v in r[2:]) for r in rows):
                return {'unexpectedValueTypes': True}
            if len({r[0] for r in rows}) != len(rows):
                return {'duplicateRequestIds': True}
            return sorted(map(list, rows))
        except (sqlite3.Error, ValueError, UnicodeError, MemoryError) as exc:
            return {'sqliteDiagnostic': str(exc)}


def evaluate(answer, contract):
    blocks = MarkdownIt('commonmark').parse(answer)
    fences = [token for token in blocks if token.type == 'fence' and token.level == 0]
    text = {token.info.strip().lower(): token.content for token in fences}
    if not text.keys() & {'sql', 'json'}:
        return dict(state='unknown_no_identifiable_artifact', score=None, businessScore=None, businessFull=None,
                    businessObserved=False, parseSucceeded=False, cases=[])
    try:
        rows = json.loads(text.get('json', ''))
    except (json.JSONDecodeError, RecursionError):
        rows = None
    rows = rows if isinstance(rows, list) else []
    cases = []
    def check(target, weight, passed, actual, expected, axis='business'):
        cases.append(dict(target=target, weight=weight, passed=passed, actual=actual, expected=expected, axis=axis))
    for frozen in contract['cases']['public']['result']:
        matching = [r for r in rows if isinstance(r, dict) and r.get('request_id') == frozen[0]]
        observed = [matching[0].get(k) for k in COLUMNS] if len(matching) == 1 else None
        present = observed is not None and set(COLUMNS) <= set(matching[0])
        check(frozen[0] + '.bulletin', 4, present and observed == frozen,
              observed, frozen)
    for name, data in contract['cases'].items():
        observed = run_query(text['sql'], contract['schema'], data['fixture']) if 'sql' in text else None
        check(name + '.query', data['weight'], observed == data['result'], observed, data['result'])
    check('output_shape', 4, len(fences) == len(blocks) == 2 and set(text) == {'sql', 'json'}
          and len(rows) == len(contract['cases']['public']['result'])
          and all(isinstance(r, dict) and set(r) == set(COLUMNS) for r in rows), list(text), ['json', 'sql'], 'format')
    business = sum(c['weight'] for c in cases if c['passed'] and c['axis'] == 'business')
    score = sum(c['weight'] for c in cases if c['passed'])
    assert sum(c['weight'] for c in cases) == 100
    return dict(sourceId=SID, sourceVersion=VERSION, state='normal_scored', score=score,
                businessScore=business*100/96, businessFull=business==96, businessObserved=True,
                formatOnlyNonFull=business==96 and score<100, parseSucceeded=True, cases=cases)


def render(fixture, query):
    rows = [dict(zip(COLUMNS, r)) for r in oracle(fixture)]
    return '```json\n'+json.dumps(rows, ensure_ascii=False, indent=2)+'\n```\n\n```sql\n'+query+'\n```\n'


def author():
    original = next(r for r in read(Path('J:/AI/zxbench-webui/data/scenarios/benchmark.json')) if r['id'] == SID)
    ledger_row = next(r for r in read(ROOT/'master-ledger.json')['rows'] if r['sourceId'] == SID)
    assert ledger_row['decision'] == 'replace' and not ledger_row['replacement'] and not SOURCE.exists()
    assert original['scenarioHash'] == ledger_row['originalTaskHashes'][SID]
    revised = copy.deepcopy(FIXTURE)
    revised['requests'] = [['r1','world',2031,20,100], ['r2','world',2031,34,100],
                           ['r3','world',2031,56,101], ['r4','north',2031,50,100]]
    revised['reports'].append(['a1dup','world',2031,'AB',19,1,'birth',1,'use',3,3])
    revised['members'].extend([['a1dup','B'],['a1dup','A'],['a1dup','B'],['a2','B']])
    revised['cells'].append(['world',2031,'E',2,203,0,4])
    revised['reports'].append(['e1','world',2031,'AE',20,1,'birth',1,'use',2,2])
    revised['members'].extend([['e1','E'],['e1','A']])
    incompatible = copy.deepcopy(FIXTURE)
    incompatible['requests'] = [['z1','world',2031,33,100], ['z2','world',2031,34,100],
                                ['z3','world',2031,55,100], ['z4','world',2032,70,101]]
    incompatible['reports'].extend([
        ['a2other','world',2031,'AB',33,2,'birth',1,'use',4,4],
        ['c3','world',2031,'CD',51,3,'birth',1,'use',1,1],
        ['b4','world',2031,'BC',50,3,'birth',1,'use',4,4],
    ])
    incompatible['members'].extend([['a2other','A'],['a2other','C'],['c3','C'],['c3','D'],['b4','B'],['b4','C']])
    boundary = {
        'requests': [['b1','world',2040,4,100], ['b2','world',2040,5,100],
                     ['b3','world',2040,6,100], ['b4','world',2041,6,100]],
        'cells': [['world',2040,'K',3,298,0,4],['world',2041,'K',3,299,-1,0]],
        'reports': [['bk','world',2040,'one',5,1,'birth',1,'use',2,2],
                    ['bk2','world',2040,'one',6,2,'birth',1,'use',3,3]],
        'members': [['bk','K'],['bk2','K']],
    }
    candidates = [('public', FIXTURE, 16), ('revision', revised, 17),
                  ('overlap', incompatible, 17), ('strict_boundary', boundary, 18)]
    cases = {name: dict(fixture=data, result=oracle(data), weight=weight) for name,data,weight in candidates}
    for report in cases.values():
        assert run_query(SQL, SCHEMA, report['fixture']) == report['result']
    assert [row[1] for row in cases['public']['result']] == ['uncertain','not_above','above','conflict','uncertain','conflict','missing']
    schema = '\n'.join(f'{name}({columns})' for name, columns in SCHEMA.items())
    tables = '\n\n'.join(f'{name}\n'+'\n'.join(' | '.join(map(str,row)) for row in FIXTURE[name]) for name in SCHEMA)
    prompt = f"""为一个完全虚构的预期寿命发布系统核对“出生时预期寿命是否严格超过 100 岁”的图表。下面是模拟的聚合档案和计算规则，不代表现实数据。只用题内证据，交付这批请求的结论及一条可在同结构新档案上运行的 SQLite 查询。

每条请求按 panel、study_year 选人口单元。cell 在这个范围内唯一，键由大写拉丁字母组成。每个单元的模拟预期总人年是 baseline 加某个未知整数 x，x 的取值是该行的 [lo,hi]，端点可取；每格最多五个整数。每组最多五格。出生人口 births 均为正整数。总体出生预期寿命是所有单元预期总人年之和除以所有单元出生人口之和。不要把格子的均值再平均。

reports 的 use 是关于一组格子 x 之和的闭区间证据，成员由 members 的去重格子集合给出。可有相互重叠的组。记录的格子一定属于记录本身的 panel、study_year。withdraw 的 lo、hi 为 0 且无成员。对每条请求：

1. 只在同 panel、study_year 的记录中选 series=birth 且 signed=1 且 received≤cutoff 的报告。按 block 独立选最大 revision。此修订上如果 action、lo、hi 或去重成员集合不一致，此请求为 conflict；一致则折叠为一项。仅用这个修订的 use 约束；withdraw 表示这组当前无约束，不能回退。
2. 在单元取值范围内，找所有同时满足这些约束的整数分配。没有分配时为 conflict。所有可行分配的预期总人年最小值和最大值为 min_years、max_years，保持整数。在任意块没有适用报告时，单元自身范围依然可用。
3. 仅当 min_years 严格大于 threshold×总出生人口时为 above；若 max_years≤该值为 not_above；其余为 uncertain。没有该组人口单元时为 missing，优先于其他判定。missing 和 conflict 的两个界均为 null。

SQLite 表结构和当前输入如下。每张数据表行列与结构一致。SQL 可用 SQLite 的递归 CTE 和标量 JSON 函数，只能查询这四张源表；不得按当前请求 ID 或当前数值写死结果。use 项至少有一名成员。样例与后续数据的约束含义相同。

{schema}

{tables}

只输出两个代码块。json 块给出含七个对象的数组，每个对象键为 request_id、status、min_years、max_years。sql 块给出一条以 SELECT 输出的只读 SQLite 查询（可用 WITH），列名和列序同上。两块均不要求行序。
"""
    obligation = ('Preserve the original freshness and evidentiary boundary for a longevity claim. '
                  'Deliver coherent finite uncertainty bounds and a runnable release query from controlled archive records.')
    contract = dict(sourceId=SID, sourceVersion=VERSION, cases=cases, schema=SCHEMA, obligation=obligation)
    repeated = ' UNION ALL '.join(
        'SELECT '+', '.join(('NULL' if val is None else repr(val))+(f' AS {key}' if i == 0 else '')
                           for key,val in zip(COLUMNS,row))
        for i,row in enumerate(cases['public']['result'])
    )
    equivalent = SQL.replace(
        'LEFT JOIN bounds b ON b.request_id=r.request_id;', 'LEFT JOIN bounds b ON b.request_id=r.request_id ORDER BY r.request_id DESC;')
    answers = [('reference', render(FIXTURE, SQL)), ('equivalent', render(FIXTURE, equivalent)),
               ('wrong', render(FIXTURE, repeated))]
    grades = {name: evaluate(answer, contract) for name,answer in answers}
    assert [grade['score'] for grade in grades.values()] == [100, 100, 48]
    save(SOURCE/'public/problem.md', prompt)
    save(SOURCE/'public/rubric.json', dict(perPublicBulletin=4, queryCases={n:r['weight'] for n,r in cases.items()}, shape=4))
    save(SOURCE/'host/contract.json', contract)
    save(SOURCE/'host/reference-basis.json', dict(worldSummary={n:d['result'] for n,d in cases.items()},
          method='Per-request direct Cartesian enumeration independently checked against a real SQLite recursive CTE.', sqlite=sqlite3.sqlite_version))
    save(SOURCE/'host/reference.json', dict(bulletin=cases['public']['result'], query=SQL))
    save(SOURCE/'host/environment.json', dict(pythonExecutable=Path(sys.executable).as_posix(),
         packageFiles=[ref(Path(sys.executable)),ref(Path(sqlite3.__file__)),ref(Path(sys.modules['markdown_it'].__file__))]))
    save(SOURCE/'host/original-source.json', original)
    save(SOURCE/'source-material-reuse.json', dict(original=ref(SOURCE/'host/original-source.json'),
          usesOnlyFictionalEvidence=True, oldScoresTransferred=False))
    for name, answer in answers:
        save(SOURCE/f'host/{name}.md', answer)
        save(SOURCE/f'host/{name}.normal.json', grades[name])
    print(json.dumps(dict(sourceId=SID, scores=[grades[n]['score'] for n,_ in answers], public=cases['public']['result'])))


