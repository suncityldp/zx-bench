import asyncio as _Async
import decimal as _D
import json as _Json
from pathlib import Path as _Path
import sys as _Sys
from tempfile import TemporaryDirectory as _Temp


def _observed_context(ctx):
    return {"precision":ctx.prec,"rounding":ctx.rounding,"emin":ctx.Emin,"emax":ctx.Emax,
            "capitals":ctx.capitals,"clamp":ctx.clamp,
            "flags":sorted(signal.__name__ for signal,enabled in ctx.flags.items() if enabled),
            "traps":sorted(signal.__name__ for signal,enabled in ctx.traps.items() if enabled)}


async def _exercise(data,destination):
    high,low = data["keys"]
    outer = _D.Context(prec=12,rounding=_D.ROUND_HALF_EVEN,Emin=-100,Emax=100,traps=[_D.DivisionByZero])
    outer.flags[_D.Overflow] = True
    _D.setcontext(outer)
    initial = _observed_context(outer)
    quote_tasks,confirm_tasks = {},{}
    quote_inputs,quote_outputs,confirm_inputs,confirm_outputs = {},{},{},{}
    correlations = {}
    all_quoted = _Async.Event()
    phase_one_ready, phase_two_ready = _Async.Event(), _Async.Event()
    confirmations_started, high_confirmed = _Async.Event(), _Async.Event()
    quote_called = dict.fromkeys(data["keys"],0)
    confirm_called = dict.fromkeys(data["keys"],0)

    async def quote_high():
        quote_called[high] += 1
        quote_tasks[high] = _Async.current_task()
        context = _D.getcontext()
        quote_inputs[high] = _observed_context(context)
        context.prec = 4
        context.rounding = _D.ROUND_DOWN
        context.clear_flags()
        context.traps[_D.DivisionByZero] = False
        _D.Decimal(1) / _D.Decimal(3)
        phase_one_ready.set()
        await phase_two_ready.wait()
        value = str(+_D.Decimal(data["raw"][high]))
        quote_outputs[high] = {"value":value,"context":_observed_context(_D.getcontext())}
        if len(quote_outputs) == len(data["keys"]):
            all_quoted.set()
        return value

    async def quote_low():
        quote_called[low] += 1
        quote_tasks[low] = _Async.current_task()
        await phase_one_ready.wait()
        current = _D.getcontext()
        quote_inputs[low] = _observed_context(current)
        current.prec = 3
        current.rounding = _D.ROUND_UP
        current.clear_flags()
        current.traps[_D.DivisionByZero] = True
        replacement = current.copy()
        replacement.prec = 5
        replacement.rounding = _D.ROUND_HALF_EVEN
        replacement.Emin = -12
        replacement.Emax = 20
        replacement.clamp = 1
        replacement.capitals = 0
        _D.setcontext(replacement)
        value = str(+_D.Decimal(data["raw"][low]))
        quote_outputs[low] = {"value":value,"context":_observed_context(_D.getcontext())}
        if len(quote_outputs) == len(data["keys"]):
            all_quoted.set()
        phase_two_ready.set()
        return value

    def confirm(key):
        async def verify(value):
            confirm_called[key] += 1
            confirm_tasks[key] = _Async.current_task()
            correlations[key] = {"allQuotesCompleted":all_quoted.is_set(),"quoteValue":value}
            confirm_inputs[key] = _observed_context(_D.getcontext())
            if len(confirm_inputs) == len(data["keys"]):
                confirmations_started.set()
            await confirmations_started.wait()
            if key == low:
                await high_confirmed.wait()
            result = str(_D.Decimal(value) + _D.Decimal(data["adjustment"][key]))
            confirm_outputs[key] = {"amount":result,"context":_observed_context(_D.getcontext())}
            if key == high:
                high_confirmed.set()
            return confirm_outputs[key]["amount"]
        return verify

    orders = {high:(quote_high,confirm(high)),low:(quote_low,confirm(low))}
    original = orders.copy()
    failed = None
    try:
        await _Async.wait_for(amend_orders(orders,destination),timeout=1.2)
    except Exception as error:
        failed = type(error).__name__
    try:
        ledger = _Json.loads(destination.read_bytes())
    except (OSError, ValueError):
        ledger = None
    actual = {key:{"quote":quote_outputs[key]["value"],"confirmed":confirm_outputs[key]["amount"]}
              for key in quote_outputs.keys() & confirm_outputs.keys()}
    return {
        "runtime":{"python":_Sys.version.split()[0],"contextvars":_D.HAVE_CONTEXTVAR},
        "quoteCalled":quote_called,"confirmCalled":confirm_called,
        "separateTasks":len(set((*quote_tasks.values(),*confirm_tasks.values())))==4,
        "allQuotesBeforeConfirms":len(correlations)==2 and all(info["allQuotesCompleted"] for info in correlations.values()),
        "quoteValuesDelivered":all(correlations.get(key,{}).get("quoteValue")==quote_outputs.get(key,{}).get("value")
                                  for key in data["keys"]),
        "outerSameObject":_D.getcontext() is outer,"outerUnchanged":_observed_context(outer)==initial,
        "orderInputUnchanged":orders==original,"failed":failed,
        "quoteInputs":quote_inputs,"quoteOutputs":quote_outputs,
        "confirmInputs":confirm_inputs,"confirmOutputs":confirm_outputs,
        "ledger":ledger,"ledgerMatchesActual":ledger==actual,
    }


def reopen_order_handoff(data):
    with _Temp() as directory:
        return _Async.run(_exercise(data,_Path(directory,"ledger.json")))
