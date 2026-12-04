"""Versioned, read-only artifact assessment. Formula semantics != native Excel verification."""
import argparse, ast, copy, hashlib, json, re
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path
import openpyxl

VERSION = 'office-artifact-review-0.9'
ROOT = Path(__file__).resolve().parents[1]

def layout_oracle(oracle):
    """Reviewed equivalents only; preserve the frozen oracle and all value rules."""
    resolved=copy.deepcopy(oracle)
    if oracle.get('contract')=='OFF-DEV-01-snapshot-dev2':
        additions={'订单数':['订单数（采购订单）','订单数(采购订单)'],
                   '入库记录数':['入库记录条数','入库记录数（入库单）','入库记录数(入库单)'],
                   '数量差额':['数量差额(订单-入库)'],
                   '金额差额':['金额差额(订单-入库)']}
        for field,aliases in additions.items():
            current=resolved.setdefault('aliases',{}).setdefault(field,[])
            current.extend(alias for alias in aliases if alias not in current)
    elif oracle.get('contract')=='OFF-DEV-03-snapshot-dev2':
        fields={field for rows in oracle['tables'].values() for row in rows for field in row}
        for field in fields:
            period=re.fullmatch(r'(.+)_(25Q1|25Q4|26Q1)',field)
            if period:
                metric,quarter=period.groups()
                role='本期' if quarter=='26Q1' else '基期'
                aliases=[f'{metric}（{role}{quarter}）',f'{metric}({role}{quarter})']
            elif field=='佣金率变化_百分点':
                aliases=['佣金率变化（百分点）','佣金率变化(百分点)']
            else:continue
            current=resolved.setdefault('aliases',{}).setdefault(field,[])
            current.extend(alias for alias in aliases if alias not in current)
        optional=resolved.setdefault('optionalTableRows',{})
        for name,rows in oracle['tables'].items():
            if not rows:continue
            key=list(rows[0])[0]
            totals={field:float(sum(number(row[field]) for row in rows))
                    for field in rows[0] if field!=key and not field.startswith('佣金率')}
            if name=='结算比较':
                rates={}
                for quarter in ['25Q4','26Q1']:
                    gmv=sum(number(row['GMV_'+quarter]) for row in rows)
                    rates[quarter]=(sum(number(row['GMV_'+quarter])*number(row['佣金率_'+quarter]) for row in rows)/gmv) if gmv else None
                    totals['佣金率_'+quarter]=float(rates[quarter]) if rates[quarter] is not None else '不适用'
                totals['佣金率变化_百分点']=float((rates['26Q1']-rates['25Q4'])*100) if all(v is not None for v in rates.values()) else '不适用'
            optional[name]={'合计':totals}
    return resolved

def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
def norm(value):
    value=re.sub(r'[（(](?:元|张|笔|条)[）)]\s*$', '', str(value or ''))
    return re.sub(r'\s+', '', value).lower()
def number(value):
    if value is None or isinstance(value,bool): raise ValueError('Not a number')
    result=Decimal(str(value).replace(',','').strip())
    if not result.is_finite(): raise ValueError('Not finite')
    return result
def iso(value):
    if isinstance(value,(datetime,date)):return value.strftime('%Y-%m-%d')
    for fmt in ['%Y-%m-%d','%Y/%m/%d','%Y%m%d','%Y.%m.%d']:
        try:return datetime.strptime(str(value).strip(),fmt).strftime('%Y-%m-%d')
        except ValueError:pass
    raise ValueError('Unrecognized full date')

class FormulaReview:
    """Deliberately bounded evaluator. No eval, external access, macros, or saving."""
    def __init__(self, workbook):self.workbook=workbook; self.values={}; self.active=set()
    def value(self,sheet,address):
        key=(sheet,address)
        if key in self.values:return self.values[key]
        if key in self.active:raise ValueError('Circular formula')
        cell=self.workbook[sheet][address]
        if cell.data_type!='f':return cell.value
        self.active.add(key)
        try: result=self.compute(sheet,cell.value)
        finally:self.active.remove(key)
        self.values[key]=result
        return result
    def compute(self,sheet,formula):
        count=re.fullmatch(r"=COUNTA\((?:'((?:[^']|'')+)'|([\w.]+))!([$A-Z]+[$0-9]+):([$A-Z]+[$0-9]+)\)",formula,re.I)
        if count:
            quoted,plain,start,end=count.groups()
            target=quoted.replace("''", "'") if quoted is not None else plain
            if target not in self.workbook.sheetnames:raise ValueError('Unknown sheet')
            # Validate dimensions before worksheet slicing allocates empty cells.
            left,top,right,bottom=openpyxl.utils.range_boundaries(f'{start}:{end}')
            if (None in (left,top,right,bottom) or not (1<=left<=right<=16384) or
                not (1<=top<=bottom<=1048576)):
                raise ValueError('Invalid Excel range; requires native engine evidence')
            if (right-left+1)*(bottom-top+1)>100000:
                raise ValueError('Range too large; requires native engine evidence')
            cells=(c for row in self.workbook[target].iter_rows(min_col=left,max_col=right,min_row=top,max_row=bottom) for c in row)
            # COUNTA includes formulas that return empty string, unlike empty physical cells.
            return sum(c.value is not None for c in cells)
        if not formula.startswith('='):raise ValueError('Not formula')
        expression=formula[1:]
        references={}
        def replace(m):
            name=f'cell{len(references)}'; references[name]=m.group(0).replace('$','');return name
        expression=re.sub(r'\$?[A-Z]{1,3}\$?[1-9][0-9]*',replace,expression)
        tree=ast.parse(expression,mode='eval')
        def calculate(n):
            if isinstance(n,ast.Expression):return calculate(n.body)
            if isinstance(n,ast.Constant) and type(n.value) in (int,float):return number(n.value)
            if isinstance(n,ast.Name) and n.id in references:return number(self.value(sheet,references[n.id]))
            if isinstance(n,ast.UnaryOp) and isinstance(n.op,(ast.UAdd,ast.USub)):
                v=calculate(n.operand);return -v if isinstance(n.op,ast.USub) else v
            if isinstance(n,ast.BinOp):
                a,b=calculate(n.left),calculate(n.right)
                if isinstance(n.op,ast.Add):return a+b
                if isinstance(n.op,ast.Sub):return a-b
                if isinstance(n.op,ast.Mult):return a*b
                if isinstance(n.op,ast.Div):return a/b
            raise ValueError('Unsupported formula; requires native engine evidence')
        return calculate(tree)

def compare(actual,expected,kind,tolerance):
    if kind=='date':return iso(actual)==iso(expected)
    if kind=='text':return str(actual).strip()==str(expected).strip()
    if isinstance(expected,str) and expected=='不适用':return str(actual).strip() in ['不适用','N/A','n.a.']
    if isinstance(actual,str) and actual.strip().endswith('%'):actual=number(actual.strip()[:-1])/100
    return abs(number(actual)-number(expected)) <= Decimal(str(tolerance))

def table_schemas(oracle):
    """Empty exception sets still have columns; missing schema is a grading defect."""
    schemas={}
    for name,rows in oracle['tables'].items():
        fields=oracle.get('tableFields',{}).get(name)
        if fields is None and rows:fields=list(rows[0])
        if (not isinstance(fields,list) or len(fields)<2 or
            any(not isinstance(f,str) or not f.strip() for f in fields) or
            len(set(fields))!=len(fields)):
            raise ValueError('Invalid oracle table schema: '+name)
        if any(not isinstance(row,dict) or set(row)!=set(fields) for row in rows):
            raise ValueError('Oracle row/schema mismatch: '+name)
        schemas[name]=fields
    return schemas

def review(path,oracle,policy='snapshot',native_evidence=None):
    oracle=layout_oracle(oracle)
    schemas=table_schemas(oracle)
    path=Path(path); original_hash=sha(path)
    issues=[]; pending=[]; mappings=[]; cache_missing=[]; unsupported=[]; stale=[]
    try:
        values=openpyxl.load_workbook(path,data_only=True)
        formulas=openpyxl.load_workbook(path,data_only=False)
    except Exception as exc:
        return {'version':VERSION,'artifactSha256':original_hash,'businessCorrectness':'review_required','artifactReadability':'unreadable','issues':[],'pending':[{'type':'unreadable_artifact','detail':str(exc)}],'formalEligible':False}
    engine=FormulaReview(formulas)
    scanned=[]; errors=[]
    for sheet in formulas:
        for row in sheet:
            for cell in row:
                if cell.data_type=='e':errors.append({'sheet':sheet.title,'cell':cell.coordinate,'error':cell.value})
                if cell.data_type!='f':continue
                cached=values[sheet.title][cell.coordinate].value
                if cached is None:cache_missing.append({'sheet':sheet.title,'cell':cell.coordinate})
                try:
                    computed=engine.value(sheet.title,cell.coordinate)
                    scanned.append({'sheet':sheet.title,'cell':cell.coordinate,'computed':str(computed)})
                    if cached is not None and not compare(cached,computed,'number','0.000001'):
                        stale.append({'sheet':sheet.title,'cell':cell.coordinate,'cached':cached,'computed':str(computed)})
                except (ValueError,InvalidOperation,ArithmeticError,SyntaxError,KeyError,TypeError) as exc:
                    unsupported.append({'sheet':sheet.title,'cell':cell.coordinate,'detail':str(exc)})
    for name,expected in oracle['tables'].items():
        fields=schemas[name]; key=fields[0]
        aliases={norm(alias):field for field in fields for alias in [field,*oracle.get('aliases',{}).get(field,[])]}
        candidates=[]
        for sheet in values:
            for row in sheet.iter_rows(max_row=min(sheet.max_row,30)):
                mapping={};ambiguous=False
                for cell in row:
                    field=aliases.get(norm(cell.value))
                    if field:
                        if field in mapping:ambiguous=True
                        mapping[field]=cell.column
                if all(f in mapping for f in fields) and not ambiguous:candidates.append((sheet,row[0].row,mapping))
        exact=[c for c in candidates if norm(c[0].title)==norm(name)]
        if exact:candidates=exact
        if len(candidates)!=1:
            pending.append({'table':name,'type':'layout_mapping','candidateCount':len(candidates)})
            continue
        sheet,header,mapping=candidates[0];observed={}
        kind=oracle.get('fieldTypes',{}).get(key,'text')
        def identifier(v):
            if kind=='date':return iso(v)
            if name=='汇总':
                return next((k for k in [r[key] for r in expected] if norm(v) in [norm(k),*[norm(a) for a in oracle.get('aliases',{}).get(k,[])]]),str(v).strip())
            return str(v).strip()
        wanted={identifier(r[key]):r for r in expected}
        optional=oracle.get('optionalRows',{}).get(name,{})
        for row in range(header+1,sheet.max_row+1):
            ident=sheet.cell(row,mapping[key]).value
            if ident is None:continue
            if name=='汇总' and str(ident).startswith('口径说明') and sheet.cell(row,mapping[fields[1]]).value is None:continue
            try:ident=identifier(ident)
            except ValueError:
                pending.append({'table':name,'row':row,'type':'unrecognized_key'});continue
            if name=='汇总' and ident not in wanted:
                label=next((k for k in optional if norm(k)==norm(ident)),None)
                if label:wanted[ident]={key:ident,fields[1]:optional[label]}
                else:
                    pending.append({'table':name,'id':ident,'type':'additional_summary'});continue
            elif ident not in wanted and ident in oracle.get('optionalTableRows',{}).get(name,{}):
                wanted[ident]={key:ident,**oracle['optionalTableRows'][name][ident]}
            if ident in observed:issues.append({'table':name,'id':ident,'type':'duplicate_record'})
            observed[ident]=row
            if ident not in wanted:continue
            for field in fields[1:]:
                cell=sheet.cell(row,mapping[field]); fcell=formulas[sheet.title][cell.coordinate]
                actual=cell.value
                if fcell.data_type=='f':
                    try:actual=engine.value(sheet.title,cell.coordinate)
                    except (ValueError,InvalidOperation,ArithmeticError,SyntaxError,KeyError,TypeError):
                        # A cache alone cannot prove unsupported formulas are correct.
                        pending.append({'table':name,'cell':cell.coordinate,'type':'formula_needs_engine'});continue
                try:correct=compare(actual,wanted[ident][field],oracle.get('fieldTypes',{}).get(field,'number'),oracle.get('tolerances',{}).get(field,'0.000001'))
                except (ValueError,InvalidOperation,ArithmeticError,TypeError):correct=False
                if not correct:issues.append({'table':name,'id':ident,'cell':cell.coordinate,'field':field,'type':'value_mismatch','expected':wanted[ident][field],'actual':str(actual)})
        for ident in wanted.keys()-observed.keys():issues.append({'table':name,'id':ident,'type':'missing_record'})
        for ident in observed.keys()-wanted.keys():issues.append({'table':name,'id':ident,'type':'extra_record'})
        mappings.append({'table':name,'sheet':sheet.title,'headerRow':header,'expected':len(wanted),'observed':len(observed)})
    issues.extend({'type':'excel_error',**e} for e in errors)
    native='not_verified'
    if native_evidence:
        if native_evidence.get('originalSha256')!=original_hash:raise ValueError('Native evidence does not refer to this original artifact')
        if native_evidence.get('engine')!='Microsoft Excel' or native_evidence.get('result')!='pass':raise ValueError('Insufficient native verification evidence')
        native='verified_open_and_calculate'
    business='fail' if issues else ('review_required' if pending else 'pass')
    readability='stale_cache' if stale else ('requires_recalculation' if cache_missing else 'cached_or_static')
    # Formula presence does not prove an input edit propagates through all dependencies.
    refresh='not_required' if policy=='snapshot' else 'requires_native_input_change_test'
    result={'version':VERSION,'contract':oracle['contract'],'policy':policy,'artifactSha256':original_hash,'businessCorrectness':business,'artifactReadability':readability,'nativeApplication':native,'refreshability':refresh,'presentation':'human_review_required','issues':issues,'pending':pending,'mappings':mappings,'formulaAudit':{'formulaCount':len(scanned)+len(unsupported),'supportedSemantics':len(scanned),'missingCaches':cache_missing,'staleCaches':stale,'unsupported':unsupported,'engine':'bounded read-only arithmetic and COUNTA; not Excel'},'acceptance': 'review_required' if business=='review_required' else ('fail' if business=='fail' else ('pass' if (not cache_missing and not stale) or native=='verified_open_and_calculate' else 'review_required')),'formalEligible':False}
    if policy=='refreshable' and result['acceptance']=='pass':result['acceptance']='review_required'
    result['acceptanceScope']='automated business and machine-readability checks; human presentation and environment release are separate'
    result['overallAcceptance']='fail' if business=='fail' else 'review_required'
    values.close();formulas.close()
    assert sha(path)==original_hash,'Submission mutated'
    return result

def legacy_oracle(case):
    old=json.loads((case/'private/oracle.json').read_text(encoding='utf-8'))
    from office_trial_grade import ALIASES
    old['aliases']=ALIASES
    totals={r['指标']:r['数量'] for r in old['tables']['汇总']}
    old['optionalRows']={'汇总':{'已匹配订单数':totals['订单数']-totals['未入库订单数'],'同时存在数量与金额差异的订单数':len({r['订单号'] for r in old['tables']['数量差异']} & {r['订单号'] for r in old['tables']['金额差异']})}}
    return old

def main():
    p=argparse.ArgumentParser();p.add_argument('file',type=Path);p.add_argument('--case',type=Path,required=True);p.add_argument('--output',type=Path,required=True);p.add_argument('--policy',choices=['snapshot','refreshable'],default='snapshot');p.add_argument('--native-evidence',type=Path)
    a=p.parse_args();oracle=json.loads((a.case/'private/oracle.json').read_text(encoding='utf-8'))
    if 'aliases' not in oracle:oracle=legacy_oracle(a.case)
    native=json.loads(a.native_evidence.read_text(encoding='utf-8')) if a.native_evidence else None
    r=review(a.file,oracle,a.policy,native)
    a.output.parent.mkdir(parents=True,exist_ok=True)
    with a.output.open('x',encoding='utf-8') as f:json.dump(r,f,ensure_ascii=False,indent=2)
    print(json.dumps({k:r[k] for k in ['version','businessCorrectness','artifactReadability','nativeApplication','acceptance']},ensure_ascii=False))
if __name__=='__main__':main()
