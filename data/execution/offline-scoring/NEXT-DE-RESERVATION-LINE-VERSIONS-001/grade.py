import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'python-case-batch-2a3486567e43'))
from importlib import import_module
from program_batch import grade
r=import_module('reference-A066-physical-staging-cuts')

def compare(test,actual):
    if not isinstance(actual,dict) or actual.get('status') not in ('consistent','inconsistent'):
        return False,None
    wanted=test['expected']
    if wanted['status']!=actual['status']:
        return False,{'reason':'把不能实际完成的库位调拨当成已签可行历史，或漏了真实可达历史'}
    if 'witness' not in wanted:
        return True,None
    output=actual.get('orders')
    if isinstance(output,dict):
        for name,verdict in wanted['orders'].items():
            outcome=output.get(name)
            if outcome in ('always','sometimes','never') and outcome!=verdict:
                return False,{'reason':'客户订单用到了同一次实际调拨不可能同时得到的可用仓位',
                              'order':name,'actual':outcome,'required':verdict}
    w=actual.get('witness')
    if not isinstance(w,list) or not all(isinstance(layer,list) and all(isinstance(k,str) for k in layer) for layer in w):
        return False,None
    if not r.certificate(test['input'],w):
        return False,{'reason':'实际见证的某一步超出当时仓容、未等前置签收，或不符合指定时点的回执读数','witness':w}
    return output==wanted['orders'],None

if __name__=='__main__':
    grade(compare)

