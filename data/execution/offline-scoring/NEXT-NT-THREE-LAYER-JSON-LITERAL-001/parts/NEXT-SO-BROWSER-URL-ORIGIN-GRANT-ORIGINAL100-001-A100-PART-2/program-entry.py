import sys,json,importlib.util,contextlib
stream=sys.stdout
spec=importlib.util.spec_from_file_location('task_submission','/work/candidate.py')
module=importlib.util.module_from_spec(spec)
sys.modules['task_submission']=module
try:
 with contextlib.redirect_stdout(sys.stderr):
  spec.loader.exec_module(module)
  result=module.solve()
 record={'id':'R100','returned':result}
 wire=json.dumps(record,ensure_ascii=False,allow_nan=False)
except Exception as error:
 wire=json.dumps({'id':'R100','executionError':{'class':type(error).__name__,'message':str(error)}},ensure_ascii=False)
stream.write(wire+'\n');stream.flush()
