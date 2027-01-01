"""Run the frozen verifier and its audited successor inside the original isolated image."""
import contextlib
import io
import json
import runpy
import sys
from functools import lru_cache
from pathlib import Path

HERE = Path(__file__).resolve().parent
CONTRACT = Path('/contract')
sys.path.insert(0, str(CONTRACT))

def evaluate(path):
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        runpy.run_path(str(path), run_name='__main__')
    return json.loads(buf.getvalue())

def words(task):
    import office_v2_lib as lib
    # Keep exactly one visual rendering of the same immutable output.
    lib.render_office_document = lru_cache(maxsize=4)(lib.render_office_document)
    old = evaluate(CONTRACT / 'verify.py')
    updated = evaluate(HERE / ('word_' + task[-3:] + '.py'))
    by_name = {x['name']: x for x in old['checks']}
    trail = {}
    for x in updated['checks']:
        prev = by_name[x['name']]
        if prev['passed'] != x['passed'] or prev.get('detail') != x.get('detail'):
            trail[x['name']] = {'old': prev['passed'], 'new': x['passed'], 'detail': x.get('detail', '')}
    return old, updated, trail

def sheets(task):
    from adapter import revise, snapshot
    if task == 'OFF-R-001' and (CONTRACT / 'review_lib.py').is_file():
        import review_lib as lib
    else:
        import office_v2_lib as lib
    recalc = lib.xlsx_recalc
    outputs = {}
    errors = []

    def collect(src_path, mutate_fn=None):
        pair = recalc(src_path, mutate_fn)
        try:
            outputs['changed' if mutate_fn is not None else 'base'] = snapshot(*pair)
        except Exception as exc:
            errors.append(str(exc))
            raise
        return pair

    # Install the observer before the frozen script binds its imported function.
    # Keep the same artifact, LO image, render, seed and matched value/formula views.
    lib.xlsx_recalc = collect
    try:
        original = evaluate(CONTRACT / 'verify.py')
    finally:
        lib.xlsx_recalc = recalc
    if errors:
        raise RuntimeError('Cannot capture the original value/formula pair: ' + errors[0])
    if not outputs.get('base') and not original.get('scoring', {}).get('output_gate_failures'):
        raise RuntimeError('Missing workbook evidence from the frozen verifier')
    revised, trail = revise(task, original, outputs.get('base'), outputs.get('changed'))
    return original, revised, trail

def main():
    task = sys.argv[1]
    before, after, trail = words(task) if task in ('OFF-R-014', 'OFF-R-015') else sheets(task)
    if before.get('preflight_checks') != after.get('preflight_checks'):
        raise RuntimeError('Original and revised preflight disagree')
    print(json.dumps({'original':before, 'current':after, 'evidence':trail},ensure_ascii=False,allow_nan=False))
if __name__=='__main__':
    main()
