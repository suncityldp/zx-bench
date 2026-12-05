import json,sys,re
from pathlib import Path
root=Path(__file__).parent
def grade(answer):
    if isinstance(answer,dict) and answer.get('pairs') is None:
        notes=' '.join(v for k,v in answer.items() if isinstance(v,str))
        candidates=re.findall(r'\[\s*(\d+)\s*[,，]\s*(\d+)\s*\]\s*是(?:一个)?可行方案',notes)
        if len(candidates)==1:answer=dict(answer,pairs=[sorted(map(int,candidates[0]))])
    criteria=json.loads((root/'gold.json').read_text(encoding='utf8'));parts={}
    for c in criteria:
        supplied=isinstance(answer,dict) and c['key'] in answer
        val=json.dumps(answer[c['key']],sort_keys=True) if supplied else None
        ok=supplied and any(val==json.dumps(v,sort_keys=True) for v in c['options'])
        parts[c['key']]={'weight':c['weight'],'passed':ok}
    return {'score':sum(c['weight'] for c in parts.values() if c['passed']),'parts':parts,'core_solved':all(parts[c['key']]['passed'] for c in criteria if c['core'])}
