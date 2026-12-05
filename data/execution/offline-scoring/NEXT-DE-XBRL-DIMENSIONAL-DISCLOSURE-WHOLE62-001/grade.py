from pathlib import Path
import json,subprocess,sys
answer,out=map(Path,sys.argv[1:])
raw=subprocess.check_output([sys.executable,'-I','-B','-X','utf8',str(Path(__file__).with_name('normal.py')),str(answer)])
value=json.loads(raw)
value['score']=value.get('score',value.get('totalScore'))
with out.open('x',encoding='utf8') as stream:json.dump(value,stream,ensure_ascii=False)
