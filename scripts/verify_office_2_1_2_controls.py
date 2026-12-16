"""Exercise the 2.1.2 verifier directly in its frozen container."""
from pathlib import Path
import importlib.util
import json
import sys
import types
import openpyxl
root = Path('/review')
def get(case,name='relations'):
 p=root/'cases'/case/'private'/(name+'.py')
 spec=importlib.util.spec_from_file_location(name,p)
 m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
r=get('OFF-R-001')
t=get('OFF-R-001','review_lib')
tests={}
for owner,remark,key,expected in [
 ('发货班','正差收货班，负差发货班','明确责任并解释规则',True),
 ('收货班','正差收货班，负差发货班','明确责任写反',False),
 ('','正差收货班，负差发货班','只给规则未分配',False),
 ('发货班','甲库由收货班追查','明确责任互相矛盾',False)]:
 b=openpyxl.Workbook();b.active.append(['甲库',owner,remark]);tests[key]=r.owner(b,'甲库','发货班')==expected
for value,formula,key,expected in [
 ('唯一在途（甲发乙未签收） 4','=B2-C2','在途动态标签',True),
 ('在途 4','在途 4','在途静态值',False),
 ('在途 40','=B2-C2','在途数值错位',False),
 ('在途 4 已签收 2','=B2-C2','在途多值干扰',False)]:
 b=openpyxl.Workbook();f=openpyxl.Workbook();b.active.append(['合计',value]);f.active.append(['合计',formula])
 tests[key]=t.xlsx_has_value_in_row(b,['在途','合计','总计'],4,require_formula_wb=f)==expected
m=get('OFF-E-007')
mat=root/'cases/OFF-E-007/public'
b=openpyxl.load_workbook(mat/'对账明细与税率表.xlsx',data_only=True)
lines=[];credits=[]
for sheet,out,k in [('本期开票明细',lines,8),('红字冲减贷项单',credits,4)]:
 for vals in b[sheet].iter_rows(min_row=2,values_only=True):
  if not vals[0]:continue
  fields=list(map(str,vals[:k+1 if k==8 else 6]));fields[k]=str(round(float(vals[k])*100,4))+'%';out.append(fields)
summary=[x[:3]+x[4:] for x in credits]
class Page:
 def __init__(self,rows):self.rows=rows
 def extract_tables(self):return [self.rows]
class Doc:
 def __enter__(self):return self
 def __exit__(self,*_):pass
sys.modules['pdfplumber']=types.SimpleNamespace(open=lambda p:Doc())
wrong=[x[:] for x in summary];wrong[0][-1]='-100'
wrong_reason=[x[:] for x in credits];wrong_reason[0][3]='原因错误'
assert len(lines)==36 and len(credits)==3
for front,detail,key,expected in [
 (summary,lines+credits,'首页摘要与完整附表',True),
 (credits,lines,'首页六列与明细',True),
 (summary,lines,'贷项原因缺失',False),
 (wrong,lines+credits,'首页金额与明细矛盾',False),
 (summary,lines+wrong_reason,'附表原因错误',False),
 (summary,lines+credits[:-1],'贷项附表不完整',False),
 ([],lines+credits,'缺少首页冲减表',False),
 (credits,lines[:-1]+lines[:1],'正向明细重复',False)]:
 Doc.pages=[Page(front),Page(detail)];tests[key]=m.invoice_rows('mock',mat)==expected

assert all(tests.values()),[k for k,v in tests.items() if not v]
print(json.dumps(tests,ensure_ascii=False,indent=2))
