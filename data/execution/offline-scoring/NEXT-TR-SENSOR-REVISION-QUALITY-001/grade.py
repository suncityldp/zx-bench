import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'python-case-batch'))
from program_batch import grade

def compare(item,result):
    if not isinstance(result,dict):
        return False,None
    truth=item['expected']
    policies=result.get('policies')
    if not isinstance(policies,list) or not all(x in ('together','separate') for x in policies):
        return False,None
    if set(policies)!=set(truth['policies']):
        return False,{'reason':'错误保留或排除了能同时解释全部签收账段的计价口径',
                      'reported':policies,'valid':truth['policies']}
    values=result.get('quotes')
    complete=isinstance(values,dict)
    if complete:
        for k,wanted in truth['quotes'].items():
            actual=values.get(k)
            if actual not in ('certified','possible','unsupported'):
                complete=False
            elif actual!=wanted:
                return False,{'reason':'把不同重建历史中的东西表报价拼成了不可签收的组合，或排除了可签收组合',
                  'quote':k,'submitted':actual,'required':wanted}
        complete=complete and values.keys()==truth['quotes'].keys()
    return complete and 'advance' in result and result['advance']==truth['advance'],None

if __name__=='__main__':
    grade(compare)
