import json,sys,re
from pathlib import Path
root=Path(__file__).parent
def grade(answer):
    if isinstance(answer,dict) and isinstance(answer.get('mode'),list) and all(isinstance(c,str) for c in answer['mode']) and sorted(answer['mode'])==list('abcdefg'):
        answer=dict(answer,mode=''.join(answer['mode']))
    criteria=json.loads((root/'gold.json').read_text(encoding='utf8'));parts={}
    for c in criteria:
        supplied=isinstance(answer,dict) and c['key'] in answer
        val=json.dumps(answer[c['key']],sort_keys=True) if supplied else None
        ok=supplied and any(val==json.dumps(v,sort_keys=True) for v in c['options'])
        parts[c['key']]={'weight':c['weight'],'passed':ok}
    return {'score':sum(c['weight'] for c in parts.values() if c['passed']),'parts':parts,'core_solved':all(parts[c['key']]['passed'] for c in criteria if c['core'])}
