import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'python-case-batch-2a3486567e43'))
from importlib import import_module
from program_batch import grade
m=import_module('reference-A072-signed-clock-aliases')

def compare(test,output):
    if not isinstance(output,dict) or output.get('status') not in ('consistent','inconsistent'):
        return False,None
    expected=test['expected']
    if output['status']!=expected['status']:
        return False,{'reason':'给定记录不能在各设备上同时成立，或漏了真实可行的授时历史'}
    if expected['status']=='inconsistent':
        return True,None
    actual=output.get('claims')
    if isinstance(actual,dict):
        for key,wanted in expected['claims'].items():
            row=actual.get(key)
            if isinstance(row,dict) and row.get('status') in ('always','sometimes','never') and row['status']!=wanted['status']:
                return False,{'reason':'拼接了互不相容的授时版本，导致实际 SLA 履约分类错误',
                              'claim':key,'submitted':row,'required':wanted}
            if isinstance(row,dict) and isinstance(row.get('slack'),list) and len(row['slack'])==2 and all(
                    type(k) is int for k in row['slack']) and row['slack']!=wanted['slack']:
                return False,{'reason':'上报的极端延期时刻不能通过相容历史共同实现',
                              'claim':key,'submitted':row,'required':wanted}
    witness=output.get('witness')
    if not isinstance(witness,dict) or not all(type(v) is int for v in witness.values()):
        return False,None
    if not m.sound(test['input'],witness):
        return False,{'reason':'证书不能与原设备回执及全部传输约束同时匹配'}
    return actual==expected['claims'],None

if __name__=='__main__':
    grade(compare)

