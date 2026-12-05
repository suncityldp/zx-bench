from pathlib import Path
from importlib import util
from hashlib import sha256
import json
import re
import sys

home = Path(__file__).resolve().parent
s = util.spec_from_file_location('isolated', home / 'grade-A047-program.py')
runner = util.module_from_spec(s)
s.loader.exec_module(runner)

def read(p):
    return json.loads(Path(p).read_text(encoding='utf-8-sig'))

def save(p, value):
    Path(p).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8', newline='\n')

def ref(p):
    return {'path':p.as_posix(), 'sha256':sha256(p.read_bytes()).hexdigest()}

def judge(groups, observed, execution, compare):
    facts, failures = {}, {}
    if execution['state'] == 'program_execution_error':
        failures['program'] = {'reason':'交付的程序在约定环境中无法载入', 'error':execution['summary']}
    index = 0
    for group in groups:
        outcomes = []
        for item in group['cases']:
            if observed is None:
                outcomes.append(False)
                continue
            raw = observed[index]
            index += 1
            if isinstance(raw, dict) and 'error' in raw:
                ok, error = False, {'reason':'程序无法处理有效的业务输入', 'error':raw['error'], 'detail':raw['detail']}
            else:
                ok, error = compare(item, raw.get('result') if isinstance(raw, dict) else None)
            outcomes.append(ok)
            if error:
                failures.setdefault(group['id'], {'case':item['id'], **error})
        facts[group['id']] = all(outcomes)
    score = sum(g['weight'] for g in groups if facts[g['id']])
    return {'state':'normal_scored','score':score,'full':score==100, 'facts':facts, 'coreFailures':failures,
            'execution':execution, 'parseSucceeded':execution['state'] in ('program_executed','program_execution_error'),
            'perAnswerSemanticCertificateRequired':False}

def submission_body(body, languages):
    fence=chr(96)*3
    blocks=re.findall(r'^'+fence+r'[ \t]*([A-Za-z0-9_+-]*)[ \t]*\r?\n(.*?)^'+fence+r'[ \t]*$',body,
                      re.MULTILINE|re.DOTALL)
    identified=[code for language,code in blocks if language.lower() in languages]
    if len(identified)==1:
        return identified[0].strip()
    value=body.strip()
    if len(blocks)==1 and value.startswith(fence) and value.endswith(fence) and not blocks[0][0]:
        return blocks[0][1].strip()
    return value

def grade(compare):
    contract, answer, out = map(Path, sys.argv[1:])
    groups = read(contract)['groups']
    body = submission_body(answer.read_text(encoding='utf-8-sig'), ('python','py'))
    out.parent.mkdir(parents=True, exist_ok=True)
    observations, execution = runner.execute(body, [item['input'] for group in groups for item in group['cases']], out.parent)
    if observations is None and execution['state']!='program_execution_error':
        save(out, {'state':execution['state'],'score':None,'execution':execution})
        return
    save(out, judge(groups, observations, execution, compare))

