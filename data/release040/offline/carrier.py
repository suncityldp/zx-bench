"""Single-source carrier for extension suites. Never concatenate, edit or select a best solution."""
import re
LANG={'CLI':{'sh','bash','shell','zsh','shellscript'},'CP':{'java'},'TD':{'sql','sqlite'},'PR':{'js','javascript','mjs'}}
MARK=re.compile(r'^[ \t]*([\x60]{3,}|~{3,})[ \t]*(.*?)[ \t]*$')
def extract(f,raw):
    if type(raw)!=str or not raw.strip() or len(raw.encode('utf8','replace'))>80000 or '\x00' in raw:return None,'invalid'
    lines=raw.splitlines(keepends=True)
    marks=[(n,m)for n,l in enumerate(lines)if (m:=MARK.fullmatch(l.rstrip('\r\n')))]
    if not marks:return raw,'raw'
    if len(marks)!=2:return None,'ambiguous'
    (i,start),(j,end)=marks
    label=start[2].lower()
    if start[1]!=end[1] or end[2] or (label and label not in LANG[f.split('-')[0]]):return None,'invalid fence'
    body=''.join(lines[i+1:j])
    if not body.strip():return None,'empty'
    wrapped=any(l.strip() for l in lines[:i]+lines[j+1:])
    return body,'with explanation' if wrapped else 'single block'
def evaluate(f,raw):
    from lab import execute
    code,carrier=extract(f,raw)
    if code is None:return dict(score=0,full=False,business=None,format=False,carrier=carrier,gradedInPrimary=False,checks=[])
    result=execute(f,code)
    return dict(result,carrier=carrier,business=result['full'],format=carrier!='with explanation')
