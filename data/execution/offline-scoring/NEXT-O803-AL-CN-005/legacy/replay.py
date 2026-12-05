from contextlib import ExitStack
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

class ReceiptLost(Exception):
    pass

# A/B 分别登记取消未发货行和申请拦截已发货行。
# move 移交已有补偿，join 接回，forget 标记当前持有的补偿已结案。
# handle 登记可吞掉 ReceiptLost 的回执观察者。
CASES=[
 ('O01','A B fail',False),
 ('O02','A B handle fail',False),
 ('O03','A handle B fail',False),
 ('O04','A move B fail',False),
 ('O05','A move join B fail',False),
 ('O06','A move B join handle fail',False),
 ('O07','A move B handle join fail',True),
 ('O08','A move B forget fail',False),
 ('O09','A move B forget fail',True),
 ('O10','A move B join forget fail',True),
 ('O11','A move B handle fail',True),
 ('O12','A B forget',False),
]

def finish(name, actions, release, root):
    lines={'A':'unshipped','B':'shipped','C':'canceled'}
    work={'C':'refund-paid'}
    archive=None
    delivery='acknowledged'

    def stage (stack, key, line, action, unconditional):
        prior=lines[key]
        lines[key]=line
        work[key]=action

        def restore():
            lines[key]=prior
            work.pop(key,None)

        def on_error(exc_type, exc, tb):
            if exc_type is ReceiptLost:
                restore()
            return False

        if unconditional:
            stack.callback(restore)
        else:
            stack.push(on_error)

    def seen(exc_type, exc, tb):
        return exc_type is ReceiptLost

    try:
        with ExitStack() as stack:
            for action in actions.split():
                if action=='A':
                    stage(stack,'A','canceled','refund-queued',True)
                elif action=='B':
                    stage(stack,'B','shipped','intercept-requested',False)
                elif action=='move':
                    archive=stack.pop_all()
                elif action=='join':
                    stack.enter_context(archive)
                elif action=='handle':
                    stack.push(seen)
                elif action=='forget':
                    stack.pop_all()
                elif action=='fail':
                    raise ReceiptLost(name)
    except ReceiptLost:
        delivery='receipt-lost'
    if release and archive is not None:
        archive.close()
    receipt=root/'order-recovery.json'
    receipt.write_text(json.dumps({'lines':lines,'work':work,'delivery':delivery}),encoding='utf-8')
    return {'id':name,**json.loads(receipt.read_text(encoding='utf-8'))}

decisions=[]
for name,actions,release in CASES:
    with TemporaryDirectory(dir='/dev/shm') as folder:
        decisions.append(finish(name,actions,release,Path(folder)))
print(json.dumps({'python':sys.version.split()[0],'decisions':decisions}))
