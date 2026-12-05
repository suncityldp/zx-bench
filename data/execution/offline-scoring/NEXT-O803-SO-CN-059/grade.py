import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
ROOT=Path(__file__).resolve().parent
"""Recover native publication decisions at dynamic and static reference boundaries."""

from hashlib import sha256

from importlib.metadata import version

import json

from pathlib import Path

import sys

from jsonschema import Draft202012Validator

from referencing import Registry, Resource

SID = 'SO-CN-059'

SLUG = 'publication-recursion-receipts'

VERSION = f'2.0.0-{SLUG}'

STAGE = ROOT / 'development' / f'{SID}-{SLUG}-20261119'

DIALECT = 'https://json-schema.org/draft/2020-12/schema'

SCHEMA_ID = 'urn:release-bundle:node'

POLICY = {'not': {'properties': {'status': {'const': 'sealed'}}, 'required': ['status']}}

STATUS = {'enum': ['open', 'sealed']}

BUNDLE = dict(
    archive={
        '$schema': DIALECT, '$id': SCHEMA_ID, '$dynamicAnchor': 'bundle', '$anchor': 'vaultNode',
        'oneOf': [
            dict(type='object', required=['kind', 'status'], additionalProperties=False,
                 properties=dict(kind={'const': 'record'}, status=STATUS)),
            dict(type='object', required=['kind', 'status', 'live', 'vault'], additionalProperties=False,
                 properties=dict(kind={'const': 'folder'}, status=STATUS,
                                 live=dict(type='array', items={'$dynamicRef': '#bundle'}),
                                 vault=dict(type='array', items={'$ref': SCHEMA_ID + '#vaultNode'}),
                                 checked_archive=dict(type='array', items={'$ref': SCHEMA_ID + '#bundle'}))),
        ],
    },
    publish={'$schema': DIALECT, '$id': 'urn:release-bundle:publish', '$dynamicAnchor': 'bundle',
             '$ref': SCHEMA_ID, **POLICY},
    preview={'$schema': DIALECT, '$id': 'urn:release-bundle:preview', '$ref': SCHEMA_ID, **POLICY},
)

OPEN = dict(kind='record', status='open')

SEALED = dict(kind='record', status='sealed')

def folder(status='open', *, live=(), vault=()):
    return dict(kind='folder', status=status, live=list(live), vault=list(vault))

CASES = dict(
    A=folder(live=[OPEN], vault=[SEALED]),
    B=SEALED,
    C=folder(live=[SEALED]),
    D=folder(vault=[folder('sealed', live=[OPEN])]),
    E=folder(vault=[folder('sealed', live=[SEALED])]),
    F=folder(vault=[folder('sealed', vault=[folder('sealed', live=[SEALED])])]),
    G=folder(vault=[folder('sealed', vault=[SEALED])]),
    H=folder(live=[folder(vault=[SEALED])]),
    I=folder(vault=[dict(kind='record', status='draft')]),
    J={**folder(), 'checked_archive': [SEALED]},
    K={**folder(), 'checked_archive': [folder(vault=[SEALED])]},
)

RUBRIC = [
    ('archive_shape', 'archive', 'ABCDEFGHIJK', 15),
    ('publish_root_and_live', 'publish', 'ABC', 15),
    ('publish_vault_entry', 'publish', 'DGH', 20),
    ('publish_vault_live_reentry', 'publish', 'EFI', 20),
    ('publish_checked_archive_anchor', 'publish', 'JK', 20),
    ('preview_local_policy', 'preview', 'ABCDEFGHIJK', 10),
]

PROMPT = '''# 发布包校验的实际回执

归档、发布和预览入口分别使用下方 schemas 中 archive、publish 和 preview 的根 Schema。三个资源都按其 $id 登记到同一个本地 Registry，各入口独立调用 Draft202012Validator 验证 bundles 中每份完整档案。输入保持原样，无预处理、默认值、其他 Schema 或联网。运行器为 Python jsonschema 4.26.0。

交付一个 JSON 对象，archive、publish、preview 各列出该入口实际通过的档案编号，顺序不限。允许单层 report 包装或一个 JSON 围栏。这里要核对实际放行结果，以便审查发布策略覆盖到了哪些节点。无需修改 Schema，也无须解释。
'''

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def ref(path):
    path = Path(path)
    return dict(path=path.as_posix(), sha256=sha256(path.read_bytes()).hexdigest())

def save(path, value):
    with Path(path).open('x', encoding='utf-8', newline='\n') as output:
        output.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + '\n')

def grade(text, contract):
    base = dict(sourceId=SID, sourceVersion=VERSION, formatWeight=0)
    text = text.strip()
    fence = '\x60' * 3
    if text.startswith(fence) and text.endswith(fence) and '\n' in text:
        text = text.split('\n', 1)[1][:-3]
    try:
        answer = json.loads(text)
    except json.JSONDecodeError:
        answer = None
    if isinstance(answer, dict) and set(answer) == {'report'}:
        answer = answer['report']
    if not isinstance(answer, dict) or not any(route in answer for route in BUNDLE):
        return dict(base, state='carrier_unknown', businessObserved=False, businessScore=None, businessFull=None)
    actual = {}
    for route in BUNDLE:
        entries = answer.get(route)
        if isinstance(entries, list) and all(isinstance(item, str) and item in CASES for item in entries):
            actual[route] = set(entries)
    cases = []
    for target, route, labels, weight in contract['rubric']:
        expected = sorted(set(contract['reference'][route]).intersection(labels))
        observed = sorted(actual[route].intersection(labels)) if route in actual else None
        passed = observed == expected
        cases.append(dict(target=target, route=route, labels=list(labels), axis='business', weight=weight,
                          earned=weight if passed else 0, actual=observed, expected=expected, passed=passed))
    score = sum(case['earned'] for case in cases)
    return dict(base, state='normal_scored', businessObserved=True, businessScore=score, businessFull=score == 100,
                score=score, cases=cases)

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    save(output, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
