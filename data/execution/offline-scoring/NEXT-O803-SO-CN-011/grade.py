import csv
import io
import json
import re
import sys
from decimal import Decimal,InvalidOperation
from pathlib import Path

contract_path,answer_path,output_path=map(Path,sys.argv[1:]);k=json.loads(contract_path.read_text('utf-8'))
raw=answer_path.read_text('utf-8-sig').strip()
blocks=re.findall(r'(?m)^```(?:csv)?[ \t]*\r?\n(.*?)\r?\n```[ \t]*$',raw,re.S|re.I)
if len(blocks)==1:raw=blocks[0]
out=dict(sourceId=k['sourceId'],sourceVersion=k['sourceVersion'],state='carrier_unknown',score=None,businessScore=None,businessFull=None,formatWeight=0,proofWeight=0)
try:
    decoded=list(csv.reader(io.StringIO(raw,newline=''),strict=True))
    if not decoded or set(decoded[0])!=set(k['headers']) or len(decoded[0])!=len(k['headers']):raise ValueError('required catalog columns not decoded')
    columns=decoded[0];records=[dict(zip(columns,r)) for r in decoded[1:] if r]
    if any(len(r)!=len(columns) for r in decoded[1:] if r):raise ValueError('inconsistent CSV row width')
    indexed={}
    for r in records:indexed.setdefault(r['SKU'],[]).append(r)
    cases=[dict(target='exported_product_membership',weight=k['weights']['productMembership'],passed=set(indexed)=={r[0] for r in k['expected']} and all(len(v)==1 for v in indexed.values()),actualSKUs=[r['SKU'] for r in records])]
    for expected in k['expected']:
        sku=expected[0];row=indexed[sku][0] if sku in indexed and len(indexed[sku])==1 else None
        for name,wanted in zip(k['headers'][1:],expected[1:]):
            got=row[name] if row is not None else None
            if got is None:passed=False
            elif name=='价格':
                try:passed=Decimal(got)==Decimal(wanted)
                except InvalidOperation:passed=False
            elif name=='标签':passed={t.strip() for t in got.split(';')}=={t.strip() for t in wanted.split(';')}
            else:passed=got.replace('\r\n','\n').replace('\r','\n')==wanted
            cases.append(dict(target=sku+'.'+name,weight=k['weights']['eachProductField'],passed=passed,actual=got,expected=wanted))
    score=sum(c['weight'] for c in cases if c['passed'])
    out.update(state='normal_scored',score=score,businessScore=score,businessFull=score==100,parseSucceeded=True,cases=cases,decodedRows=records,formatOnlyNonFull=False,formatIssues=[],interpretation='Single native reader-snapshot product export. Semantic CSV decoding, record/column order and quoting0; numeric-equivalent prices and unordered semicolon tags accepted. Membership4 plus each of24 product fields4. Root must bind a substantive wrong snapshot/transaction/product conclusion to the complete answer and native transcript; pure arithmetic, transcription, serialization or carrier unknown cannot automatically admit DeepSeek.')
except (csv.Error,ValueError,TypeError,KeyError) as e:out.update(parseSucceeded=False,errorCategory='catalog_csv_carrier_unknown',error=str(e))
output_path.parent.mkdir(parents=True,exist_ok=True)
with output_path.open('x',encoding='utf-8') as f:f.write(json.dumps(out,ensure_ascii=False,indent=2)+'\n')
print(json.dumps(dict(state=out['state'],score=out['score'],businessScore=out['businessScore'],businessFull=out['businessFull'])))
