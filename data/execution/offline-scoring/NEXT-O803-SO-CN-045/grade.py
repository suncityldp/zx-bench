import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
ROOT=Path(__file__).resolve().parent
import json

import re

import sqlite3

import sys

from pathlib import Path

import yaml

from markdown_it import MarkdownIt

def table_rows(tokens):
    rows = []
    for node in tokens:
        if node.type == 'tr_open':
            row = []
        elif node.type == 'inline':
            row.append(''.join(child.content for child in node.children
                               if child.type in {'text', 'code_inline'}).strip())
        elif node.type == 'tr_close':
            rows.append(row)
    return rows

class UniqueMapLoader(yaml.SafeLoader):
    def construct_mapping(self, node, deep=False):
        result = super().construct_mapping(node, deep)
        if len(result) != len(node.value):
            raise yaml.YAMLError('Duplicate YAML key')
        return result

def read_runbook(text):
    try:
        value = yaml.load(text, Loader=UniqueMapLoader) if len(text) <= 16000 else None
    except (yaml.YAMLError, RecursionError, ValueError):
        return {}
    if not isinstance(value, dict):
        return {}
    return {key: items for key, items in value.items()
            if isinstance(key, str) and isinstance(items, list) and all(isinstance(item, str) for item in items)}

def sql_rows(statement, fixture):
    with sqlite3.connect(':memory:') as db:
        db.executescript('''
            CREATE TABLE services(service TEXT);
            CREATE TABLE requires(service TEXT, prerequisite TEXT);
            CREATE TABLE checks(service TEXT, rev INT, minute INT, signed INT, ok INT);
        ''')
        db.executemany('INSERT INTO services VALUES (?)', ((sid,) for sid in fixture['services']))
        db.executemany('INSERT INTO requires VALUES (?,?)', fixture['requires'])
        db.executemany('INSERT INTO checks VALUES (?,?,?,?,?)', fixture['checks'])
        db.commit()
        db.execute('PRAGMA query_only=ON')
        db.execute('PRAGMA trusted_schema=OFF')
        db.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 100000)
        db.setlimit(sqlite3.SQLITE_LIMIT_SQL_LENGTH, 30000)

        def allow(action, name, detail, database, source):
            if action in (sqlite3.SQLITE_SELECT, sqlite3.SQLITE_RECURSIVE):
                return sqlite3.SQLITE_OK
            if action == sqlite3.SQLITE_READ and name in {'services', 'requires', 'checks'} and database == 'main':
                return sqlite3.SQLITE_OK
            if action == sqlite3.SQLITE_FUNCTION and detail.lower() not in {
                'load_extension', 'readfile', 'writefile', 'fts3_tokenizer',
            }:
                return sqlite3.SQLITE_OK
            return sqlite3.SQLITE_DENY

        steps = 0

        def break_long_query():
            nonlocal steps
            steps += 1
            return 1 if steps > 5000 else 0

        db.set_authorizer(allow)
        db.set_progress_handler(break_long_query, 1000)
        try:
            cursor = db.execute(statement)
            columns = [item[0] for item in cursor.description]
            if columns != ['service', 'decision', 'rev', 'cause']:
                return {'columns': columns}
            return [list(row) for row in cursor.fetchmany(len(fixture['services']) + 1)]
        except (sqlite3.Error, ValueError, UnicodeError) as error:
            return {'sqliteError': str(error)}

def row_multiset(rows):
    return sorted(json.dumps(row, ensure_ascii=False) for row in rows)

def bash_invocation(text):
    lines = [line.strip() for line in text.splitlines()
             if line.strip() and not line.lstrip().startswith('#')]
    if len(lines) != 1:
        return False
    match = re.fullmatch(r'sqlite3\s+((?:-[a-z]+\s+){3})"\$1"\s*<\s*"\$2"', lines[0])
    return bool(match and set(match[1].split()) == {'-readonly', '-batch', '-bail'})

def grade(answer, contract):
    result = dict(sourceId=contract['sourceId'], sourceVersion=contract['sourceVersion'],
                  state='carrier_unknown', score=None, businessScore=None, businessFull=None, formatWeight=5)
    if not answer.strip():
        return result
    tokens = MarkdownIt('commonmark').enable('table').parse(answer)
    cases = []

    def check(target, weight, passed, actual, expected, axis='business'):
        cases.append(dict(target=target, weight=weight, passed=bool(passed), actual=actual, expected=expected, axis=axis))

    tables = [i for i, node in enumerate(tokens) if node.type == 'table_open' and node.level == 0]
    header = ['服务', '决定', '修订', '原因']
    rows = []
    if tables:
        start = tables[0] + 1
        end = next(i for i in range(start, len(tokens)) if tokens[i].type == 'table_close')
        rows = table_rows(tokens[start:end])
    expected_base = contract['fixtures']['base']['expected']
    expected_rows = [[sid, state, '-' if rev is None else str(rev), cause] for sid, state, rev, cause in expected_base]
    data_rows = [row for row in rows[1:] if len(row) == 4]
    table_by_id = {row[0]: row for row in data_rows}
    for expected in expected_rows:
        sid = expected[0]
        actual = table_by_id.get(sid)
        if sum(row[0] == sid for row in data_rows) > 1:
            actual = [row for row in data_rows if row[0] == sid]
        check('table.' + sid, contract['weights']['base_rows'] / len(expected_rows), actual == expected, actual, expected)

    fences = [node for node in tokens if node.type == 'fence' and node.level == 0]
    code = {node.info.strip().lower(): node.content for node in fences}
    book = read_runbook(code.get('yaml', ''))
    for action, expected in contract['runbook'].items():
        actual = book.get(action)
        check(action, contract['weights'][action], actual is not None and sorted(actual) == expected, actual, expected)

    fixtures = contract['fixtures']
    sql_output = {name: sql_rows(code['sql'], case['fixture']) if code.get('sql', '').strip() else {'missingSql': True}
                  for name, case in fixtures.items()}
    for leaf, names in [('sql_revision', ['sql_revision']), ('sql_graph', ['sql_graph']), ('sql_equivalent', ['base','sql_equivalent'])]:
        observed = {name: sql_output[name] for name in names}
        expected = {name: fixtures[name]['expected'] for name in names}
        correct = all(isinstance(observed[name], list) and row_multiset(observed[name]) == row_multiset(expected[name]) for name in names)
        check(leaf, contract['weights'][leaf], correct, observed, expected)

    source_lines = answer.splitlines()
    headings = [node.tag for node in tokens if node.type == 'heading_open' and node.level == 0]
    check('heading_count', 1, sorted(headings) == ['h1', 'h2', 'h2', 'h2', 'h2'], headings, ['h1', 'h2', 'h2', 'h2', 'h2'], 'format')
    quote = [node for node in tokens if node.type == 'blockquote_open']
    markers = [source_lines[node.map[0]].lstrip().split(maxsplit=1)[0]
               for node in tokens if node.type == 'list_item_open' and node.level == 1 and node.markup == '.']
    check('quote_and_list', 1, len(quote) == 1 and quote[0].map[1] - quote[0].map[0] == 1
          and markers == ['1.', '2.', '3.', '4.', '5.'], [len(quote), markers], [1, ['1.', '2.', '3.', '4.', '5.']], 'format')
    original_table = bool(tables and tokens[tables[0]].map)
    if original_table:
        start, end = tokens[tables[0]].map
        lines = source_lines[start:end]
        original_table = len(lines) == 8 and all(line.startswith('|') and line.rstrip().count('|') == 5 for line in lines)
    check('table_shape', 1, len(tables) == 1 and original_table and len(rows) == 7 and rows[0] == header,
          [len(tables), len(rows)], [1, 7], 'format')
    languages = [node.info.strip().lower() for node in fences]
    check('fence_carriers', 1, sorted(languages) == ['bash', 'sql', 'yaml']
          and set(book) == set(contract['runbook']) and all(node.markup == chr(96) * 3 and
              source_lines[node.map[1] - 1].strip() == chr(96) * 3 for node in fences),
          languages, ['bash', 'sql', 'yaml'], 'format')
    check('bash_invocation', 1, bash_invocation(code.get('bash', '')), code.get('bash'), 'Read-only SQLite CLI invocation', 'format')
    business = sum(case['weight'] for case in cases if case['axis'] == 'business' and case['passed'])
    total = sum(case['weight'] for case in cases if case['passed'])
    assert sum(case['weight'] for case in cases if case['axis'] == 'business') == 95
    return {**result, 'state': 'normal_scored', 'score': total, 'businessScore': 100 * business / 95,
            'businessFull': business == 95, 'formatOnlyNonFull': business == 95 and total < 100, 'cases': cases}

if __name__ == '__main__':
    contract_path, answer_path, output = map(Path, sys.argv[1:])
    result = grade(answer_path.read_text('utf-8-sig'), json.loads(contract_path.read_text('utf8')))
    with output.open('x', encoding='utf8') as handle:
        json.dump(result, handle, ensure_ascii=False, indent=2)
        handle.write('\n')
    print(json.dumps({key: result[key] for key in ('state', 'score', 'businessScore', 'businessFull')}))
