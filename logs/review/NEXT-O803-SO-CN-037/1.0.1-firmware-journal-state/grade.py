import hashlib
import json
import re
import subprocess,base64,os,shutil
import sys
from html import unescape, escape
from pathlib import Path
from urllib.parse import unquote

contract_path,answer_path,output=map(Path,sys.argv[1:])
contract=json.loads(contract_path.read_text('utf8'))
answer=answer_path.read_text('utf-8-sig').strip()
fence=re.fullmatch(r'\x60\x60\x60(?:mermaid)?[^\S\n]*\n([\s\S]+?)\n\x60\x60\x60',answer,re.IGNORECASE)
source=fence[1].strip() if fence else answer
runtime=contract['syntaxRuntime']
bundle=Path(runtime['path']).resolve()
if hashlib.sha256(bundle.read_bytes()).hexdigest()!=runtime['sha256']:
    raise ValueError('Mermaid parser asset has changed')
artifact=output.parent/(output.stem+'-mermaid-ast')
artifact.mkdir(parents=True,exist_ok=False)
page=artifact/'parse.html'
payload=json.dumps(source,ensure_ascii=True).replace('<',r'\u003c')
script = r"""
(async () => {
    try {
        mermaid.initialize({startOnLoad:false,securityLevel:'strict',suppressErrorRendering:true});
        const diagram = await mermaid.mermaidAPI.getDiagramFromText(DIAGRAM);
        const root=diagram.db.getRootDocV2();
        document.body.dataset.zxState = encodeURIComponent(JSON.stringify({parsed:true,root,version:diagram.db.version}));
    } catch(error) {
        document.body.dataset.zxState = encodeURIComponent(JSON.stringify({parsed:false,error:String(error.message||error).slice(0,300)}));
    }
})();
""".replace('DIAGRAM',payload)
parser=bundle.read_text('utf8').replace('</script',r'<\/script')
def script_hash(body):
    return "'sha256-"+base64.b64encode(hashlib.sha256(body.encode()).digest()).decode()+"'"
policy="default-src 'none'; script-src "+script_hash(parser)+" "+script_hash(script)
page.write_text('<!doctype html><meta charset=utf-8><meta http-equiv="Content-Security-Policy" content="'+escape(policy,quote=True)+'"><body><script>'+parser+'</script><script>'+script+'</script></body>',encoding='utf8',newline='\n')
paths=[os.environ.get('ZXBENCH_CHROMIUM'),shutil.which('chromium'),shutil.which('google-chrome'),shutil.which('chrome'),str(Path(os.environ.get('ProgramFiles',''))/'Google/Chrome/Application/chrome.exe'),str(Path(os.environ.get('ProgramFiles(x86)',''))/'Microsoft/Edge/Application/msedge.exe'),'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
browser=next((p for p in paths if p and Path(p).is_file()),None)
if browser is None:raise FileNotFoundError('Install Chromium or set ZXBENCH_CHROMIUM')
child=subprocess.run([browser,'--headless=new','--disable-gpu','--disable-extensions',
    '--disable-background-networking','--disable-component-update','--host-resolver-rules=MAP * 0.0.0.0',
    '--no-first-run','--no-default-browser-check',
    '--user-data-dir='+str(artifact/'profile'),'--virtual-time-budget=12000','--dump-dom',page.as_uri()],
    capture_output=True,text=True,encoding='utf8',errors='replace',timeout=55000)
match=re.search(r'data-zx-state="([^"]*)"',child.stdout)
parsed=json.loads(unquote(unescape(match[1]))) if child.returncode==0 and match else dict(parsed=False,error='Local parser did not return a document result')
with (artifact/'parse-summary.json').open('x',encoding='utf8') as file:
    json.dump(parsed,file,ensure_ascii=False,indent=2)
    file.write('\n')


expected = {
    'NEW': ('Idle', 'Downloading', 5), 'D_TMP': ('Downloading', 'Downloading', 4),
    'D_OK': ('Downloading', 'Verifying', 4), 'V_OK': ('Verifying', 'Writing', 3),
    'V_FAIL': ('Verifying', 'Failed', 2),
    'W_OK': ('Writing', 'TrialBoot', 7), 'H_OK': ('TrialBoot', 'Committing', 9),
    'C_OK': ('Committing', 'Success', 8),
    'W_FAIL': ('Writing', 'Rollback', 6), 'H_FAIL': ('TrialBoot', 'Rollback', 6),
    'C_FAIL': ('Committing', 'Rollback', 6),
    'B10': ('Idle', 'Writing', 5), 'B20': ('Idle', 'TrialBoot', 5),
    'B30': ('Idle', 'Committing', 5), 'B40': ('Idle', 'Rollback', 5),
    'R_WAIT': ('Rollback', 'Rollback', 4), 'R_OK': ('Rollback', 'Failed', 6),
}
top = {'Idle','Downloading','Verifying','Installing','Rollback','Success','Failed'}
children = {'Writing','TrialBoot','Committing'}
event_pattern = re.compile(r'(?<![A-Z0-9_])(?:'+ '|'.join(expected)+r')(?![A-Z0-9_])')


def endpoint(node):
    if 'start' in node:
        return '<start>' if node['start'] else '<end>'
    return node['id']


def statements(body):
    for entry in body:
        if isinstance(entry,str):
            yield ('state', entry, None)
            continue
        match entry['stmt']:
            case 'relation':
                yield ('edge', endpoint(entry['state1']), endpoint(entry['state2']), entry.get('description', ''))
            case 'state':
                yield ('state', entry['id'], entry.get('doc'))


result = dict(sourceId=contract['sourceId'],sourceVersion=contract['sourceVersion'],state='carrier_unknown',
              score=None,businessScore=None,businessFull=None,formatWeight=5)
if not parsed['parsed']:
    result.update(parseSucceeded=False,errorCategory='mermaid_state_carrier_unknown',error=parsed['error'])
else:
    root = list(statements(parsed['root']['doc']))
    composites = [s for s in root if s[0]=='state' and s[2] is not None]
    inner = [item for _,name,body in composites if name=='Installing' for item in statements(body)]
    nested = {node for e in inner for node in (e[1:3] if e[0]=='edge' else e[1:2]) if not node.startswith('<')}
    edges = [(scope,a,b,label) for scope,body in [('root',root),('Installing',inner)]
             for kind,a,b,label in (item for item in body if item[0]=='edge')]
    root_names = {node for e in root for node in (e[1:3] if e[0]=='edge' else e[1:2]) if not node.startswith('<')}
    physical = len(composites)==1 and composites[0][1]=='Installing' and nested==children and root_names-children==top and all(e[0]!='state' or e[2] is None for e in inner)
    defaults = {b for scope,a,b,label in edges if scope=='Installing' and a=='<start>' and not event_pattern.search(label)}
    observed = {k:set() for k in expected}
    untriggered = set()
    mislabeled = []
    for scope,a,b,label in edges:
        events = set(event_pattern.findall(label))
        if (events or label.strip()) and not re.search(r'[\u3400-\u9fff]',label):
            mislabeled.append([a,b,label])
        if not events:
            untriggered.add((scope,a,b))
            continue
        for event in events:
            actual_destination = 'Writing' if b=='Installing' and defaults=={'Writing'} else b
            observed[event].add((a,actual_destination))
    anchors = {('root','<start>','Idle'),('root','Success','<end>'),('root','Failed','<end>')}
    allowed = anchors | {('Installing','<start>','Writing')}
    checks=[]
    def check(target,weight,actual,wanted,passed):
        checks.append(dict(target=target,weight=weight,actual=actual,expected=wanted,passed=passed))
    for event,(a,b,weight) in expected.items():
        actual=observed[event]
        check(event,weight,sorted(actual),[(a,b)],actual=={(a,b)})
    check('installing_composite_and_round_boundary',5,
          dict(composites=[s[1] for s in composites],nested=sorted(nested),untriggered=sorted(untriggered)),
          dict(composite='Installing',states=sorted(children),anchors=sorted(anchors)),
          physical and anchors<=untriggered<=allowed)
    score=sum(c['weight'] for c in checks if c['passed'])
    assert sum(c['weight'] for c in checks)==95
    check('native_mermaid_syntax',3,parsed['version'],2,parsed['version']==2)
    check('chinese_transition_conditions',2,mislabeled,[],not mislabeled)
    result.update(state='normal_scored',score=score+sum(c['weight'] for c in checks[-2:] if c['passed']),
                  businessScore=100*score/95,businessFull=score==95,parseSucceeded=True,cases=checks,
                  formatOnlyNonFull=score==95 and not all(c['passed'] for c in checks[-2:]))

with output.open('x',encoding='utf8') as file:
    json.dump(result,file,ensure_ascii=False,indent=2)
    file.write('\n')
print(json.dumps({k:result[k] for k in ('state','score','businessScore','businessFull')},ensure_ascii=False))
