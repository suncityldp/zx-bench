from pathlib import Path
import json
import sys

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def compare(a,b):
    return json.dumps(a,sort_keys=True,separators=(',',':'))==json.dumps(b,sort_keys=True,separators=(',',':'))

contract=read(sys.argv[1])
text=Path(sys.argv[2]).read_text(encoding='utf-8-sig').strip()
if text.startswith(('\x60\x60\x60json\n','\x60\x60\x60\n')) and text.endswith('\x60\x60\x60'):
    text=text[text.index('\n')+1:-3]
try: answer=json.loads(text)
except json.JSONDecodeError: answer=None
parsed=isinstance(answer,dict)
answer=answer if parsed else {}
outcomes={}
for fact,rule in contract['outcomes'].items():
    row=answer.get(rule['key'])
    if isinstance(row,dict) and rule['key']=='requestJoins' and isinstance(row.get('rows'),list):
        keyed=row['rows']
        if all(isinstance(x,dict) and type(x.get('record')) is str for x in keyed):
            row={**row,'rows':sorted(keyed,key=lambda r:r['record'])}
    outcomes[fact]=compare(row,rule['expected'])
score=sum(rule['weight'] for key,rule in contract['outcomes'].items() if outcomes[key])
res={'state':'normal_scored','score':score,'full':all(outcomes.values()),'parseSucceeded':parsed,
     'facts':outcomes,'perAnswerSemanticCertificateRequired':False}
Path(sys.argv[3]).write_text(json.dumps(res,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')

