import importlib.util,json,contextlib,sys
task=json.load(open('/workspace/task.json',encoding='utf-8'))
with contextlib.redirect_stdout(sys.stderr):
 spec=importlib.util.spec_from_file_location('candidate_solver','/workspace/solver.py')
 module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
 result=module.solve(task)
sys.stdout.write(json.dumps(result,separators=(',',':'))+'\n')
