import asyncio
from decimal import getcontext, localcontext
import json


def persist(destination, keys, quoted, confirmed):
    ledger = {key:{"quote":quote,"confirmed":confirmation}
              for key,quote,confirmation in zip(keys,quoted,confirmed)}
    destination.write_text(json.dumps(ledger),encoding="utf-8")


async def amend_orders(orders, destination):
    pairs = list(orders.values())
    with localcontext():
        issued = await asyncio.gather(*(quote() for quote,_ in pairs))
        confirmed = await asyncio.gather(*(pair[1](value) for pair,value in zip(pairs,issued)))
    persist(destination,orders,issued,confirmed)
