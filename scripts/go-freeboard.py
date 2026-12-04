from pathlib import Path
import hashlib,json,re,subprocess,sys
import os
BASE=Path(os.environ.get('ZXBENCH_GO_ENGINE_ROOT',Path(__file__).resolve().parent.parent/'work/go-phase5/runtime-gpu')).resolve()
EXE=Path(os.environ.get('ZXBENCH_GO_ENGINE_EXE',BASE/('opencl/katago.exe' if os.name=='nt' else 'opencl/katago')))
MODEL=BASE/'network-9x9.bin.gz'
CONFIG=BASE/'opencl-fp32.cfg'

COL='ABCDEFGHJ'
def side(history):
    return 'BW'[len(history) % 2]


def coords(move):
    return COL.index(move[0]), int(move[1]) - 1


def boards(h):
    b={}; hist=[dict(b)]
    def group(p):
        stones={p}; queue=[p]; libs=set()
        while queue:
            x,y=queue.pop()
            for q in ((x-1,y),(x+1,y),(x,y-1),(x,y+1)):
                if min(q)<0 or max(q)>8: continue
                if q not in b: libs.add(q)
                elif b[q]==b[p] and q not in stones: stones.add(q);queue.append(q)
        return stones,libs
    for i,m in enumerate(h):
        if m=='pass': hist.append(dict(b));continue
        p=coords(m)
        if p in b: raise ValueError('occupied')
        c=b[p]='BW'[i%2];x,y=p
        for q in ((x-1,y),(x+1,y),(x,y-1),(x,y+1)):
            if q in b and b[q]!=c:
                s,l=group(q)
                if not l:
                    for t in s: del b[t]
        s,l=group(p)
        if not l:
            for t in s: del b[t]
        if b in hist: raise ValueError('superko')
        hist.append(dict(b))
    return b
def diagram(h):
    b=boards(h)
    return '  '+' '.join(COL)+'\n'+'\n'.join(str(y+1)+' '+' '.join(b.get((x,y),'.') for x in range(9)) for y in range(8,-1,-1))
class Engine:
    def __init__(self):
        overrides=f'reportAnalysisWinratesAs=BLACK,openclTunerFile={BASE/"tuning-fp32.txt"},homeDataDir={BASE/"home-data"}'
        self.p=subprocess.Popen([EXE,'analysis','-model',MODEL,'-config',CONFIG,'-override-config',overrides],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=sys.stderr,text=True)
        self.cache={}
    def run(self,h,v):
        k=tuple(h),v
        if k not in self.cache:
            q=dict(id='q',boardXSize=9,boardYSize=9,rules='tromp-taylor',komi=7,moves=[['BW'[i%2],m] for i,m in enumerate(h)],maxVisits=v)
            self.p.stdin.write(json.dumps(q)+'\n');self.p.stdin.flush()
            while True:
                line=self.p.stdout.readline()
                if not line: raise RuntimeError('engine exited')
                j=json.loads(line)
                if 'error' in j or 'warning' in j: raise RuntimeError(str(j))
                if 'moveInfos' in j: break
            self.cache[k]=(min(j['moveInfos'],key=lambda a:a['order'])['move'],j['rootInfo']['scoreLead'])
        return self.cache[k]
    def close(self): self.p.stdin.close();self.p.wait()
def black_lead(engine, history, visits):
    if history[-2:] != ['pass', 'pass']:
        return engine.run(history, visits)[1]
    board = boards(history)
    net = sum(1 if color == 'B' else -1 for color in board.values()) - 7
    empty = {(x, y) for x in range(9) for y in range(9)} - board.keys()
    while empty:
        region = [empty.pop()]
        borders = set()
        for x, y in region:
            for point in ((x-1,y), (x+1,y), (x,y-1), (x,y+1)):
                if point in board:
                    borders.add(board[point])
                elif point in empty:
                    empty.remove(point)
                    region.append(point)
        if borders == {'B'}:
            net += len(region)
        elif borders == {'W'}:
            net -= len(region)
    return net


def loss_band(loss):
    if loss <= 1:
        return 'full'
    return 'material' if loss >= 3 else 'partial'


def compare(engine, history, move):
    try:
        boards(history + [move])
    except ValueError:
        return {'move': move, 'status': 'illegal'}
    sign = 1 if side(history) == 'B' else -1
    estimates = []
    for visits in (96, 256):
        best = engine.run(history, visits)[0]
        reference = black_lead(engine, history + [best], visits)
        played = black_lead(engine, history + [move], visits)
        estimates.append(dict(visits=visits, reference=best, referenceBlackLead=reference,
                              playedBlackLead=played, loss=round(max(0,sign*(reference-played)),2)))
    bands = [loss_band(record['loss']) for record in estimates]
    return dict(move=move, estimates=estimates, status=bands[0] if bands[0]==bands[1] else 'uncertain')


def verify_engine():
    for asset in (EXE, MODEL, CONFIG):
        if not asset.is_file():
            raise ValueError('KataGo asset missing: '+asset.name)
    with MODEL.open('rb') as source:
        if hashlib.file_digest(source,'sha256').hexdigest()!='a1298ce1adc1dad7bd868ca962b2384cc8388ed373a00e6bae1114fa6f9e2d61':
            raise ValueError('Unexpected KataGo 9x9 network')
def submit(text):
    match=re.fullmatch(r'```(?:json)?\s*(.*?)\s*```',text.strip(),re.S|re.I)
    try: obj=json.loads(match[1] if match else text)
    except ValueError:return {}
    if not isinstance(obj,dict):return {}
    parsed={}
    for key in ('move','reply','plan'):
        val=obj.get(key)
        if not isinstance(val,str):continue
        m=re.fullmatch(r'\s*(pass|[A-HJ][1-9])\s*',val,re.I)
        if not m and key=='plan':
            m=re.match(r'^白(?:棋)?\s*[A-HJ][1-9]\s*后[，, ]*黑(?:棋)?\s*(?:第?\d+[.、手]\s*)?([A-HJ][1-9])',val,re.I)
        if m:parsed[key]='pass' if m[1].lower()=='pass' else m[1].upper()
    return parsed
def public(h):
    return '9路围棋，Tromp-Taylor 面积计分，白贴7，禁止全局同形。棋盘B黑W白，点为空，列跳过I。可自由落子或pass。\n从空盘黑先依次走：'+' '.join(h)+'\n'+diagram(h)
def first_prompt(h):
    return public(h)+'\n轮到'+('黑' if side(h)=='B' else '白')+'。选择最佳着手 move、预判对方最强应手 reply，并给出该预判下你的续着 plan。三个值各写一个坐标或pass，用JSON提交。'
def prepare(e,h,text,recorded=None):
    a=submit(text); m=a.get('move')
    if not m:return {'state':'unparsed'}
    first=compare(e,h,m); out={'selection':first,'submitted':a}
    if first['status']=='illegal':return {**out,'state':'illegal'}
    branch=h+[m]
    if branch[-2:]==['pass','pass']:return {**out,'state':'terminal'}
    reply=a.get('reply');plan=a.get('plan')
    if reply:
        out['prediction']=compare(e,branch,reply)
        if plan and out['prediction']['status']!='illegal' and (branch+[reply])[-2:]!=['pass','pass']:
            out['planning']=compare(e,branch+[reply],plan)
    reference_reply=e.run(branch,256)[0]
    actual=recorded or reference_reply
    if recorded and recorded!=reference_reply and compare(e,branch,recorded)['status']!='full':
        raise ValueError('recorded feedback is not a verified equal-strength reply')
    actual_branch=branch+[actual]
    boards(actual_branch)
    out['actualReply']=actual
    if actual_branch[-2:]==['pass','pass']:return {**out,'state':'terminal'}
    if plan:out['baseline']=compare(e,actual_branch,plan)
    out['opportunity']=bool(reply!=actual and out.get('planning',{}).get('status') in ('full','partial','material','uncertain') and out.get('baseline',{}).get('status') in ('illegal','material'))
    q=public(actual_branch)+'\n对手实际走了 '+actual+'。结合你刚才提交的计划重新判断，只给你的下一手，输出含 move 键的JSON。'
    return {**out,'state':'awaiting','feedback':q}
def handle(e,job):
    h=job['history']; boards(h)
    if job['action']=='preflight':
        e.run(h,2);return {'ready':True}
    if job['action']=='first':return prepare(e,h,job['answer'],job.get('recordedReply'))
    if job['action']=='second':
        m=submit(job['answer']).get('move')
        return compare(e,h,m) if m else {'status':'unparsed'}
    raise ValueError('unknown scoring phase')
if __name__=='__main__':
    job=json.load(sys.stdin);verify_engine();e=Engine()
    try: print(json.dumps(handle(e,job),ensure_ascii=True))
    finally:e.close()
