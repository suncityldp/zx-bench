import asyncio
from contextvars import ContextVar, copy_context
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

# 每案的列依次为：案号、替换旧行、旧结果先返回、先清空一轮、
# 撤回回执钩子、回执钩子用共享上下文、轮询任务用共享上下文、
# 先登记新回调、共享路由第二次写入。
CASES = [
    ('H01', False, True,  False, False, True,  False, True,  True),
    ('H02', False, True,  False, True,  False, True,  False, True),
    ('H03', False, False, False, True,  True,  False, False, True),
    ('H04', False, False, False, False, True,  True,  False, False),
    ('H05', False, False, False, False, False, True,  True,  True),
    ('H06', False, True,  True,  True,  True,  False, True,  True),
    ('H07', True,  True,  False, False, True,  True,  False, True),
    ('H08', True,  True,  True,  False, False, False, True,  False),
    ('H09', True,  False, False, True,  True,  False, False, True),
    ('H10', False, True,  False, False, False, True,  False, False),
    ('H11', False, False, False, False, True,  False, True,  True),
    ('H12', False, False, False, True,  False, True,  False, True),
]

async def replay(case, root):
    name, replace, early, drain, detach, shared_hook, shared_task, new_first, reroute = case
    channel = ContextVar('channel', default='old-chat')
    shared = copy_context()
    loop = asyncio.get_running_loop()
    failed = loop.create_future()
    jobs = {
        'main': {'enabled': True, 'tz': 'UTC', 'owner': 'me'},
        'copy': {'enabled': True, 'tz': 'Asia/Shanghai', 'owner': 'me'},
        'team': {'enabled': True, 'tz': 'Asia/Shanghai', 'owner': 'team'},
    }
    old_row = jobs['main']
    twin = jobs['copy']
    outbox = []

    def send(job, row, origin):
        if jobs.get(job) is row and row['enabled'] and not outbox:
            outbox.append({'job': job, 'channel': channel.get(), 'origin': origin})
            (root/'chat-outbox.json').write_text(json.dumps(outbox), encoding='utf-8')

    def receipt_hook(unused):
        send('main', old_row, 'receipt')

    async def watch():
        await failed
        send('main', old_row, 'watch')

    if not shared_task:
        failed.add_done_callback(receipt_hook, context=shared if shared_hook else None)
    watching = asyncio.create_task(watch(), context=shared if shared_task else None)
    await asyncio.sleep(0)
    if shared_task:
        failed.add_done_callback(receipt_hook, context=shared if shared_hook else None)

    if early:
        failed.set_result('fail')
        if drain:
            await asyncio.sleep(0)
    if detach:
        failed.remove_done_callback(receipt_hook)

    if replace:
        jobs['main'] = dict(old_row)
    jobs['main']['tz'] = 'Asia/Shanghai'
    twin['enabled'] = False
    channel.set('current-chat')
    shared.run(channel.set, 'current-chat')

    def arm_new():
        loop.call_soon(send, 'main', jobs['main'], 'new-schedule')

    if new_first:
        arm_new()
    if reroute:
        loop.call_soon(shared.run, channel.set, 'relay-chat')
    if not early:
        failed.set_result('fail')
    if not new_first:
        arm_new()

    await watching
    await asyncio.sleep(0)
    path = root/'chat-outbox.json'
    own = sorted(k for k, row in jobs.items() if row['owner'] == 'me' and row['enabled'])
    return {'id': name, 'ownedEnabled': own, 'timezone': jobs['main']['tz'],
            'notifications': json.loads(path.read_text(encoding='utf-8')) if path.is_file() else []}

reports = []
for case in CASES:
    with TemporaryDirectory(dir='/dev/shm') as folder:
        reports.append(asyncio.run(replay(case, Path(folder))))
print(json.dumps({'python': sys.version.split()[0], 'decisions': reports}))
