import contextlib
import json
import sys
from pathlib import Path

cases = json.loads(Path('input-cases.json').read_text())['cases']
namespace = {'__name__': 'submission', '__file__': '/workspace/submission.py'}
try:
    with contextlib.redirect_stdout(sys.stderr):
        exec(compile(Path('submission.py').read_text(), 'submission.py', 'exec'), namespace)
    solve = namespace['solve']
    if not callable(solve):
        raise TypeError('solve is not callable')
except Exception as error:
    print(json.dumps({'state': 'module_unknown', 'errorClass': type(error).__name__, 'message': str(error)}), flush=True)
    raise SystemExit(0)

for case in cases:
    try:
        with contextlib.redirect_stdout(sys.stderr):
            result = solve(case['instance'])
        record = json.dumps({'id': case['id'], 'state': 'returned', 'result': result}, allow_nan=False)
    except Exception as error:
        record = json.dumps({'id': case['id'], 'state': 'program_unknown', 'errorClass': type(error).__name__, 'message': str(error)})
    print(record, flush=True)
