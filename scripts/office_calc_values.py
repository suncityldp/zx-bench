"""Recalculate an XLSX and a copy with the specified source edits in an isolated Calc process."""
import json
import math
from datetime import date
from pathlib import Path
import subprocess
import tempfile
from zipfile import BadZipFile
import openpyxl
from openpyxl.utils.cell import get_column_letter,range_boundaries
from openpyxl.utils.exceptions import InvalidFileException

def calculate(path, spec):
    result = {}
    with tempfile.TemporaryDirectory(dir='/tmp') as temp:
        root=Path(temp)
        source=root/'source'
        dest=root/'computed'
        source.mkdir()
        dest.mkdir()
        for name, edits in [('original',{}),('updated',spec['edits'])]:
            try:
                wb=openpyxl.load_workbook(path,keep_links=False)
            except (BadZipFile,InvalidFileException,KeyError,ValueError):
                return {'artifactError':'unreadable workbook'}
            if spec['sheet'] not in wb or any(sh not in wb for sh in edits):
                return {'artifactError':'required worksheet missing'}
            if name=='original' and Path('/original.xlsx').is_file():
                original=openpyxl.load_workbook('/original.xlsx',keep_links=False)
                left,top,right,bottom=range_boundaries(spec['target'])
                for sheet in original:
                    if sheet.title not in wb:
                        return {'artifactError':'original worksheet removed'}
                    for row in sheet.iter_rows():
                        for c in row:
                            if c.value is None or (sheet.title==spec['sheet'] and left<=c.column<=right and top<=c.row<=bottom):
                                continue
                            value=wb[sheet.title][c.coordinate].value
                            expected=c.value
                            if not isinstance(expected,(str,int,float,bool,date)) and hasattr(expected,'text'):
                                expected=expected.text
                                value=getattr(value,'text',value)
                            if isinstance(value,float) and isinstance(expected,float) and math.isclose(value,expected,rel_tol=1e-13,abs_tol=1e-13):
                                continue
                            if value!=expected:
                                return {'artifactError':f'protected cell changed: {sheet.title}!{c.coordinate}'}
                original.close()
            for sh, cells in edits.items():
                for coord, value in cells.items():
                    wb[sh][coord]=date.fromisoformat(value['date']) if isinstance(value,dict) else value
            wb.save(source/(name+'.xlsx'))
            wb.close()
        run=subprocess.run(['soffice','-env:UserInstallation=file://'+str(root/'profile'),'--headless',
                            '--convert-to','xlsx','--outdir',str(dest),str(source/'original.xlsx'),str(source/'updated.xlsx')],
                            capture_output=True,timeout=95)
        if run.returncode or not all((dest/(name+'.xlsx')).is_file() for name in ('original','updated')):
            raise RuntimeError('Calc did not complete the two workbook recalculations')
        for name in ('original','updated'):
            wb=openpyxl.load_workbook(dest/(name+'.xlsx'),read_only=True,data_only=True)
            first_col,first_row,last_col,last_row=range_boundaries(spec['target'])
            rows=wb[spec['sheet']].iter_rows(min_row=first_row,max_row=last_row,min_col=first_col,max_col=last_col,values_only=True)
            result[name]={get_column_letter(col)+str(i):v for i,row in enumerate(rows,first_row) for col,v in enumerate(row,first_col)}
            wb.close()
    return result

if __name__=='__main__':
    print(json.dumps(calculate('/input.xlsx',json.loads(Path('/scenario.json').read_bytes())),ensure_ascii=False,default=str,allow_nan=False))
