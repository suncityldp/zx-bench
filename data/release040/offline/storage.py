"""One project per disposable container. No network, no host paths, no DB."""
import base64
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

job = json.load(sys.stdin)
probe = job['probe']
files = job['files']
hidden = job['hidden']
python = [sys.executable, '-I', '-B', '-X', 'pycache_prefix=/tmp/no-compiled']
env = dict(os.environ, HOME='/tmp', PYTHONDONTWRITEBYTECODE='1', PYTHONPYCACHEPREFIX='/tmp/no-compiled')


def project(tests=False):
    root = Path(tempfile.mkdtemp(dir='/tmp'))
    for name, encoded in files.items():
        path = root / name
        if not path.resolve().is_relative_to(root):
            raise ValueError('unexpected project path')
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(base64.b64decode(encoded, validate=True))
    if tests:
        for spec in hidden['hiddenFiles']:
            (root/spec['path']).write_text(spec['content'])
    return root


def call(path, args, timeout=15):
    return subprocess.run(python + args, cwd=path, env=env, stdin=subprocess.DEVNULL,
                          capture_output=True, text=True, timeout=timeout)


# The target process returns a receipt only after the calls and in-process read.
# Correct state is held by this coordinator, never read from the target WAL.
start = """
import json, os, sys
sys.path.insert(0, os.getcwd())
from lsm import LSMDB
db = LSMDB('store')
"""
writer = start + """
for k, v in json.loads(sys.argv[1]).items():
    db.put(k, v)
db.flush()
before = db.scan()
for k, v in json.loads(sys.argv[2]).items():
    db.put(k, v)
db.delete(sys.argv[3])
print(json.dumps([before, db.scan(), db.get(sys.argv[3])]), flush=True)
if sys.argv[4] == "clean":
    db.close()
else:
    os._exit(int(sys.argv[4]))
"""
reader = start + """
keys = json.loads(sys.argv[1])
print(json.dumps([db.scan(), {k: db.get(k) for k in keys}]), flush=True)
db.close()
"""


def observe(mode):
    root = project()
    clean = mode == 'clean'
    initial, committed, removed = (probe[k] for k in ('initial', 'committed', 'removed'))
    write = call(root, ['-c', writer, json.dumps(initial), json.dumps(committed), removed,
                        'clean' if clean else str(probe['exitCode'])])
    if write.returncode != (0 if clean else probe['exitCode']):
        raise RuntimeError('writer missing acknowledgement: ' + write.stderr[-500:])
    acknowledged = json.loads(write.stdout)
    expected = sorted([k, v] for k, v in committed.items())
    if acknowledged != [sorted([k, v] for k, v in initial.items()), expected, None]:
        raise ValueError(f'bad pre-restart state: {acknowledged}')
    if mode == 'extraneous':
        (root/'store/NOTE.txt').write_text('Unrelated notes; not a data file.')
    expected_get = {**committed, removed: None}
    read = call(root, ['-c', reader, json.dumps(list(expected_get))])
    if read.returncode != 0:
        raise RuntimeError('reopen did not return a receipt: ' + read.stderr[-500:])
    scan, get = json.loads(read.stdout)
    return dict(writerExit=write.returncode, acknowledged=acknowledged, scan=scan, get=get,
                passed=(scan == expected and get == expected_get))


def witness(spec, benchmark=False):
    root = project(tests=True)
    command = spec['script'].split()
    if benchmark:
        assert command == ['PYTHONPATH=.', 'python3', 'tests/bench_hidden_lsm.py']
    else:
        assert command[:-1] == ['PYTHONPATH=.', 'python3', '-m', 'unittest']
        assert command[-1] == 'tests.test_hidden_lsm.HiddenLSMTests.test_' + spec['id']
    runner = root/'.witness.py'
    runner.write_text(job['witness'])
    receipt = root/'.completed.json'
    out = call(root, [str(runner), str(root), command[-1], str(receipt),
                      'benchmark' if benchmark else 'unittest'], 90)
    result = json.loads(receipt.read_text())
    assert result['completed'] is True
    if benchmark:
        assert out.returncode == 0
        return json.loads(out.stdout.strip().splitlines()[-1])
    assert result['testsRun'] == 1 and out.returncode == int(not result['successful'])
    if not result['successful'] and ('FAIL:' not in out.stderr or 'ERROR:' in out.stderr):
        raise ValueError('unresolved unittest error: ' + out.stderr[-500:])
    return dict(id=spec['id'], exitCode=out.returncode, passed=result['successful'],
                witness=result, stderr=out.stderr[-900:])


observations = {mode: observe(mode) for mode in ('clean', 'abrupt', 'extraneous')}
test_results = [witness(spec) for spec in hidden['correctnessTests']]
original = all(row['passed'] for row in test_results)
metrics = witness(hidden['performanceBenchmark'], True) if original and all(v["passed"] for v in observations.values()) else None
print(json.dumps(dict(observations=observations, tests=test_results, metrics=metrics)))

