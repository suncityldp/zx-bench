import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'python-case-batch'))
from program_batch import grade

def compare(item, result):
    expected = item['expected']
    if not isinstance(result, dict):
        return False, None
    incomplete = False
    for field, want in expected.items():
        value = result.get(field)
        if isinstance(want,list):
            if not isinstance(value,list) or not all(isinstance(v,str) for v in value):
                incomplete = True
                continue
            actual = set(value)
            truth = set(want)
            if actual != truth:
                return False, {'reason':'最优证据分配下的归属或可重试决策有误','field':field,
                               'unexpected':sorted(actual-truth)[:6],'missing':sorted(truth-actual)[:6]}
        elif isinstance(want,dict):
            if not isinstance(value,dict) or not all(isinstance(v,list) and all(isinstance(x,str) for x in v) for v in value.values()):
                incomplete = True
                continue
            for receipt, candidates in want.items():
                if receipt not in value:
                    incomplete = True
                    continue
                actual, truth = set(value[receipt]), set(candidates)
                if actual != truth:
                    return False, {'reason':'回执的关联被错误地纳入或排除于全局最优分配','receipt':receipt,
                                   'unexpected':sorted(actual-truth)[:6],'missing':sorted(truth-actual)[:6]}
            if value.keys() - want.keys():
                incomplete = True
        elif type(value) is not type(want):
            incomplete = True
        elif value != want:
            return False, {'reason':'回执重建的状态或最小总证据代价错误','field':field,'actual':value,'expected':want}
    return not incomplete, None

if __name__ == '__main__':
    grade(compare)
