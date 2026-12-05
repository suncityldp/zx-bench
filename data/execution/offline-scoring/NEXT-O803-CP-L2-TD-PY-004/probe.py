import asyncio


async def observe_cohort(index):
    a = Accumulator()
    a.add(10)
    if index == 1:
        finished = asyncio.Event()
        async def first():
            before = a.values()
            await finished.wait()
            a.add(4)
            with a.scope(commit=False):
                a.add(100)
            a.add(4)
            return ["first", before]
        async def second():
            before = a.values()
            a.add(9)
            finished.set()
            return ["second", before]
        receipt = await a.reconcile(job for job in (first, second))
        return dict(receipt=receipt, current=a.values(), total=a.total(), empty=await a.reconcile([]))

    if index in (2, 3):
        started = asyncio.Event()
        release = asyncio.Event()
        cleanup = []
        problem = LookupError("entry was rejected")
        async def waiting():
            a.add(30)
            started.set()
            try:
                await release.wait()
            finally:
                await asyncio.sleep(0)
                a.add(89)
                cleanup.append(a.values())
        async def failing():
            await started.wait()
            if index == 2:
                raise problem
            raise asyncio.CancelledError("branch withdrew")
        try:
            receipt = await a.reconcile([waiting, failing])
            reason = ["returned", receipt]
        except asyncio.CancelledError as error:
            reason = ["cancelled", str(error)]
        except LookupError as error:
            reason = ["failed", error is problem]
        observed = dict(reason=reason, oldDone=list(cleanup), published=a.values())
        release.set()
        return observed

    if index == 4:
        active = asyncio.Event()
        cleanup_started = asyncio.Event()
        cleanup_may_finish = asyncio.Event()
        cleaned = []
        never = asyncio.Event()
        async def waiting():
            active.set()
            try:
                await never.wait()
            finally:
                cleanup_started.set()
                await cleanup_may_finish.wait()
                a.add(7)
                cleaned.append(a.values())
        async def caller():
            a.add(3)
            try:
                await a.reconcile([waiting])
            except asyncio.CancelledError as error:
                return [str(error), a.values()]
            return ["unexpected success", a.values()]
        work = asyncio.create_task(caller())
        await active.wait()
        work.cancel("operator withdrew")
        await cleanup_started.wait()
        work.cancel("later notice")
        await asyncio.sleep(0)
        cleanup_may_finish.set()
        return dict(reason=await work, cleaned=cleaned, root=a.values())

    if index == 5:
        another = Accumulator()
        another.add(81)
        async def inner():
            a.add(3)
            another.add(99)
            return "child"
        async def nested():
            a.add(4)
            result = await a.reconcile([inner])
            a.add(6)
            return result
        async def only():
            a.add(12)
            return "sibling"
        with a.scope(commit=False):
            a.add(2)
            receipt = await a.reconcile([nested, only])
            inside = a.values()
        return dict(receipt=receipt, inside=inside, origin=a.values(), unaffected=another.values())


def zxObserveAccumulator(index):
    async def bounded():
        return await asyncio.wait_for(observe_cohort(index), timeout=2)
    return asyncio.run(bounded())
