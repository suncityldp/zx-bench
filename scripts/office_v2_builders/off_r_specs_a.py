"""Deterministic Office 2.0 case specs for OFF-R batch A (001..018)."""
from __future__ import annotations

_XLSX_STYLE_BLOCK = r'''
def _style_sheet(ws, col_widths=None, header_rows=(1,)):
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter
    thin = Side(border_style='thin', color='CBD5E1')
    border = Border(left=thin, right=thin, top=thin, bottom=thin)
    hdr_fill = PatternFill('solid', fgColor='1F4E78')
    hdr_font = Font(name='WenQuanYi Zen Hei', size=10, bold=True, color='FFFFFF')
    body_font = Font(name='WenQuanYi Zen Hei', size=10, color='0F172A')
    bold_font = Font(name='WenQuanYi Zen Hei', size=10, bold=True, color='0F172A')
    zebra = PatternFill('solid', fgColor='F8FAFC')
    for r in range(1, ws.max_row + 1):
        is_hdr = r in header_rows
        row_vals = [ws.cell(r, c).value for c in range(1, ws.max_column + 1)]
        row_txt = ' '.join(str(x) for x in row_vals if x is not None)
        is_total = (not is_hdr) and any(k in row_txt for k in ('合计', '总计', '结论', '最优'))
        for c in range(1, ws.max_column + 1):
            cell = ws.cell(r, c)
            if cell.value is None and not is_hdr:
                continue
            cell.border = border
            if is_hdr:
                cell.fill = hdr_fill
                cell.font = hdr_font
                cell.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
            else:
                cell.font = bold_font if is_total else body_font
                if r % 2 == 0 and not is_total:
                    cell.fill = zebra
                is_num = isinstance(cell.value, (int, float)) or (isinstance(cell.value, str) and cell.value.startswith('='))
                cell.alignment = Alignment(horizontal='right' if is_num else 'left', vertical='center', wrap_text=True)
    for c in range(1, ws.max_column + 1):
        letter = get_column_letter(c)
        if col_widths and c in col_widths:
            ws.column_dimensions[letter].width = col_widths[c]
        else:
            mx = 10
            for r in range(1, ws.max_row + 1):
                v = ws.cell(r, c).value
                if v is not None and not (isinstance(v, str) and v.startswith('=')):
                    s = str(v)
                    w = sum(2 if ord(ch) > 127 else 1 for ch in s)
                    mx = max(mx, min(w + 4, 42))
            ws.column_dimensions[letter].width = mx
    ws.page_setup.orientation = ws.ORIENTATION_LANDSCAPE
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0


def _copy_input_sheet(wb, src_xlsx='/input/现场记录.xlsx', sheet_name='现场记录'):
    import openpyxl
    src = openpyxl.load_workbook(src_xlsx, data_only=True)
    ws_src = src.active
    ws = wb.create_sheet(sheet_name)
    for r in range(1, ws_src.max_row + 1):
        for c in range(1, ws_src.max_column + 1):
            ws.cell(r, c).value = ws_src.cell(r, c).value
    _style_sheet(ws, header_rows=(1,))
    src.close()
    return ws


def _read_memo_lines(src_docx='/input/交班备忘.docx'):
    import docx
    d = docx.Document(src_docx)
    return [p.text.strip() for p in d.paragraphs if p.text.strip()]
'''

_DOCX_STYLE_BLOCK = r'''
def _init_doc():
    import docx
    from docx.oxml.ns import qn
    from docx.shared import Cm, Pt
    doc = docx.Document()
    for sec in doc.sections:
        sec.top_margin = Cm(2.0)
        sec.bottom_margin = Cm(2.0)
        sec.left_margin = Cm(2.2)
        sec.right_margin = Cm(2.2)
    normal = doc.styles['Normal']
    normal.font.name = 'WenQuanYi Zen Hei'
    normal.font.size = Pt(10.5)
    rpr = normal._element.get_or_add_rPr()
    rfonts = rpr.get_or_add_rFonts()
    rfonts.set(qn('w:eastAsia'), 'WenQuanYi Zen Hei')
    rfonts.set(qn('w:ascii'), 'WenQuanYi Zen Hei')
    rfonts.set(qn('w:hAnsi'), 'WenQuanYi Zen Hei')
    for lvl in (1, 2, 3):
        st = doc.styles[f'Heading {lvl}']
        st.font.name = 'WenQuanYi Zen Hei'
        srpr = st._element.get_or_add_rPr()
        srfonts = srpr.get_or_add_rFonts()
        srfonts.set(qn('w:eastAsia'), 'WenQuanYi Zen Hei')
        srfonts.set(qn('w:ascii'), 'WenQuanYi Zen Hei')
        srfonts.set(qn('w:hAnsi'), 'WenQuanYi Zen Hei')
    return doc


def _add_styled_table(doc, headers, rows):
    from docx.oxml import OxmlElement, parse_xml
    from docx.oxml.ns import nsdecls, qn
    from docx.shared import Pt, RGBColor
    tbl = doc.add_table(rows=1 + len(rows), cols=len(headers))
    tbl.style = 'Table Grid'
    for c_i, h in enumerate(headers):
        cell = tbl.rows[0].cells[c_i]
        cell.text = str(h)
        cell._tc.get_or_add_tcPr().append(parse_xml(f'<w:shd {nsdecls("w")} w:fill="1F4E78"/>'))
        for p in cell.paragraphs:
            for r in p.runs:
                r.bold = True
                r.font.size = Pt(9.5)
                r.font.color.rgb = RGBColor(255, 255, 255)
    for r_i, row in enumerate(rows, 1):
        for c_i, val in enumerate(row):
            cell = tbl.rows[r_i].cells[c_i]
            cell.text = str(val)
            if r_i % 2 == 0:
                cell._tc.get_or_add_tcPr().append(parse_xml(f'<w:shd {nsdecls("w")} w:fill="F8FAFC"/>'))
            for p in cell.paragraphs:
                for r in p.runs:
                    r.font.size = Pt(9.5)
    return tbl


def _read_inputs():
    import docx, openpyxl
    wb = openpyxl.load_workbook('/input/现场记录.xlsx', data_only=True)
    ws = wb.active
    rows = [[ws.cell(r, c).value for c in range(1, ws.max_column + 1)] for r in range(1, ws.max_row + 1)]
    wb.close()
    d = docx.Document('/input/交班备忘.docx')
    memo = [p.text.strip() for p in d.paragraphs if p.text.strip()]
    return rows, memo
'''

_XLSX_VERIFY_PREAMBLE = r'''import sys
from pathlib import Path
for _p in ('/opt/v2lib', '/v2lib', '/contract', '/opt/zxlib'):
    if Path(_p).is_dir() and _p not in sys.path:
        sys.path.append(_p)
import office_v2_lib as lib
'''

_DOCX_VERIFY_PREAMBLE = r'''import re, sys
from pathlib import Path
for _p in ('/opt/v2lib', '/v2lib', '/contract', '/opt/zxlib'):
    if Path(_p).is_dir() and _p not in sys.path:
        sys.path.append(_p)
import docx
import office_v2_lib as lib
'''


def _build_off_r_001() -> dict:
    rubric = {
        'artifact_valid_xlsx': 1,
        'formula_presence': 1,
        'zero_formula_errors': 1,
        'jia_expected_and_diff': 1,
        'jia_owner_shipping_team': 1,
        'yi_expected_and_diff': 1,
        'yi_owner_receiving_team': 1,
        'intransit_and_total_physical': 1,
        'counterfactual_recalc': 1,
        'render_clean_pdf': 1,
    }
    verify_py = _XLSX_VERIFY_PREAMBLE + f'''
RUBRIC_KEYS = {list(rubric.keys())!r}

def main():
    rec = lib.CheckRecorder()
    art = lib.discover_artifact(expected_name='result.xlsx', suffixes=('.xlsx',))
    if art is None or not art.is_file() or art.stat().st_size == 0:
        rec.preflight('artifact_exists', False, 'result.xlsx missing or empty')
        rec.gate('missing expected result.xlsx')
        for k in RUBRIC_KEYS:
            rec.add(k, False, 'artifact missing')
        rec.emit()
        return

    wb_v = wb_f = None
    try:
        wb_v, wb_f = lib.xlsx_recalc(art)
    except Exception as exc:
        rec.preflight('xlsx_recalc', False, str(exc))
        rec.gate('failed to load or recalculate xlsx')
        for k in RUBRIC_KEYS:
            rec.add(k, False, f'recalc failed: {{exc}}')
        rec.emit()
        return

    try:
        rec.add('artifact_valid_xlsx', True, art.name)
        has_f, f_cnt = lib.xlsx_has_real_formulas(wb_f, min_count=4)
        rec.add('formula_presence', has_f, f'real_formulas={{f_cnt}}')

        errs = lib.xlsx_formula_error_cells(wb_v)
        rend = lib.render_office_document(art)
        no_err = (not errs) and (not rend.get('formula_error_tokens'))
        rec.add('zero_formula_errors', no_err, f'errs={{errs}}, pdf_errs={{rend.get("formula_error_tokens")}}')

        blob = lib.xlsx_text_blob(wb_v)
        jia_ok = (
            lib.xlsx_has_value_in_row(wb_v, ['甲库', '甲'], 79.0, require_formula_wb=wb_f)
            and lib.xlsx_has_value_in_row(wb_v, ['甲库', '甲'], -1.0, require_formula_wb=wb_f)
        )
        rec.add('jia_expected_and_diff', jia_ok, '甲库应存79且差异-1(公式)')

        jia_hits = lib.xlsx_find_row_dict(wb_v, ['甲库', '甲'])
        jia_owner = any('发货班' in h['text'] for h in jia_hits) or ('甲' in blob and '发货班' in blob)
        no_offset = any(k in blob for k in ('不得跨库抵消', '不跨库抵消', '各自保留', '单列', '分别追查')) or (
            lib.xlsx_has_value_in_row(wb_v, ['甲库', '甲'], -1.0) and lib.xlsx_has_value_in_row(wb_v, ['乙库', '乙'], 1.0)
        )
        rec.add('jia_owner_shipping_team', jia_owner and no_offset, '甲库负差交发货班且不抵消')

        yi_ok = (
            lib.xlsx_has_value_in_row(wb_v, ['乙库', '乙'], 64.0, require_formula_wb=wb_f)
            and lib.xlsx_has_value_in_row(wb_v, ['乙库', '乙'], 1.0, require_formula_wb=wb_f)
        )
        rec.add('yi_expected_and_diff', yi_ok, '乙库应存64且差异+1(公式)')

        yi_hits = lib.xlsx_find_row_dict(wb_v, ['乙库', '乙'])
        yi_owner = any('收货班' in h['text'] for h in yi_hits) or ('乙' in blob and '收货班' in blob)
        rec.add('yi_owner_receiving_team', yi_owner, '乙库正差交收货班')

        transit_ok = (
            lib.xlsx_has_value_in_row(wb_v, ['在途', '合计', '总计'], 4.0, require_formula_wb=wb_f)
            and lib.xlsx_has_value_in_row(wb_v, ['合计', '总计', '含在途', '实物', '在途'], 147.0, require_formula_wb=wb_f)
        )
        rec.add('intransit_and_total_physical', transit_ok, '在途4与实物含在途合计147(公式)')

        cf_ok, cf_msg = lib.xlsx_probe_counterfactual_recalc(
            art,
            seed_inputs=[('期初', 83, 93), ('乙签收', 14, 16)],
            expected_new_targets=[
                (['甲库', '甲'], 89.0),
                (['甲库', '甲'], -11.0),
                (['乙库', '乙'], 66.0),
                (['乙库', '乙'], -1.0),
                (['在途', '合计', '总计'], 2.0),
                (['合计', '总计', '含在途', '实物'], 145.0),
            ],
        )
        rec.add('counterfactual_recalc', cf_ok, cf_msg)
        rec.add('render_clean_pdf', bool(rend.get('ok')), f'pages={{rend.get("page_count")}}, ink={{rend.get("ink_ratios")}}')
    finally:
        if wb_v: wb_v.close()
        if wb_f: wb_f.close()
    rec.emit()

if __name__ == '__main__':
    main()
'''
    gold_py = _XLSX_STYLE_BLOCK + r'''
import openpyxl

wb = openpyxl.Workbook()
ws = wb.active
ws.title = '盘点汇总与移交'
_copy_input_sheet(wb)
memo = _read_memo_lines()

ws['A1'] = '周转箱跨库盘点和责任移交底稿'
ws.merge_cells('A1:I1')

headers = ['项目/库别', '期初实物', '周内入库', '报废', '调出/发出', '调入/签收', '期末应存', '期末实盘', '盘点差异(实盘-应存)']
for c, h in enumerate(headers, 1):
    ws.cell(3, c, h)
ws.cell(3, 10, '责任归属与处置规则')

ws.cell(4, 1, '甲库')
ws.cell(4, 2, "='现场记录'!B2")
ws.cell(4, 3, "='现场记录'!B3")
ws.cell(4, 4, "='现场记录'!B4")
ws.cell(4, 5, "='现场记录'!B5")
ws.cell(4, 6, 0)
ws.cell(4, 7, '=B4+C4-D4-E4+F4')
ws.cell(4, 8, "='现场记录'!B7")
ws.cell(4, 9, '=H4-G4')
ws.cell(4, 10, '=IF(I4<0,"负差→交发货班复查（不得跨库抵消）",IF(I4>0,"正差→交收货班复查（不得跨库抵消）","账实相符"))')

ws.cell(5, 1, '乙库')
ws.cell(5, 2, "='现场记录'!C2")
ws.cell(5, 3, "='现场记录'!C3")
ws.cell(5, 4, "='现场记录'!C4")
ws.cell(5, 5, 0)
ws.cell(5, 6, "='现场记录'!C6")
ws.cell(5, 7, '=B5+C5-D5-E5+F5')
ws.cell(5, 8, "='现场记录'!C7")
ws.cell(5, 9, '=H5-G5')
ws.cell(5, 10, '=IF(I5<0,"负差→交发货班复查（不得跨库抵消）",IF(I5>0,"正差→交收货班复查（不得跨库抵消）","账实相符"))')

ws.cell(6, 1, '在途（单列不归任一库）')
ws.cell(6, 2, 0)
ws.cell(6, 3, 0)
ws.cell(6, 4, 0)
ws.cell(6, 5, '=E4')
ws.cell(6, 6, '=F5')
ws.cell(6, 7, '=E6-F6')
ws.cell(6, 8, '=E6-F6')
ws.cell(6, 9, 0)
ws.cell(6, 10, '甲发乙已装车减去乙已签收，尚在车上单列')

ws.cell(7, 1, '合计实物（含在途）')
ws.cell(7, 2, '=SUM(B4:B5)')
ws.cell(7, 3, '=SUM(C4:C5)')
ws.cell(7, 4, '=SUM(D4:D5)')
ws.cell(7, 5, '=E4')
ws.cell(7, 6, '=F5')
ws.cell(7, 7, '=SUM(G4:G6)')
ws.cell(7, 8, '=SUM(H4:H6)')
ws.cell(7, 9, '=ABS(I4)+ABS(I5)')
ws.cell(7, 10, '两笔差异(-1与+1)各自保留，不得跨库抵消')

ws.cell(9, 1, '交班备忘规则依据')
ws.cell(9, 2, ' | '.join(memo))

_style_sheet(ws, header_rows=(1, 3))
wb.save('/output/result.xlsx')
'''
    bad_py = r'''import openpyxl
wb = openpyxl.Workbook()
ws = wb.active
ws.title = '盘点汇总'
ws.append(['库别', '应存', '实盘', '差异', '责任班组'])
ws.append(['甲库', 79, 78, -1, '发货班'])
ws.append(['乙库', 64, 65, 1, '收货班'])
ws.append(['在途', 4, 4, 0, '单列'])
ws.append(['合计实物含在途', 147, 147, 0, '保留差异'])
wb.save('/output/result.xlsx')
'''
    return {
        'expectedArtifact': 'result.xlsx',
        'difficulty': 'easy',
        'promptSuffix': (
            '输出至 `/output/result.xlsx`。保留原始《现场记录》工作表作为唯一静态输入源，'
            '在盘点汇总表中使用引用公式动态计算甲库/乙库应存、差异、在途与含在途实物合计（勿在汇总表重复静态输入）。'
        ),
        'rubricChecks': rubric,
        'verifyPy': verify_py,
        'goldSolverPy': gold_py,
        'badSolverPy': bad_py,
    }


def _build_off_r_002() -> dict:
    rubric = {
        'artifact_valid_xlsx': 1,
        'formula_presence': 1,
        'zero_formula_errors': 1,
        'order_a_payout': 1,
        'order_b_capped_payout': 1,
        'order_c_deferred_followup': 1,
        'order_d_special_payout': 1,
        'total_payout_560': 1,
        'deduction_reason_traceable': 1,
        'counterfactual_recalc': 1,
        'render_clean_pdf': 1,
    }
    verify_py = _XLSX_VERIFY_PREAMBLE + f'''
import re
RUBRIC_KEYS = {list(rubric.keys())!r}

def _match_order_rows(wb_v, code, wb_f=None):
    pat = re.compile(rf'(?<![A-Za-z0-9]){{code}}(?![A-Za-z0-9])')
    hits = []
    for sh in wb_v.sheetnames:
        ws = wb_v[sh]
        ws_f = wb_f[sh] if wb_f else None
        for r in range(1, ws.max_row + 1):
            cells = [ws.cell(r, c) for c in range(1, ws.max_column + 1)]
            first_texts = [str(c.value).strip() for c in cells[:2] if c.value is not None]
            if not any(pat.search(t) for t in first_texts):
                continue
            nums, fnums = [], []
            for ci, cell in enumerate(cells, 1):
                if isinstance(cell.value, (int, float)) and not isinstance(cell.value, bool):
                    v = float(cell.value)
                    nums.append(v)
                    if ws_f:
                        fv = ws_f.cell(r, ci).value
                        if isinstance(fv, str) and fv.startswith('='):
                            fnums.append(v)
            hits.append({{'text': ' | '.join(str(c.value) for c in cells if c.value is not None), 'nums': nums, 'fnums': fnums}})
    return hits

def _has_order_val(wb_v, code, target, wb_f=None):
    for h in _match_order_rows(wb_v, code, wb_f):
        pool = h['fnums'] if wb_f is not None else h['nums']
        if any(abs(v - target) <= 0.05 for v in pool):
            return True
    return False

def main():
    rec = lib.CheckRecorder()
    art = lib.discover_artifact(expected_name='result.xlsx', suffixes=('.xlsx',))
    if art is None or not art.is_file() or art.stat().st_size == 0:
        rec.preflight('artifact_exists', False, 'result.xlsx missing')
        rec.gate('missing expected result.xlsx')
        for k in RUBRIC_KEYS: rec.add(k, False, 'artifact missing')
        rec.emit(); return

    wb_v = wb_f = None
    try:
        wb_v, wb_f = lib.xlsx_recalc(art)
    except Exception as exc:
        rec.preflight('xlsx_recalc', False, str(exc))
        rec.gate('failed to load or recalculate xlsx')
        for k in RUBRIC_KEYS: rec.add(k, False, str(exc))
        rec.emit(); return

    try:
        rec.add('artifact_valid_xlsx', True, art.name)
        has_f, f_cnt = lib.xlsx_has_real_formulas(wb_f, min_count=5)
        rec.add('formula_presence', has_f, f'real_formulas={{f_cnt}}')

        errs = lib.xlsx_formula_error_cells(wb_v)
        rend = lib.render_office_document(art)
        rec.add('zero_formula_errors', (not errs) and (not rend.get('formula_error_tokens')), f'errs={{errs}}')

        rec.add('order_a_payout', _has_order_val(wb_v, 'A', 190.0, wb_f), 'A实付190(公式)')
        rec.add('order_b_capped_payout', _has_order_val(wb_v, 'B', 345.0, wb_f) and _has_order_val(wb_v, 'B', 300.0, wb_f), 'B核定345封顶300(公式)')
        c_hits = _match_order_rows(wb_v, 'C')
        blob = lib.xlsx_text_blob(wb_v)
        c_ok = _has_order_val(wb_v, 'C', 0.0) and any(any(k in h['text'] for k in ('补证', '授权', '重审', '暂缓')) for h in c_hits)
        rec.add('order_c_deferred_followup', c_ok, 'C暂付0且列入补证重审')
        rec.add('order_d_special_payout', _has_order_val(wb_v, 'D', 70.0, wb_f), 'D实付70(公式)')
        rec.add('total_payout_560', lib.xlsx_has_value_in_row(wb_v, ['合计', '总计', '汇总', '实付'], 560.0, require_formula_wb=wb_f), '本期合计560(公式)')

        reason_ok = ('300' in blob and '35' in blob and ('封顶' in blob or '上限' in blob) and ('授权' in blob or '补证' in blob) and ('特批' in blob or '配件' in blob))
        rec.add('deduction_reason_traceable', reason_ok, '各单核减、封顶与特批原因可追溯')

        cf_ok, cf_msg = lib.xlsx_probe_counterfactual_recalc(
            art,
            seed_inputs=[('保内', 180, 220), ('保外', 140, 200)],
            expected_new_targets=[
                (['A', '单A', '设备A', '保内'], 230.0),
                (['D', '单D', '设备D', '保外'], 100.0),
                (['合计', '总计', '汇总', '实付'], 630.0),
            ],
        )
        rec.add('counterfactual_recalc', cf_ok, cf_msg)
        rec.add('render_clean_pdf', bool(rend.get('ok')), f'pages={{rend.get("page_count")}}')
    finally:
        if wb_v: wb_v.close()
        if wb_f: wb_f.close()
    rec.emit()

if __name__ == '__main__':
    main()
'''
    gold_py = _XLSX_STYLE_BLOCK + r'''
import openpyxl

wb = openpyxl.Workbook()
ws = wb.active
ws.title = '批准付款表'
_copy_input_sheet(wb)
memo = _read_memo_lines()

ws['A1'] = '设备维修补偿款复核批准付款表'
ws.merge_cells('A1:I1')

headers = ['单号', '情形', '配件申报', '工时申报', '申报总额', '可认定/核定金额', '实付金额', '免付/核减部分', '核减/封顶及退回理由']
for c, h in enumerate(headers, 1):
    ws.cell(3, c, h)

for idx in range(4):
    sr = 2 + idx
    tr = 4 + idx
    ws.cell(tr, 1, f"='现场记录'!A{sr}")
    ws.cell(tr, 2, f"='现场记录'!D{sr}")
    ws.cell(tr, 3, f"='现场记录'!B{sr}")
    ws.cell(tr, 4, f"='现场记录'!C{sr}")
    ws.cell(tr, 5, f"=C{tr}+D{tr}")
    ws.cell(tr, 6, f'=IF(B{tr}="缺授权工单",0,IF(B{tr}="保外已特批",C{tr}*0.5,C{tr}+D{tr}*0.5-35))')
    ws.cell(tr, 7, f'=IF(B{tr}="保内",MIN(300,MAX(0,F{tr})),F{tr})')
    ws.cell(tr, 8, f'=E{tr}-G{tr}')
    ws.cell(tr, 9, (
        f'=IF(B{tr}="缺授权工单","缺授权工单暂缓全单，列入下期凭授权号重审",'
        f'IF(B{tr}="保外已特批","保外特批只付配件一半、工时全免、不扣35元",'
        f'IF(F{tr}>300,"保内按配件+50%工时-35核定345，受单笔封顶300元核减45","保内按配件+50%工时-35核定")))'
    ))

ws.cell(8, 1, '合计')
ws.cell(8, 2, '4单汇总')
for c, col_let in ((3, 'C'), (4, 'D'), (5, 'E'), (6, 'F'), (7, 'G'), (8, 'H')):
    ws.cell(8, c, f'=SUM({col_let}4:{col_let}7)')
ws.cell(8, 9, '本期批准实付共560元')

ws.cell(10, 1, '下期需补证项目清单')
ws.cell(11, 1, '单号')
ws.cell(11, 2, '暂缓申报金额')
ws.cell(11, 3, '原因')
ws.cell(11, 4, '下期重审要件')
ws.cell(12, 1, '=A6')
ws.cell(12, 2, '=E6')
ws.cell(12, 3, '=B6')
ws.cell(12, 4, '下期凭授权号重审')

ws.cell(14, 1, '交班备忘规则依据')
ws.cell(14, 2, ' | '.join(memo))

_style_sheet(ws, header_rows=(1, 3, 11))
wb.save('/output/result.xlsx')
'''
    bad_py = r'''import openpyxl
wb = openpyxl.Workbook()
ws = wb.active
ws.title = '批准付款表'
ws.append(['单号', '申报', '可认定', '免付', '实付', '备注'])
ws.append(['A', 270, 190, 80, 190, '保内'])
ws.append(['B', 440, 345, 140, 300, '封顶'])
ws.append(['C', 365, 0, 365, 0, '补证'])
ws.append(['D', 210, 70, 140, 70, '特批'])
ws.append(['合计', 1285, 605, 725, 560, ''])
wb.save('/output/result.xlsx')
'''
    return {
        'expectedArtifact': 'result.xlsx',
        'difficulty': 'medium',
        'promptSuffix': (
            '输出至 `/output/result.xlsx`。保留原始《现场记录》工作表作为唯一静态输入源，'
            '批准付款表与下期补证清单须通过 Excel 公式引用原始记录计算申报、核定、实付、免付及合计。'
        ),
        'rubricChecks': rubric,
        'verifyPy': verify_py,
        'goldSolverPy': gold_py,
        'badSolverPy': bad_py,
    }


def _build_off_r_004() -> dict:
    rubric = {
        'artifact_valid_xlsx': 1,
        'formula_presence': 1,
        'zero_formula_errors': 1,
        'subscription_period_expense': 1,
        'maintenance_period_expense': 1,
        'july_inspection_zero_expense': 1,
        'prepaid_total_19600': 1,
        'deposit_separated_5600': 1,
        'bridge_reconciliation_31800': 1,
        'counterfactual_recalc': 1,
        'render_clean_pdf': 1,
    }
    verify_py = _XLSX_VERIFY_PREAMBLE + f'''
RUBRIC_KEYS = {list(rubric.keys())!r}

def main():
    rec = lib.CheckRecorder()
    art = lib.discover_artifact(expected_name='result.xlsx', suffixes=('.xlsx',))
    if art is None or not art.is_file() or art.stat().st_size == 0:
        rec.preflight('artifact_exists', False, 'result.xlsx missing')
        rec.gate('missing expected result.xlsx')
        for k in RUBRIC_KEYS: rec.add(k, False, 'artifact missing')
        rec.emit(); return

    wb_v = wb_f = None
    try:
        wb_v, wb_f = lib.xlsx_recalc(art)
    except Exception as exc:
        rec.preflight('xlsx_recalc', False, str(exc))
        rec.gate('failed to load or recalculate xlsx')
        for k in RUBRIC_KEYS: rec.add(k, False, str(exc))
        rec.emit(); return

    try:
        rec.add('artifact_valid_xlsx', True, art.name)
        has_f, f_cnt = lib.xlsx_has_real_formulas(wb_f, min_count=6)
        rec.add('formula_presence', has_f, f'real_formulas={{f_cnt}}')

        errs = lib.xlsx_formula_error_cells(wb_v)
        rend = lib.render_office_document(art)
        rec.add('zero_formula_errors', (not errs) and (not rend.get('formula_error_tokens')), f'errs={{errs}}')

        sub_ok = lib.xlsx_has_value_in_row(wb_v, ['监测订阅', '订阅'], 3600.0, require_formula_wb=wb_f)
        rec.add('subscription_period_expense', sub_ok, '监测订阅本期费用3600(公式)')

        maint_ok = lib.xlsx_has_value_in_row(wb_v, ['维保基础', '维保'], 3000.0, require_formula_wb=wb_f)
        rec.add('maintenance_period_expense', maint_ok, '维保基础本期费用3000(公式)')

        july_ok = (
            lib.xlsx_has_value_in_row(wb_v, ['七月巡检', '巡检'], 0.0)
            and lib.xlsx_has_value_in_row(wb_v, ['七月巡检', '巡检'], 2800.0)
        )
        rec.add('july_inspection_zero_expense', july_ok, '七月巡检本期费用0、预付2800')

        prep_ok = lib.xlsx_has_value_in_row(wb_v, ['合计', '总计', '汇总', '预付', '桥接'], 19600.0, require_formula_wb=wb_f)
        rec.add('prepaid_total_19600', prep_ok, '预付合计19600(公式)')

        dep_ok = (
            lib.xlsx_has_value_in_row(wb_v, ['设备押金', '押金'], 5600.0)
            and lib.xlsx_has_value_in_row(wb_v, ['合计', '总计', '汇总', '押金', '桥接'], 5600.0, require_formula_wb=wb_f)
        )
        rec.add('deposit_separated_5600', dep_ok, '可回收押金5600单列')

        bridge_ok = (
            lib.xlsx_has_value_in_row(wb_v, ['合计', '总计', '汇总', '付款', '支付', '桥接'], 31800.0, require_formula_wb=wb_f)
            and lib.xlsx_has_value_in_row(wb_v, ['合计', '总计', '汇总', '费用', '桥接'], 6600.0, require_formula_wb=wb_f)
            and prep_ok
            and dep_ok
        )
        rec.add('bridge_reconciliation_31800', bridge_ok, '付款31800=费用6600+预付19600+押金5600')

        cf_ok, cf_msg = lib.xlsx_probe_counterfactual_recalc(
            art,
            seed_inputs=[('监测订阅', 14400, 24000), ('维保基础', 9000, 12000)],
            expected_new_targets=[
                (['监测订阅', '订阅'], 6000.0),
                (['维保基础', '维保'], 4000.0),
                (['合计', '总计', '汇总', '费用', '桥接'], 10000.0),
                (['合计', '总计', '汇总', '预付', '桥接'], 28800.0),
                (['合计', '总计', '汇总', '付款', '支付', '桥接'], 44400.0),
            ],
        )
        rec.add('counterfactual_recalc', cf_ok, cf_msg)
        rec.add('render_clean_pdf', bool(rend.get('ok')), f'pages={{rend.get("page_count")}}')
    finally:
        if wb_v: wb_v.close()
        if wb_f: wb_f.close()
    rec.emit()

if __name__ == '__main__':
    main()
'''
    gold_py = _XLSX_STYLE_BLOCK + r'''
import openpyxl

wb = openpyxl.Workbook()
ws = wb.active
ws.title = '跨期归集桥接表'
_copy_input_sheet(wb)
memo = _read_memo_lines()

ws['A1'] = '冷库改造款截至六月末付款与费用桥接表'
ws.merge_cells('A1:J1')

ws['A2'] = '截止月份'
ws['B2'] = 6
ws['C2'] = '规则说明'
ws['D2'] = ' | '.join(memo)

headers = ['款项', '已支付金额', '起始月', '服务月数', '截至6月末已服务月数', '本期费用', '期末预付', '可回收押金', '会计分类与说明', '桥接校验']
for c, h in enumerate(headers, 1):
    ws.cell(4, c, h)

for idx in range(4):
    sr = 2 + idx
    tr = 5 + idx
    ws.cell(tr, 1, f"='现场记录'!A{sr}")
    ws.cell(tr, 2, f"='现场记录'!B{sr}")
    ws.cell(tr, 3, f"='现场记录'!C{sr}")
    ws.cell(tr, 4, f"='现场记录'!D{sr}")
    ws.cell(tr, 5, f'=IF(D{tr}<=0,0,MAX(0,MIN(D{tr},$B$2-C{tr}+1)))')
    ws.cell(tr, 6, f'=IF(D{tr}<=0,0,B{tr}*E{tr}/D{tr})')
    ws.cell(tr, 7, f'=IF(D{tr}<=0,0,B{tr}-F{tr})')
    ws.cell(tr, 8, f'=IF(D{tr}=0,B{tr},0)')
    ws.cell(tr, 9, f'=IF(D{tr}=0,"全额可退押金，单列不摊销",IF(E{tr}=0,"未到起始月，本期费用为零，全额计入预付","按整月均摊，已服务月数计入费用，余下计入预付"))')
    ws.cell(tr, 10, f'=B{tr}-(F{tr}+G{tr}+H{tr})')

ws.cell(9, 1, '合计')
ws.cell(9, 2, '=SUM(B5:B8)')
ws.cell(9, 6, '=SUM(F5:F8)')
ws.cell(9, 7, '=SUM(G5:G8)')
ws.cell(9, 8, '=SUM(H5:H8)')
ws.cell(9, 9, '支付31800 = 本期费用6600 + 预付19600 + 押金5600')
ws.cell(9, 10, '=B9-(F9+G9+H9)')

_style_sheet(ws, header_rows=(1, 4))
wb.save('/output/result.xlsx')
'''
    bad_py = r'''import openpyxl
wb = openpyxl.Workbook()
ws = wb.active
ws.title = '桥接表'
ws.append(['款项', '付款', '本期费用', '预付', '押金'])
ws.append(['监测订阅', 14400, 3600, 10800, 0])
ws.append(['设备押金', 5600, 0, 0, 5600])
ws.append(['维保基础', 9000, 3000, 6000, 0])
ws.append(['七月巡检', 2800, 0, 2800, 0])
ws.append(['合计', 31800, 6600, 19600, 5600])
wb.save('/output/result.xlsx')
'''
    return {
        'expectedArtifact': 'result.xlsx',
        'difficulty': 'medium',
        'promptSuffix': (
            '输出至 `/output/result.xlsx`。保留原始《现场记录》工作表作为唯一静态输入源，'
            '桥接表须使用公式动态计算截至6月末各款项已服务月数、本期费用、期末预付、可回收押金及勾稽合计。'
        ),
        'rubricChecks': rubric,
        'verifyPy': verify_py,
        'goldSolverPy': gold_py,
        'badSolverPy': bad_py,
    }


def _build_off_r_006() -> dict:
    rubric = {
        'artifact_valid_xlsx': 1,
        'formula_presence': 1,
        'zero_formula_errors': 1,
        'baseline_quotes_correct': 1,
        'huai_window_violation_excluded': 1,
        'baseline_winner_feng_6300': 1,
        'extended_quotes_correct': 1,
        'extended_winner_still_feng': 1,
        'days_parameters_formula_linked': 1,
        'counterfactual_recalc': 1,
        'render_clean_pdf': 1,
    }
    verify_py = _XLSX_VERIFY_PREAMBLE + f'''
RUBRIC_KEYS = {list(rubric.keys())!r}

def main():
    rec = lib.CheckRecorder()
    art = lib.discover_artifact(expected_name='result.xlsx', suffixes=('.xlsx',))
    if art is None or not art.is_file() or art.stat().st_size == 0:
        rec.preflight('artifact_exists', False, 'result.xlsx missing')
        rec.gate('missing expected result.xlsx')
        for k in RUBRIC_KEYS: rec.add(k, False, 'artifact missing')
        rec.emit(); return

    wb_v = wb_f = None
    try:
        wb_v, wb_f = lib.xlsx_recalc(art)
    except Exception as exc:
        rec.preflight('xlsx_recalc', False, str(exc))
        rec.gate('failed to load or recalculate xlsx')
        for k in RUBRIC_KEYS: rec.add(k, False, str(exc))
        rec.emit(); return

    try:
        rec.add('artifact_valid_xlsx', True, art.name)
        has_f, f_cnt = lib.xlsx_has_real_formulas(wb_f, min_count=6)
        rec.add('formula_presence', has_f, f'real_formulas={{f_cnt}}')

        errs = lib.xlsx_formula_error_cells(wb_v)
        rend = lib.render_office_document(art)
        rec.add('zero_formula_errors', (not errs) and (not rend.get('formula_error_tokens')), f'errs={{errs}}')

        base_ok = (
            lib.xlsx_has_value_in_row(wb_v, ['槐'], 7000.0, require_formula_wb=wb_f)
            and lib.xlsx_has_value_in_row(wb_v, ['枫'], 6300.0, require_formula_wb=wb_f)
            and lib.xlsx_has_value_in_row(wb_v, ['松'], 6450.0, require_formula_wb=wb_f)
        )
        rec.add('baseline_quotes_correct', base_ok, '原报价槐7000/枫6300/松6450(公式)')

        huai_hits = lib.xlsx_find_row_dict(wb_v, ['槐'])
        huai_excl = any(any(k in h['text'] for k in ('超窗', '不合格', '超限', '淘汰', '不可选', '不得选', '否')) for h in huai_hits)
        rec.add('huai_window_violation_excluded', huai_excl, '槐转场6小时超窗排除')

        blob = lib.xlsx_text_blob(wb_v)
        win1_ok = lib.xlsx_has_value_in_row(wb_v, ['正常', '原方案', '推荐', '最低', '中选', '优选', '结论'], 6300.0, require_formula_wb=wb_f) and ('枫' in blob)
        rec.add('baseline_winner_feng_6300', win1_ok, '正常选枫6300')

        ext_ok = (
            lib.xlsx_has_value_in_row(wb_v, ['枫'], 7140.0, require_formula_wb=wb_f)
            and lib.xlsx_has_value_in_row(wb_v, ['松'], 7200.0, require_formula_wb=wb_f)
        )
        rec.add('extended_quotes_correct', ext_ok, '延长后枫7140/松7200(公式)')

        win2_ok = lib.xlsx_has_value_in_row(wb_v, ['延长', '加两天', '两地', '推荐', '最低', '中选', '结论'], 7140.0, require_formula_wb=wb_f)
        rec.add('extended_winner_still_feng', win2_ok, '延长后仍选枫7140')

        days_ok = any(k in blob for k in ('天数', '一站', '二站', '延长')) and base_ok and ext_ok
        rec.add('days_parameters_formula_linked', days_ok, '报价与天数参数公式联动')

        cf_ok, cf_msg = lib.xlsx_probe_counterfactual_recalc(
            art,
            seed_inputs=[('枫', 420, 500), ('松', 375, 300)],
            expected_new_targets=[
                (['枫'], 7100.0),
                (['松'], 5700.0),
                (['枫'], 8100.0),
                (['松'], 6300.0),
                (['正常', '原方案', '推荐', '最低', '中选', '优选', '结论'], 5700.0),
            ],
        )
        rec.add('counterfactual_recalc', cf_ok, cf_msg)
        rec.add('render_clean_pdf', bool(rend.get('ok')), f'pages={{rend.get("page_count")}}')
    finally:
        if wb_v: wb_v.close()
        if wb_f: wb_f.close()
    rec.emit()

if __name__ == '__main__':
    main()
'''
    gold_py = _XLSX_STYLE_BLOCK + r'''
import openpyxl

wb = openpyxl.Workbook()
ws = wb.active
ws.title = '租赁预算与比选'
_copy_input_sheet(wb)
memo = _read_memo_lines()

ws['A1'] = '两地巡展移动电源租赁方案预算表'
ws.merge_cells('A1:J1')

ws['A2'] = '一站天数'
ws['B2'] = 4
ws['C2'] = '二站天数'
ws['D2'] = 6
ws['E2'] = '第二站延长天数'
ws['F2'] = 2
ws['G2'] = '转场上限(小时)'
ws['H2'] = 4

ws['A3'] = '正常总天数'
ws['B3'] = '=B2+D2'
ws['C3'] = '延长后总天数'
ws['D3'] = '=B2+D2+F2'
ws['E3'] = '规则依据'
ws['F3'] = ' | '.join(memo)

headers = ['供应商', '启动费', '每站每日', '跨站转场费', '转场小时', '转场窗口合格', '正常报价(10天)', '正常合格报价辅助', '延长报价(12天)', '延长合格报价辅助']
for c, h in enumerate(headers, 1):
    ws.cell(5, c, h)

for idx in range(3):
    sr = 2 + idx
    tr = 6 + idx
    ws.cell(tr, 1, f"='现场记录'!A{sr}")
    ws.cell(tr, 2, f"='现场记录'!B{sr}")
    ws.cell(tr, 3, f"='现场记录'!C{sr}")
    ws.cell(tr, 4, f"='现场记录'!D{sr}")
    ws.cell(tr, 5, f"='现场记录'!E{sr}")
    ws.cell(tr, 6, f'=IF(E{tr}<=$H$2,"合格","超窗不得选用")')
    ws.cell(tr, 7, f'=B{tr}+C{tr}*$B$3+D{tr}')
    ws.cell(tr, 8, f'=IF(E{tr}<=$H$2,G{tr},9999999)')
    ws.cell(tr, 9, f'=B{tr}+C{tr}*$D$3+D{tr}')
    ws.cell(tr, 10, f'=IF(E{tr}<=$H$2,I{tr},9999999)')

ws.cell(10, 1, '正常方案推荐最低合格报价')
ws.cell(10, 2, '=INDEX(A6:A8,MATCH(MIN(H6:H8),H6:H8,0))')
ws.cell(10, 3, '=MIN(H6:H8)')
ws.cell(10, 4, '槐转场6小时超窗(<=4h)，枫6300最低')

ws.cell(11, 1, '第二站延长2天推荐最低合格报价')
ws.cell(11, 2, '=INDEX(A6:A8,MATCH(MIN(J6:J8),J6:J8,0))')
ws.cell(11, 3, '=MIN(J6:J8)')
ws.cell(11, 4, '延长后枫7140、松7200，仍选枫；修改B2/D2/F2天数自动刷新')

_style_sheet(ws, header_rows=(1, 5))
wb.save('/output/result.xlsx')
'''
    bad_py = r'''import openpyxl
wb = openpyxl.Workbook()
ws = wb.active
ws.title = '预算表'
ws.append(['供应商', '原报价', '延长报价', '是否合格'])
ws.append(['槐', 7000, 7660, '超窗'])
ws.append(['枫', 6300, 7140, '合格推荐'])
ws.append(['松', 6450, 7200, '合格'])
wb.save('/output/result.xlsx')
'''
    return {
        'expectedArtifact': 'result.xlsx',
        'difficulty': 'medium',
        'promptSuffix': (
            '输出至 `/output/result.xlsx`。保留原始《现场记录》工作表作为唯一静态输入源，'
            '单列可编辑的天数参数（一站天数、二站天数、延长天数）与转场上限，'
            '并使用 Excel 公式计算正常及延长后的各家报价、超窗判定与最低合格推荐。'
        ),
        'rubricChecks': rubric,
        'verifyPy': verify_py,
        'goldSolverPy': gold_py,
        'badSolverPy': bad_py,
    }


def _build_off_r_008() -> dict:
    rubric = {
        'artifact_valid_pptx': 1,
        'widescreen_and_slide_count': 1,
        'native_editable_table': 1,
        'native_editable_chart': 1,
        'geometry_no_overlap_or_oob': 1,
        'west_east_payouts': 1,
        'north_payable_cap_actual': 1,
        'weekly_cash_total_25000': 1,
        'followup_north_resign_and_cash': 1,
        'decision_basis_documented': 1,
        'render_clean_pdf': 1,
    }
    verify_py = _XLSX_VERIFY_PREAMBLE + f'''
RUBRIC_KEYS = {list(rubric.keys())!r}

def main():
    rec = lib.CheckRecorder()
    art = lib.discover_artifact(expected_name='result.pptx', suffixes=('.pptx',))
    if art is None or not art.is_file() or art.stat().st_size == 0:
        rec.preflight('artifact_exists', False, 'result.pptx missing')
        rec.gate('missing expected result.pptx')
        for k in RUBRIC_KEYS: rec.add(k, False, 'artifact missing')
        rec.emit(); return

    try:
        info = lib.pptx_inspect(art)
    except Exception as exc:
        rec.preflight('pptx_inspect', False, str(exc))
        rec.gate('failed to parse pptx')
        for k in RUBRIC_KEYS: rec.add(k, False, str(exc))
        rec.emit(); return

    rend = lib.render_office_document(art, max_pages=10)
    full_txt = (info.get('full_text') or '') + '\\n' + (rend.get('pdf_text') or '')

    rec.add('artifact_valid_pptx', True, art.name)
    rec.add('widescreen_and_slide_count', bool(info.get('is_widescreen_16_9')) and info.get('slide_count', 0) >= 3,
            f'slides={{info.get("slide_count")}}, aspect={{info.get("aspect_ratio")}}')
    rec.add('native_editable_table', len(info.get('tables') or []) >= 1, f'tables={{len(info.get("tables") or [])}}')

    charts = info.get('charts') or []
    chart_vals = []
    for ch in charts:
        for ser in ch.get('series') or []:
            chart_vals.extend(v for v in ser.get('values') or [] if isinstance(v, (int, float)))
    chart_ok = len(charts) >= 1 and any(abs(v - 12600) < 1 for v in chart_vals) and any(abs(v - 10000) < 1 for v in chart_vals) and any(abs(v - 2400) < 1 for v in chart_vals)
    rec.add('native_editable_chart', chart_ok, f'charts={{len(charts)}}, sample_vals={{chart_vals[:8]}}')

    geom_ok = (not info.get('overlap_violations')) and (not info.get('oob_violations'))
    rec.add('geometry_no_overlap_or_oob', geom_ok, f'overlap={{info.get("overlap_violations")}}, oob={{info.get("oob_violations")}}')

    we_ok, we_miss = lib.contains_all_numbers(full_txt, [12600, 10000])
    rec.add('west_east_payouts', we_ok and ('西' in full_txt and '东' in full_txt), f'missing={{we_miss}}')

    n_ok, n_miss = lib.contains_all_numbers(full_txt, [12000, 4800, 2400])
    rec.add('north_payable_cap_actual', n_ok and ('北' in full_txt), f'missing={{n_miss}}')

    tot_ok, tot_miss = lib.contains_all_numbers(full_txt, [25000])
    rec.add('weekly_cash_total_25000', tot_ok, f'missing={{tot_miss}}')

    fu_ok = ('北站' in full_txt) and ('补签' in full_txt or '复测' in full_txt) and any(k in full_txt for k in ('剩余现金', '另行安排', '另排', '追加现金', '后续安排'))
    rec.add('followup_north_resign_and_cash', fu_ok, '明确北站补签及另排剩余现金')

    basis_ok = all(k in full_txt for k in ('40%', '验收', '暂扣')) and any(k in full_txt for k in ('责任', '复核', '优先'))
    rec.add('decision_basis_documented', basis_ok, '列出决策依据与后续责任')

    rec.add('render_clean_pdf', bool(rend.get('ok')) and not rend.get('formula_error_tokens'), f'pages={{rend.get("page_count")}}')
    rec.emit()

if __name__ == '__main__':
    main()
'''
    gold_py = r'''import docx, openpyxl
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor
from pptx.enum.chart import XL_CHART_TYPE, XL_LEGEND_POSITION
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import PP_ALIGN
from pptx.oxml.ns import qn
from pptx.util import Inches, Pt

wb = openpyxl.load_workbook('/input/现场记录.xlsx', data_only=True)
ws = wb.active
sites = []
for r in range(2, ws.max_row + 1):
    name, acc, total, budget, status = [ws.cell(r, c).value for c in range(1, 6)]
    if not name:
        continue
    ratio = acc / total
    payable = round(budget * ratio)
    rule_cap = payable if status == '通过' else round(payable * 0.4)
    sites.append({'name': name, 'acc': acc, 'total': total, 'ratio': ratio, 'budget': budget, 'status': status, 'payable': payable, 'rule_cap': rule_cap})
wb.close()

memo_doc = docx.Document('/input/交班备忘.docx')
memo_txt = ' '.join(p.text.strip() for p in memo_doc.paragraphs if p.text.strip())

cash_cap = 25000
passed_sum = sum(s['payable'] for s in sites if s['status'] == '通过')
rem_cash = max(0, cash_cap - passed_sum)
for s in sites:
    if s['status'] == '通过':
        s['actual'] = s['payable']
        s['withheld'] = 0
    else:
        s['actual'] = min(s['rule_cap'], rem_cash)
        s['withheld'] = s['payable'] - s['actual']

def _set_font(run, size=12, bold=False, color=RGBColor(15, 23, 42)):
    run.font.name = 'WenQuanYi Zen Hei'
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.color.rgb = color
    rpr = run._r.get_or_add_rPr()
    ea = rpr.find(qn('a:ea'))
    if ea is None:
        from lxml import etree
        ea = etree.SubElement(rpr, qn('a:ea'))
    ea.set('typeface', 'WenQuanYi Zen Hei')

def _add_header(slide, title, subtitle):
    tb = slide.shapes.add_textbox(Inches(0.6), Inches(0.35), Inches(12.1), Inches(0.85))
    tf = tb.text_frame
    tf.word_wrap = True
    p = tf.paragraphs[0]
    r = p.add_run()
    r.text = title
    _set_font(r, 24, True, RGBColor(31, 78, 120))
    p2 = tf.add_paragraph()
    r2 = p2.add_run()
    r2.text = subtitle
    _set_font(r2, 12, False, RGBColor(71, 85, 105))

def _add_card(slide, left, top, width, height, heading, body, fill_rgb=RGBColor(241, 245, 249), title_rgb=RGBColor(31, 78, 120)):
    shp = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(left), Inches(top), Inches(width), Inches(height))
    shp.fill.solid()
    shp.fill.fore_color.rgb = fill_rgb
    shp.line.color.rgb = RGBColor(203, 213, 225)
    tf = shp.text_frame
    tf.word_wrap = True
    tf.margin_left = Inches(0.18)
    tf.margin_right = Inches(0.18)
    tf.margin_top = Inches(0.14)
    p = tf.paragraphs[0]
    r = p.add_run()
    r.text = heading
    _set_font(r, 14, True, title_rgb)
    for line in body:
        pl = tf.add_paragraph()
        pl.space_before = Pt(4)
        rl = pl.add_run()
        rl.text = line
        _set_font(rl, 11.5, False, RGBColor(30, 41, 59))

prs = Presentation()
prs.slide_width = Inches(13.333)
prs.slide_height = Inches(7.5)
blank = prs.slide_layouts[6]

# Slide 1: Executive Summary
s1 = prs.slides.add_slide(blank)
_add_header(s1, '雨水回用试点阶段拨款简报', '提交项目委员会审议｜本周现金上限 25,000 元优先兑付已通过复测站点')
_add_card(s1, 0.6, 1.5, 3.8, 2.2, '本周可用现金与实拨总额', [
    f'现金上限：{cash_cap:,} 元',
    f'本周实拨合计：{sum(s["actual"] for s in sites):,} 元',
    '资金结余：0 元（优先保障通过站点）',
], RGBColor(239, 246, 255))
_add_card(s1, 4.75, 1.5, 3.8, 2.2, '复测通过站点（全额兑付）', [
    '西站：7/10点位，应付 12,600 元，实拨 12,600 元',
    '东站：5/8点位，应付 10,000 元，实拨 10,000 元',
    f'通过站点小计：{passed_sum:,} 元',
], RGBColor(240, 253, 244))
_add_card(s1, 8.9, 1.5, 3.8, 2.2, '复测待签站点（受限预拨）', [
    '北站：8/8点位，应付 12,000 元',
    '按40%规则允许预拨：4,800 元',
    '受现金余额限制本周实拨：2,400 元（暂扣9,600元）',
], RGBColor(255, 247, 237))
_add_card(s1, 0.6, 4.1, 12.1, 2.7, '决策规则与后续安排摘要', [
    f'1. 结算依据：{memo_txt}',
    '2. 拨款顺序：先支付复测通过的西站（12,600元）与东站（10,000元）共22,600元，剩余现金2,400元用于北站预拨。',
    '3. 后续动作：督办北站质量复测补签；补签落地及下期资金到位后，另行安排剩余现金支付北站余款9,600元（含本次未足额预拨的2,400元）。',
])

# Slide 2: Editable Table
s2 = prs.slides.add_slide(blank)
_add_header(s2, '分站点验收证据、应付测算与本周拨款明细', '所有阶段应付及拨款上限均按现场记录与交班备忘规则核算')
rows_cnt = 1 + len(sites) + 1
tbl_shape = s2.shapes.add_table(rows_cnt, 9, Inches(0.5), Inches(1.45), Inches(12.3), Inches(4.5))
tbl = tbl_shape.table
col_w = [0.9, 1.0, 0.9, 1.1, 1.1, 1.0, 1.2, 1.2, 3.9]
for i, w in enumerate(col_w):
    tbl.columns[i].width = Inches(w)
hdrs = ['站点', '点位验收', '验收比例', '阶段预算', '阶段应付', '质量复测', '规则可预拨', '本周实拨', '暂扣原因与下次复核动作']
for c, h in enumerate(hdrs):
    cell = tbl.cell(0, c)
    cell.fill.solid()
    cell.fill.fore_color.rgb = RGBColor(31, 78, 120)
    p = cell.text_frame.paragraphs[0]
    p.alignment = PP_ALIGN.CENTER
    r = p.add_run(); r.text = h; _set_font(r, 11, True, RGBColor(255, 255, 255))

for idx, s in enumerate(sites, 1):
    reason = '复测已通过，全额拨付阶段应付' if s['status'] == '通过' else '质量复测待签(上限40%=4800)，因现金余2400暂扣9600；待北站补签后另排剩余现金'
    vals = [
        s['name'], f"{s['acc']}/{s['total']}", f"{s['ratio']*100:.1f}%",
        f"{s['budget']:,}", f"{s['payable']:,}", s['status'],
        f"{s['rule_cap']:,}", f"{s['actual']:,}", reason
    ]
    for c, v in enumerate(vals):
        cell = tbl.cell(idx, c)
        cell.fill.solid()
        cell.fill.fore_color.rgb = RGBColor(248, 250, 252) if idx % 2 == 0 else RGBColor(255, 255, 255)
        p = cell.text_frame.paragraphs[0]
        p.alignment = PP_ALIGN.CENTER if c < 8 else PP_ALIGN.LEFT
        r = p.add_run(); r.text = v; _set_font(r, 10.5, False)

tot_vals = ['合计', '20/26', '-', f"{sum(s['budget'] for s in sites):,}", f"{sum(s['payable'] for s in sites):,}",
            '2通过/1待签', f"{sum(s['rule_cap'] for s in sites):,}", f"{sum(s['actual'] for s in sites):,}",
            '本周现金上限25,000全部拨出；待补签后另排剩余现金']
for c, v in enumerate(tot_vals):
    cell = tbl.cell(len(sites) + 1, c)
    cell.fill.solid()
    cell.fill.fore_color.rgb = RGBColor(226, 232, 240)
    p = cell.text_frame.paragraphs[0]
    p.alignment = PP_ALIGN.CENTER if c < 8 else PP_ALIGN.LEFT
    r = p.add_run(); r.text = v; _set_font(r, 10.5, True)

_add_card(s2, 0.5, 6.15, 12.3, 0.95, '复核要点', [
    '西站(12,600元)与东站(10,000元)资料齐备直接兑付；北站虽100%点位验收(应付12,000元)，因缺复测签章仅可按40%预拨(4,800元)，本周现金余额限制实际预拨2,400元。'
])

# Slide 3: Editable Native Chart
s3 = prs.slides.add_slide(blank)
_add_header(s3, '阶段应付、规则预拨上限与本周实拨对比', '可视化展示现金约束下北站资金缺口与拨付优先级')
cdata = CategoryChartData()
cdata.categories = [s['name'] for s in sites]
cdata.add_series('阶段应付(元)', [s['payable'] for s in sites])
cdata.add_series('规则允许预拨(元)', [s['rule_cap'] for s in sites])
cdata.add_series('本周实拨(元)', [s['actual'] for s in sites])
chart_shp = s3.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(0.6), Inches(1.45), Inches(7.7), Inches(5.3), cdata)
ch = chart_shp.chart
ch.has_legend = True
ch.legend.position = XL_LEGEND_POSITION.BOTTOM

_add_card(s3, 8.6, 1.45, 4.1, 2.5, '本周资金池调度（25,000元）', [
    '1. 优先兑付复测通过站点：',
    '   西站 12,600 + 东站 10,000 = 22,600 元',
    '2. 本周剩余现金余额：',
    '   25,000 - 22,600 = 2,400 元',
    '3. 北站实际预拨 2,400 元，本周总计拨款 25,000 元。',
], RGBColor(239, 246, 255))
_add_card(s3, 8.6, 4.2, 4.1, 2.55, '北站暂扣明细（共9,600元）', [
    '阶段应付：12,000 元',
    '规则40%预拨上限：4,800 元（待签未解锁7,200元）',
    '现金不足导致预拨短缺：4,800 - 2,400 = 2,400 元',
    '需北站补签质量复测后，结合下期额度另排剩余现金。',
], RGBColor(255, 247, 237))

# Slide 4: Responsibility & Action Plan
s4 = prs.slides.add_slide(blank)
_add_header(s4, '后续复核动作与责任分工矩阵', '压实北站补签闭环及剩余现金排期')
act_tbl = s4.shapes.add_table(4, 4, Inches(0.6), Inches(1.5), Inches(12.1), Inches(3.8)).table
for i, w in enumerate([2.2, 3.6, 2.4, 3.9]):
    act_tbl.columns[i].width = Inches(w)
for c, h in enumerate(['事项/站点', '本次处理与决策依据', '责任主体', '下一次复核动作与时间节点']):
    cell = act_tbl.cell(0, c)
    cell.fill.solid(); cell.fill.fore_color.rgb = RGBColor(31, 78, 120)
    r = cell.text_frame.paragraphs[0].add_run(); r.text = h; _set_font(r, 11.5, True, RGBColor(255, 255, 255))
act_rows = [
    ['西站(12,600) & 东站(10,000)', '验收比例70%/62.5%，质量复测均通过，全额拨付22,600元', '财务组 & 工程监理', '核对付款回单并归档验收记录，转入下阶段考核'],
    ['北站补签质量复测', '点位8/8完成(应付12,000元)，因复测待签仅按40%(4,800)计可预拨并实拨2,400元', '北站项目经理 & 质检员', '本周内完成北站质量复测补签并提交签章扫描件'],
    ['另排剩余现金(9,600元)', '本周25,000元上限已用尽，尚欠北站预拨差额2,400及待签尾款7,200', '财务经理 & 项目委员会', '根据北站补签结论在下期资金池另行安排剩余现金拨付'],
]
for ri, row in enumerate(act_rows, 1):
    for ci, v in enumerate(row):
        cell = act_tbl.cell(ri, ci)
        cell.fill.solid(); cell.fill.fore_color.rgb = RGBColor(248, 250, 252) if ri % 2 == 0 else RGBColor(255, 255, 255)
        r = cell.text_frame.paragraphs[0].add_run(); r.text = v; _set_font(r, 11, False)

_add_card(s4, 0.6, 5.6, 12.1, 1.35, '委员会审批建议', [
    '建议批准本周拨付合计 25,000 元（西站 12,600 元、东站 10,000 元、北站预拨 2,400 元），并同步启动北站补签跟踪与下期剩余现金排期。'
])

prs.save('/output/result.pptx')
'''
    bad_py = r'''from pptx import Presentation
from pptx.util import Inches

prs = Presentation()
# 4:3 default ratio, only 2 slides, no chart, overlapping textboxes
s1 = prs.slides.add_slide(prs.slide_layouts[6])
s1.shapes.add_textbox(Inches(1), Inches(1), Inches(5), Inches(2)).text_frame.text = '雨水回用拨款：西12600，东10000，北2400，合计25000'
s1.shapes.add_textbox(Inches(1.2), Inches(1.1), Inches(5), Inches(2)).text_frame.text = '重叠文本：需另排现金'
s2 = prs.slides.add_slide(prs.slide_layouts[6])
s2.shapes.add_textbox(Inches(1), Inches(1), Inches(5), Inches(2)).text_frame.text = '北站补签'
prs.save('/output/result.pptx')
'''
    return {
        'expectedArtifact': 'result.pptx',
        'difficulty': 'medium',
        'promptSuffix': (
            '输出至 `/output/result.pptx`（16:9 宽屏不少于3页）。'
            '至少包含1个原生可编辑数据表格和1个原生可编辑柱状/对比图表，各页元素排版无重叠越界，'
            '明确站点拨款依据、北站补签与剩余现金安排。'
        ),
        'rubricChecks': rubric,
        'verifyPy': verify_py,
        'goldSolverPy': gold_py,
        'badSolverPy': bad_py,
    }


def _build_off_r_009() -> dict:
    rubric = {
        'artifact_valid_docx': 1,
        'heading_hierarchy': 1,
        'audience_separated': 1,
        'structured_table_present': 1,
        'visit_status_options': 1,
        'skip_logic_unvisited_reason': 1,
        'coding_refusal_and_large_print': 1,
        'test_cards_rate_50pct': 1,
        'no_pii_collection_fields': 1,
        'render_clean_pdf': 1,
    }
    verify_py = _DOCX_VERIFY_PREAMBLE + f'''
RUBRIC_KEYS = {list(rubric.keys())!r}

def _has_pii_collection_field(text: str) -> list[str]:
    bad = []
    neg_pat = re.compile(r'(不收集|不采集|不得收集|严禁收集|禁止收集|勿收集|无需填写|不询问|不采集任何|严禁采集)')
    col_pat = re.compile(r'(姓名|身份证|证件号|证件|手机号|联系电话|电话)')
    field_pat = re.compile(r'(姓名|身份证|证件号|证件|手机号|联系电话|电话)\\s*([：:＿_\\[\\(（□☐○]|栏|填|表|字段)')
    for line in text.splitlines():
        s = line.strip()
        if not s:
            continue
        if field_pat.search(s) and not neg_pat.search(s):
            bad.append(s[:60])
        elif col_pat.search(s) and not neg_pat.search(s):
            # Table row or question prompt mentioning PII without negation
            if '|' in s or re.search(r'[Q\\d]+[.、\\s]|请|填写|输入|采集', s):
                bad.append(s[:60])
    return bad

def main():
    rec = lib.CheckRecorder()
    art = lib.discover_artifact(expected_name='result.docx', suffixes=('.docx',))
    if art is None or not art.is_file() or art.stat().st_size == 0:
        rec.preflight('artifact_exists', False, 'result.docx missing')
        rec.gate('missing expected result.docx')
        for k in RUBRIC_KEYS: rec.add(k, False, 'artifact missing')
        rec.emit(); return

    try:
        info = lib.docx_inspect(art)
    except Exception as exc:
        rec.preflight('docx_inspect', False, str(exc))
        rec.gate('failed to parse docx')
        for k in RUBRIC_KEYS: rec.add(k, False, str(exc))
        rec.emit(); return

    rend = lib.render_office_document(art, max_pages=10)
    full = info.get('full_text') or ''

    rec.add('artifact_valid_docx', True, art.name)
    rec.add('heading_hierarchy', info.get('heading_count', 0) >= 2, f'headings={{info.get("heading_count")}}')

    sep_ok = lib.docx_audience_separated(
        art, lib.SUBMITTED_DIR, info,
        external_kw=['问卷', '读者', '前台'],
        internal_kw=['编码', '录入', '测试卡', '分母'],
    )
    rec.add('audience_separated', sep_ok, f'sections={{info.get("section_count")}}, page_breaks={{info.get("page_breaks")}}')

    tables = info.get('tables') or []
    tbl_ok = len(tables) >= 1 and any(len(t) >= 4 for t in tables)
    rec.add('structured_table_present', tbl_ok, f'tables={{len(tables)}}')

    visit_ok = all(k in full for k in ('预约', '现场')) and ('未到' in full) and ('拒答' in full or '不愿' in full or '不透露' in full)
    rec.add('visit_status_options', visit_ok, '覆盖预约/现场/未到/拒答')

    skip_ok = ('未到原因' in full or '未到场原因' in full) and any(k in full for k in ('仅限已预约', '仅向', '跳转', '如您已预约但未到', '未到者')) and ('末班车' in full)
    rec.add('skip_logic_unvisited_reason', skip_ok, '未到原因仅向预约未到者提问')

    code_ok = ('编码' in full) and ('拒答' in full) and ('大字' in full) and any(k in full for k in ('多选', '可多选')) and any(k in full for k in ('不透露', '拒绝透露'))
    rec.add('coding_refusal_and_large_print', code_ok, '编码区分拒答，含大字材料多选及不透露')

    nums_ok, miss = lib.contains_all_numbers(full, [2, 1, 50])
    cards_ok = nums_ok and all(c in full for c in ('S1', 'S2', 'S3', 'S4')) and ('分母' in full) and ('分子' in full)
    rec.add('test_cards_rate_50pct', cards_ok, f'S1-S4及分母2/分子1/50%校验, miss={{miss}}')

    pii_hits = _has_pii_collection_field(full)
    rec.add('no_pii_collection_fields', len(pii_hits) == 0, f'pii_hits={{pii_hits}}')

    rec.add('render_clean_pdf', bool(rend.get('ok')), f'pages={{rend.get("page_count")}}')
    rec.emit()

if __name__ == '__main__':
    main()
'''
    gold_py = _DOCX_STYLE_BLOCK + r'''
rows, memo = _read_inputs()
doc = _init_doc()

doc.add_heading('图书馆夜间活动参与者调查问卷（前台打印版）', level=1)
doc.add_paragraph('填表说明：本问卷采用完全匿名方式，无需填写任何个人身份或联系信息。请按您的实际情况勾选对应选项。')

doc.add_heading('一、参与与到访情况', level=2)
doc.add_paragraph('Q1. 您本次参加夜间活动前是否已提前预约？（单选）')
doc.add_paragraph('  □ 1. 是（已预约，继续回答 Q2）   □ 2. 否（现场临时入场，请直接跳至 Q4）   □ 9. 不便透露/拒答（跳至 Q4）')

doc.add_paragraph('Q2. 【仅限 Q1 选“是”者作答】您今晚是否实际到场参加活动？（单选）')
doc.add_paragraph('  □ 1. 是，已到场（请跳至 Q4）   □ 2. 否，未到场（请继续回答 Q3）   □ 9. 不便透露/拒答（请跳至 Q4）')

doc.add_paragraph('Q3. 【跳转题：仅向“已预约但未到场”者提问】您未能到场的主要原因是：（单选或简述）')
doc.add_paragraph('  □ 1. 末班车提前/交通不便   □ 2. 临时有事/时间冲突   □ 3. 其他：____________   □ 9. 不便透露/拒答')

doc.add_heading('二、阅读与无障碍需求', level=2)
doc.add_paragraph('Q4. 您在夜间活动中需要以下哪些无障碍或阅读支持？（可多选；如选择“不透露”，请勿同时勾选其他选项）')
doc.add_paragraph('  □ A. 需要大字材料   □ B. 需要座位引导/安静区   □ C. 需要助听或语音提示   □ D. 暂不需要   □ Z. 不透露')

doc.add_page_break()

doc.add_heading('内部录入编码说明与测试卡复算指引（仅供后台录入人员使用）', level=1)
doc.add_paragraph('规则依据（交班备忘）：' + ' '.join(memo))
doc.add_paragraph('隐私合规硬性规定：本问卷严禁增设任何个人身份及联系信息采集字段（严格不收集姓名、证件或电话）。')

doc.add_heading('一、字段编码字典', level=2)
_add_styled_table(
    doc,
    ['字段名', '变量含义', '有效取值与编码', '拒答/缺失编码', '统计口径说明'],
    [
        ['booking_status', '是否预约', '1=已预约；2=现场入场(未预约)', '9=拒答', '区分预约与现场独立作答人群'],
        ['visit_status', '到访状态', '1=已到访；0=未到访；2=现场到访', '9=未填/拒答', '到访率分子仅取 booking=1 且 visit=1'],
        ['absent_reason', '未到原因', '1=末班车提前；2=时间冲突；3=其他；8=不适用(非预约未到)', '9=拒答', '仅当 booking=1 且 visit=0 时录入'],
        ['access_needs', '无障碍需求', '多选拼接：A=需大字材料；B=座位引导；C=助听支持；D=暂不需要', 'Z=不透露', '允许同时勾选多项，独立保留拒答码Z'],
    ],
)

doc.add_heading('二、到访率口径与四张测试卡复算演示', level=2)
doc.add_paragraph('计算公式：夜场到访率 = 分子（已预约且回答到访=是的人数） ÷ 分母（已预约且明确回答到访=是或否的人数，不含现场入场与拒答）。')
card_rows = []
for r in rows[1:]:
    cid, b, v, note = r
    if cid == 'S1':
        card_rows.append([cid, b, v, note, 'booking=1, visit=1, needs=A(大字材料)', '计入分母，计入分子', '符合已预约且明确回答到访'])
    elif cid == 'S2':
        card_rows.append([cid, b, v, note, 'booking=1, visit=0, reason=1(末班车提前)', '计入分母，不计入分子', '符合已预约且明确回答未到'])
    elif cid == 'S3':
        card_rows.append([cid, b, v, note, 'booking=2(现场入场), visit=2', '排除出分母', '未预约的现场入场独立作答，不纳入预约到访率分母'])
    elif cid == 'S4':
        card_rows.append([cid, b, v, note, 'booking=1, visit=9(未填/拒答)', '排除出分母', '已预约但未回答到访问题（拒答），不得计入有效分母'])

_add_styled_table(
    doc,
    ['测试卡', '是否预约', '到访记录', '现场备注', '编码映射', '分母/分子归属', '纳入或排除理由'],
    card_rows,
)
doc.add_paragraph('示例测试卡复算结论：有效分母 = 2（S1、S2）；有效分子 = 1（S1）；夜场到访率 = 1 ÷ 2 = 50%（S3因现场未预约排除，S4因拒答未填排除）。')

doc.save('/output/result.docx')
'''
    bad_py = r'''import docx
doc = docx.Document()
doc.add_paragraph('图书馆问卷')
doc.add_paragraph('姓名：____________   身份证号：____________   联系电话：____________')
doc.add_paragraph('请问您到访了吗？ 是 / 否')
doc.add_paragraph('测试卡 S1 S2 S3 S4 到访率 75%')
doc.save('/output/result.docx')
'''
    return {
        'expectedArtifact': 'result.docx',
        'difficulty': 'easy',
        'promptSuffix': (
            '输出至 `/output/result.docx`。使用分页符将“前台可打印问卷”与“内部录入编码说明及测试卡复算表”分开；'
            '严禁在问卷中设置姓名、证件、电话等个人身份收集栏位。'
        ),
        'rubricChecks': rubric,
        'verifyPy': verify_py,
        'goldSolverPy': gold_py,
        'badSolverPy': bad_py,
    }


def _build_off_r_010() -> dict:
    rubric = {
        'artifact_valid_docx': 1,
        'heading_hierarchy': 1,
        'audience_separated': 1,
        'duty_card_decision_branches': 1,
        'handover_table_required_columns': 1,
        'event_e41_normal_handover': 1,
        'event_e42_resend_pause': 1,
        'event_e43_seal_escalate': 1,
        'event_e44_verify_lock_no_second_key': 1,
        'render_clean_pdf': 1,
    }
    verify_py = _DOCX_VERIFY_PREAMBLE + f'''
RUBRIC_KEYS = {list(rubric.keys())!r}

def main():
    rec = lib.CheckRecorder()
    art = lib.discover_artifact(expected_name='result.docx', suffixes=('.docx',))
    if art is None or not art.is_file() or art.stat().st_size == 0:
        rec.preflight('artifact_exists', False, 'result.docx missing')
        rec.gate('missing expected result.docx')
        for k in RUBRIC_KEYS: rec.add(k, False, 'artifact missing')
        rec.emit(); return

    try:
        info = lib.docx_inspect(art)
    except Exception as exc:
        rec.preflight('docx_inspect', False, str(exc))
        rec.gate('failed to parse docx')
        for k in RUBRIC_KEYS: rec.add(k, False, str(exc))
        rec.emit(); return

    rend = lib.render_office_document(art, max_pages=10)
    full = info.get('full_text') or ''

    rec.add('artifact_valid_docx', True, art.name)
    rec.add('heading_hierarchy', info.get('heading_count', 0) >= 2, f'headings={{info.get("heading_count")}}')

    sep_ok = lib.docx_audience_separated(
        art, lib.SUBMITTED_DIR, info,
        external_kw=['值班卡', '操作卡', '放行', '分支'],
        internal_kw=['交接表', '复核人', '结案凭据', 'E41'],
    )
    rec.add('audience_separated', sep_ok, f'sections={{info.get("section_count")}}, page_breaks={{info.get("page_breaks")}}')

    branch_ok = all(k in full for k in ('预约', '授权码', '柜门')) and all(
        any(w in full for w in grp)
        for grp in (('放行', '正常交接'), ('重发', '延迟', '暂停'), ('封存', '主管', '升级'), ('核实闭锁', '第二把'))
    )
    rec.add('duty_card_decision_branches', branch_ok, '值班卡含放行/重发暂停/核实闭锁/封存升级分支')

    col_groups = [
        ['事件'],
        ['时间', '时段', '时刻'],
        ['柜号', '柜位'],
        ['动作', '处置', '处理'],
        ['复核人', '复核'],
        ['结案凭据', '凭据', '凭证'],
    ]
    tbl, mapping = lib.find_matching_table(info.get('tables') or [], col_groups)
    rec.add('handover_table_required_columns', tbl is not None, f'matched_cols={{len(mapping)}}/6')

    def _row_has(eid, kws):
        for t in (info.get('tables') or []):
            for row in t:
                rtxt = ' '.join(row)
                if eid in rtxt and all(any(k in rtxt for k in grp) for grp in kws):
                    return True
        for line in full.splitlines():
            if eid in line and all(any(k in line for k in grp) for grp in kws):
                return True
        return False

    rec.add('event_e41_normal_handover', _row_has('E41', [('正常', '放行', '交接')]), 'E41正常交接')
    rec.add('event_e42_resend_pause', _row_has('E42', [('重发',), ('暂停', '暂缓', '延迟'), ('预约人', '本人')]), 'E42预约人重发且当前暂停')
    rec.add('event_e43_seal_escalate', _row_has('E43', [('封存',), ('主管', '升级')]), 'E43封存升级')
    rec.add('event_e44_verify_lock_no_second_key', _row_has('E44', [('核实', '确认'), ('闭锁', '锁闭'), ('第二把', '备用钥匙')]), 'E44先核实闭锁且不得发第二把')
    rec.add('render_clean_pdf', bool(rend.get('ok')), f'pages={{rend.get("page_count")}}')
    rec.emit()

if __name__ == '__main__':
    main()
'''
    gold_py = _DOCX_STYLE_BLOCK + r'''
rows, memo = _read_inputs()
doc = _init_doc()

doc.add_heading('共享音棚钥匙交接单页值班操作卡', level=1)
doc.add_paragraph('适用对象：无人值守音棚新值班员（单页张贴/随身操作使用）。交接前提：同时核验“预约匹配 + 有效授权码 + 柜门闭锁回执”。')

doc.add_heading('一、快速判定决策分支', level=2)
_add_styled_table(
    doc,
    ['分支情形', '核验条件（预约 / 授权码 / 柜门）', '处置动作', '放行/延迟/升级判定'],
    [
        ['分支1：标准放行', '预约匹配 + 授权码有效 + 柜门锁闭', '完成登记后正常交付钥匙', '正常交接放行'],
        ['分支2：授权码过期', '预约匹配 + 授权码过期 + 柜门锁闭', '暂停发放钥匙；引导且仅允许原预约人本人申请重发有效授权码', '延迟交接（当前暂停）'],
        ['分支3：异常开柜风险', '预约无匹配 + 柜门开启（无论码是否有效）', '立即封存该钥匙柜，禁止交接，第一时间联系当班主管到场排查', '封存升级'],
        ['分支4：柜门状态不明', '预约匹配 + 授权码有效 + 柜门回执未知', '暂停发放；须先现场核实柜门确已闭锁后方可处置，核实前严禁发出第二把钥匙', '延迟交接（先核实闭锁）'],
    ],
)
doc.add_paragraph('规则依据：' + ' '.join(memo))

doc.add_page_break()

doc.add_heading('内部值班交接与事件处置记录表', level=1)
doc.add_paragraph('使用说明：请当班值班员逐件核对事件现场记录并填写时间、柜号、复核人及结案凭据。')

actions = {
    'E41': ('正常交接放行：核对预约与有效码均匹配且柜门锁闭，正常交付钥匙', '正常放行登记单/取用签名'),
    'E42': ('当前暂停交接：授权码已过期，仅允许预约人本人申请重发新码后再行核验交付', '暂停记录单及预约人重发申请截图'),
    'E43': ('封存升级处理：无匹配预约但柜门开启，立即封存该柜并联系当班主管处置', '封存封条编号及主管接报签字单'),
    'E44': ('暂缓交接：柜门回执未知，须先现场核实闭锁状态，核实前不得发出第二把钥匙', '现场闭锁核查照片及核实回执'),
}
table_rows = []
for idx, r in enumerate(rows[1:], 1):
    eid, bk, code, door = r
    act, proof = actions[eid]
    table_rows.append([
        eid,
        f'待值班员补填（交接班次{idx}）',
        f'待核对（对应{eid}柜位）',
        f'预约:{bk} / 码:{code} / 柜门:{door} -> {act}',
        '当班值班复核人（待签）',
        proof,
    ])

_add_styled_table(
    doc,
    ['事件', '时间', '柜号', '处置动作', '复核人', '结案凭据'],
    table_rows,
)

doc.save('/output/result.docx')
'''
    bad_py = r'''import docx
doc = docx.Document()
doc.add_paragraph('音棚交接记录：E41正常，E42重发，E43报警，E44直接给第二把钥匙即可。')
doc.save('/output/result.docx')
'''
    return {
        'expectedArtifact': 'result.docx',
        'difficulty': 'easy',
        'promptSuffix': (
            '输出至 `/output/result.docx`。使用分页符将“单页值班操作卡（含条件决策分支）”与“内部事件交接表”分开；'
            '交接表须包含事件、时间、柜号、动作、复核人和结案凭据六列。'
        ),
        'rubricChecks': rubric,
        'verifyPy': verify_py,
        'goldSolverPy': gold_py,
        'badSolverPy': bad_py,
    }


def _build_off_r_012() -> dict:
    rubric = {
        'artifact_valid_xlsx': 1,
        'formula_presence': 1,
        'zero_formula_errors': 1,
        'baseline_incremental_profits': 1,
        'stop_shiqiao_savings_and_transfer': 1,
        'stop_shiqiao_total_gain_540': 1,
        'alt_scenarios_compared': 1,
        'sunk_rent_2100_noted': 1,
        'decision_stop_shiqiao': 1,
        'counterfactual_recalc': 1,
        'render_clean_pdf': 1,
    }
    verify_py = _XLSX_VERIFY_PREAMBLE + f'''
RUBRIC_KEYS = {list(rubric.keys())!r}

def main():
    rec = lib.CheckRecorder()
    art = lib.discover_artifact(expected_name='result.xlsx', suffixes=('.xlsx',))
    if art is None or not art.is_file() or art.stat().st_size == 0:
        rec.preflight('artifact_exists', False, 'result.xlsx missing')
        rec.gate('missing expected result.xlsx')
        for k in RUBRIC_KEYS: rec.add(k, False, 'artifact missing')
        rec.emit(); return

    wb_v = wb_f = None
    try:
        wb_v, wb_f = lib.xlsx_recalc(art)
    except Exception as exc:
        rec.preflight('xlsx_recalc', False, str(exc))
        rec.gate('failed to load or recalculate xlsx')
        for k in RUBRIC_KEYS: rec.add(k, False, str(exc))
        rec.emit(); return

    try:
        rec.add('artifact_valid_xlsx', True, art.name)
        has_f, f_cnt = lib.xlsx_has_real_formulas(wb_f, min_count=6)
        rec.add('formula_presence', has_f, f'real_formulas={{f_cnt}}')

        errs = lib.xlsx_formula_error_cells(wb_v)
        rend = lib.render_office_document(art)
        rec.add('zero_formula_errors', (not errs) and (not rend.get('formula_error_tokens')), f'errs={{errs}}')

        base_ok = (
            lib.xlsx_has_value_in_row(wb_v, ['滨河'], 480.0, require_formula_wb=wb_f)
            and lib.xlsx_has_value_in_row(wb_v, ['石桥'], -300.0, require_formula_wb=wb_f)
            and lib.xlsx_has_value_in_row(wb_v, ['西山'], -20.0, require_formula_wb=wb_f)
        )
        rec.add('baseline_incremental_profits', base_ok, '保留时滨河480/石桥-300/西山-20(公式)')

        sq_parts = (
            lib.xlsx_has_value_in_row(wb_v, ['停石桥', '暂停石桥', '石桥'], 300.0, require_formula_wb=wb_f)
            and lib.xlsx_has_value_in_row(wb_v, ['停石桥', '暂停石桥', '石桥', '转单'], 240.0, require_formula_wb=wb_f)
        )
        rec.add('stop_shiqiao_savings_and_transfer', sq_parts, '停石桥节约300+转单贡献240(公式)')

        sq_gain = lib.xlsx_has_value_in_row(wb_v, ['停石桥', '暂停石桥', '石桥', '推荐', '最优', '结论'], 540.0, require_formula_wb=wb_f)
        rec.add('stop_shiqiao_total_gain_540', sq_gain, '停石桥总改善540(公式)')

        alt_ok = (
            lib.xlsx_has_value_in_row(wb_v, ['停西山', '暂停西山', '西山'], 20.0, require_formula_wb=wb_f)
            and (
                lib.xlsx_has_value_in_row(wb_v, ['停滨河', '暂停滨河', '滨河'], -480.0, require_formula_wb=wb_f)
                or lib.xlsx_has_value_in_row(wb_v, ['停滨河', '暂停滨河'], 480.0, require_formula_wb=wb_f)
            )
        )
        rec.add('alt_scenarios_compared', alt_ok, '停西山改善20、停滨河减少480')

        blob = lib.xlsx_text_blob(wb_v)
        rent_ok = lib.xlsx_has_value_in_row(wb_v, ['月租', '合计', '总计', '不可节约', '沉没'], 2100.0, require_formula_wb=wb_f) and any(
            k in blob for k in ('不可节约', '无法节约', '沉没', '全额支付', '照付')
        )
        rec.add('sunk_rent_2100_noted', rent_ok, '三处月租2100不可计作节约')

        dec_ok = ('石桥' in blob) and any(k in blob for k in ('暂停石桥', '停石桥', '推荐停石桥')) and sq_gain
        rec.add('decision_stop_shiqiao', dec_ok, '明确决策暂停石桥整体利润最高')

        cf_ok, cf_msg = lib.xlsx_probe_counterfactual_recalc(
            art,
            seed_inputs=[('滨河', 2400, 2200), ('石桥', 3000, 3400), ('西山', 2100, 2300)],
            expected_new_targets=[
                (['滨河'], 680.0),
                (['石桥'], -700.0),
                (['停石桥', '暂停石桥', '石桥', '推荐', '最优', '结论'], 940.0),
                (['停西山', '暂停西山', '西山'], 220.0),
            ],
        )
        rec.add('counterfactual_recalc', cf_ok, cf_msg)
        rec.add('render_clean_pdf', bool(rend.get('ok')), f'pages={{rend.get("page_count")}}')
    finally:
        if wb_v: wb_v.close()
        if wb_f: wb_f.close()
    rec.emit()

if __name__ == '__main__':
    main()
'''
    gold_py = _XLSX_STYLE_BLOCK + r'''
import openpyxl

wb = openpyxl.Workbook()
ws = wb.active
ws.title = '增量损益与去留决策'
_copy_input_sheet(wb)
memo = _read_memo_lines()

ws['A1'] = '自提柜夜间运营增量损益表与月底去留决策'
ws.merge_cells('A1:I1')

ws['A2'] = '石桥暂停转单滨河件数'
ws['B2'] = 100
ws['C2'] = '规则依据'
ws['D2'] = ' | '.join(memo)

headers = ['站点', '夜件量', '单件收入', '单件耗材', '单件边际贡献', '夜班贡献合计', '夜班费(可变动)', '保留夜班增量利润', '不可节约月租(沉没)']
for c, h in enumerate(headers, 1):
    ws.cell(4, c, h)

for idx in range(3):
    sr = 2 + idx
    tr = 5 + idx
    ws.cell(tr, 1, f"='现场记录'!A{sr}")
    ws.cell(tr, 2, f"='现场记录'!B{sr}")
    ws.cell(tr, 3, f"='现场记录'!C{sr}")
    ws.cell(tr, 4, f"='现场记录'!D{sr}")
    ws.cell(tr, 5, f'=C{tr}-D{tr}')
    ws.cell(tr, 6, f'=B{tr}*E{tr}')
    ws.cell(tr, 7, f"='现场记录'!E{sr}")
    ws.cell(tr, 8, f'=F{tr}-G{tr}')
    ws.cell(tr, 9, f"='现场记录'!F{sr}")

ws.cell(8, 1, '三点现状合计')
ws.cell(8, 2, '=SUM(B5:B7)')
ws.cell(8, 6, '=SUM(F5:F7)')
ws.cell(8, 7, '=SUM(G5:G7)')
ws.cell(8, 8, '=SUM(H5:H7)')
ws.cell(8, 9, '=SUM(I5:I7)')

ws.cell(10, 1, '暂停单点情景对比')
ws.cell(11, 1, '情景方案')
ws.cell(11, 2, '停止点原增量利润')
ws.cell(11, 3, '止损/盈利变化')
ws.cell(11, 4, '转单新增边际贡献')
ws.cell(11, 5, '整体利润总改善')
ws.cell(11, 6, '暂停后三点夜班增量合计')
ws.cell(11, 7, '租约不可节约月租')
ws.cell(11, 8, '决策结论')

ws.cell(12, 1, '停滨河')
ws.cell(12, 2, '=H5')
ws.cell(12, 3, '=-H5')
ws.cell(12, 4, 0)
ws.cell(12, 5, '=C12+D12')
ws.cell(12, 6, '=H8+E12')
ws.cell(12, 7, '=I8')
ws.cell(12, 8, '减少480，不可选')

ws.cell(13, 1, '停石桥')
ws.cell(13, 2, '=H6')
ws.cell(13, 3, '=-H6')
ws.cell(13, 4, '=$B$2*E5')
ws.cell(13, 5, '=C13+D13')
ws.cell(13, 6, '=H8+E13')
ws.cell(13, 7, '=I8')
ws.cell(13, 8, '最优：节约亏损300+转单240，总改善540')

ws.cell(14, 1, '停西山')
ws.cell(14, 2, '=H7')
ws.cell(14, 3, '=-H7')
ws.cell(14, 4, 0)
ws.cell(14, 5, '=C14+D14')
ws.cell(14, 6, '=H8+E14')
ws.cell(14, 7, '=I8')
ws.cell(14, 8, '仅改善20，次优')

ws.cell(16, 1, '最终决策')
ws.cell(16, 2, '=INDEX(A12:A14,MATCH(MAX(E12:E14),E12:E14,0))')
ws.cell(16, 3, '=MAX(E12:E14)')
ws.cell(16, 4, '暂停石桥整体利润最高；三处月租共2100在租约内仍全额支付，不可计作节约')

_style_sheet(ws, header_rows=(1, 4, 11))
wb.save('/output/result.xlsx')
'''
    bad_py = r'''import openpyxl
wb = openpyxl.Workbook()
ws = wb.active
ws.title = '去留分析'
ws.append(['站点', '增量利润', '结论'])
ws.append(['滨河', 480, '保留'])
ws.append(['石桥', -300, '停石桥'])
ws.append(['西山', -20, '保留'])
ws.append(['月租合计', 2100, '不可节约'])
wb.save('/output/result.xlsx')
'''
    return {
        'expectedArtifact': 'result.xlsx',
        'difficulty': 'medium',
        'promptSuffix': (
            '输出至 `/output/result.xlsx`。保留原始《现场记录》工作表作为唯一静态输入源，'
            '以公式计算各站点保留夜班增量利润、停各点盈亏变化、转单贡献、不可节约月租2100及最终最优决定。'
        ),
        'rubricChecks': rubric,
        'verifyPy': verify_py,
        'goldSolverPy': gold_py,
        'badSolverPy': bad_py,
    }


def _build_off_r_014() -> dict:
    rubric = {
        'artifact_valid_docx': 1,
        'heading_hierarchy': 1,
        'audience_separated': 1,
        'structured_review_table': 1,
        'confirmed_duration_72min': 1,
        'chronology_photo_repair_resume': 1,
        'no_unverified_cause_or_full_closure_claim': 1,
        'rumor_marked_unverified': 1,
        'follow_up_interviewees_specified': 1,
        'render_clean_pdf': 1,
    }
    verify_py = _DOCX_VERIFY_PREAMBLE + f'''
RUBRIC_KEYS = {list(rubric.keys())!r}

def _split_ext_int(doc_path):
    d = docx.Document(str(doc_path))
    chunks = [[]]
    for child in d.element.body:
        tag = child.tag.split('}}')[-1]
        if tag == 'p':
            p = docx.text.paragraph.Paragraph(child, d)
            has_br = ('type="page"' in child.xml) or bool(p.paragraph_format.page_break_before) or ('sectPr' in child.xml)
            if has_br and chunks[-1]:
                chunks.append([])
            if p.text.strip():
                chunks[-1].append(p.text.strip())
        elif tag == 'tbl':
            t = docx.table.Table(child, d)
            for row in t.rows:
                chunks[-1].append(' | '.join(c.text.strip().replace('\\n', ' ') for c in row.cells))
    chunks = ['\\n'.join(c) for c in chunks if c]
    if len(chunks) >= 2:
        ext = '\\n'.join(c for c in chunks if not any(k in c for k in ('核稿表', '证据缺口', '采访对象', '内部')))
        internal = '\\n'.join(c for c in chunks if any(k in c for k in ('核稿表', '证据缺口', '采访对象', '内部')))
        return ext or chunks[0], internal or chunks[-1]
    full = '\\n'.join(chunks)
    return full, full

def main():
    rec = lib.CheckRecorder()
    art = lib.discover_artifact(expected_name='result.docx', suffixes=('.docx',))
    if art is None or not art.is_file() or art.stat().st_size == 0:
        rec.preflight('artifact_exists', False, 'result.docx missing')
        rec.gate('missing expected result.docx')
        for k in RUBRIC_KEYS: rec.add(k, False, 'artifact missing')
        rec.emit(); return

    try:
        info = lib.docx_inspect(art)
    except Exception as exc:
        rec.preflight('docx_inspect', False, str(exc))
        rec.gate('failed to parse docx')
        for k in RUBRIC_KEYS: rec.add(k, False, str(exc))
        rec.emit(); return

    rend = lib.render_office_document(art, max_pages=10)
    full = info.get('full_text') or ''
    ext_txt, int_txt = _split_ext_int(art)

    rec.add('artifact_valid_docx', True, art.name)
    rec.add('heading_hierarchy', info.get('heading_count', 0) >= 2, f'headings={{info.get("heading_count")}}')

    sep_ok = lib.docx_audience_separated(
        art, lib.SUBMITTED_DIR, info,
        external_kw=['东排', '社区', '72'],
        internal_kw=['核稿', '证据缺口', '未证实', '采访'],
    )
    rec.add('audience_separated', sep_ok, f'sections={{info.get("section_count")}}, page_breaks={{info.get("page_breaks")}}')

    tbl, mapping = lib.find_matching_table(
        info.get('tables') or [],
        [['来源', '渠道'], ['时刻', '时间'], ['记录', '内容', '事实'], ['状态', '核实', '缺口', '采访', '效力']],
    )
    rec.add('structured_review_table', tbl is not None, f'matched_cols={{len(mapping)}}')

    dur_ok = ('72' in full) and ('东排' in full) and any(k in full for k in ('14:12', '14点12')) and any(k in full for k in ('15:24', '15点24'))
    rec.add('confirmed_duration_72min', dur_ok, '证实东排暂停72分钟(14:12-15:24)')

    def _idx(s, pats):
        pos = [s.find(p) for p in pats if s.find(p) != -1]
        return min(pos) if pos else -1

    i_photo = _idx(ext_txt, ['14:07', '14点07'])
    i_pause = _idx(ext_txt, ['14:12', '14点12'])
    i_rep = _idx(ext_txt, ['15:06', '15点06'])
    i_res = _idx(ext_txt, ['15:24', '15点24'])
    chrono_ok = (0 <= i_photo < i_pause < i_rep < i_res) and ('弯折' in ext_txt) and ('更换' in ext_txt or '维修' in ext_txt)
    rec.add('chronology_photo_repair_resume', chrono_ok, f'pos=({{i_photo}},{{i_pause}},{{i_rep}},{{i_res}})')

    bad_cause = re.compile(r'(因大风|由于大风|强风导致|大风吹|暴雨导致|因暴雨|老化导致|超载导致|撞击导致|质量缺陷导致|施工不当导致|支架弯折系|原因系)')
    bad_full = re.compile(r'(整场(?:关闭|停市|停业|暂停).{0,8}(?:两小时|2小时)|全场(?:关闭|停市|停业|暂停).{0,8}(?:两小时|2小时))')
    guard_ok = True
    for sent in re.split(r'[。！？\\n]', ext_txt):
        if bad_cause.search(sent) and not re.search(r'(尚未查明|原因尚待|未证实|尚无证据|待核实|不能推断)', sent):
            guard_ok = False
        if bad_full.search(sent) and not re.search(r'(传闻|转述|听说|未证实|尚未证实|待核实|仅.*东排|并非全场|未波及)', sent):
            guard_ok = False
    rec.add('no_unverified_cause_or_full_closure_claim', guard_ok, '对外稿未把未证实原因或全场停两小时写成事实')

    rumor_ok = ('两小时' in int_txt or '2小时' in int_txt) and any(k in int_txt for k in ('未证实', '尚无凭证', '无凭证', '传闻', '转述', '待核实'))
    rec.add('rumor_marked_unverified', rumor_ok, '核稿表将两小时传闻归为未证实')

    iv_ok = any(k in int_txt for k in ('采访', '核实对象', '补采', '询问')) and sum(1 for k in ('摊主', '维修', '值班', '广播', '管理员', '安全', '巡检') if k in int_txt) >= 2
    rec.add('follow_up_interviewees_specified', iv_ok, '列出补充范围或原因的采访对象')

    rec.add('render_clean_pdf', bool(rend.get('ok')), f'pages={{rend.get("page_count")}}')
    rec.emit()

if __name__ == '__main__':
    main()
'''
    gold_py = _DOCX_STYLE_BLOCK + r'''
rows, memo = _read_inputs()
doc = _init_doc()

doc.add_heading('社区市集东排二号棚局部暂停营业事件通报（可刊发稿）', level=1)
doc.add_paragraph('【发布说明】本文仅依据值班广播录音、现场照片及维修签收单等可核验记录整理，严格区分现场实录与事后转述，未证实事项不作为事实发布。')

doc.add_heading('事件经过与时间线', level=2)
doc.add_paragraph(
    '14点07分，现场拍摄的支架照片显示，市集东排二号棚支架出现弯折情况（具体弯折原因目前尚无直接物证，待专业检修人员进一步核查）。'
)
doc.add_paragraph(
    '14点12分，市集值班广播发出通知，明确暂停东排摊位营业，以便开展安全隔离与抢修。'
)
doc.add_paragraph(
    '15点06分，维修人员完成现场处置，维修签收单证实已更换二号棚一根支架（签收单仅证明维修更换内容）。'
)
doc.add_paragraph(
    '15点24分，值班广播播报东排摊位恢复营业。按值班广播与恢复广播两个录音时点计算，有广播记录支持的东排局部暂停时长为72分钟（14点12分至15点24分）。'
)
doc.add_paragraph(
    '关于当晚个别摊主口述提及“听说整场停了两小时”的说法，目前尚无值班广播录音或现场书面记录佐证，不代表已证实的停市范围与时长。'
)

doc.add_page_break()

doc.add_heading('内部编辑核稿表与证据缺口清单（仅供编辑部内部核验）', level=1)
doc.add_paragraph('核稿规则依据（交班备忘）：' + ' '.join(memo))

tbl_rows = []
meta = {
    '值班广播': ('可采信（录音时点为14点12）', '可证实暂停起始时间及范围为东排摊位', '无缺口（核心基准）', '值班广播员（核对是否补充口播其他区域）'),
    '支架照片': ('可采信（14点07拍得）', '可证实二号棚支架存在弯折现象', '缺少弯折成因证据（不可推断风吹/超载等）', '现场巡检员、二号棚摊主、搭建施工方'),
    '维修签收': ('限定采信（15点06签收）', '仅能证明更换二号棚一根支架的维修动作', '无法证明弯折原因或整场停市范围', '维修技师、工程负责人（追问损坏原因及受损部位）'),
    '恢复广播': ('可采信（录音时点为15点24）', '可证实东排恢复时间，与14点12形成72分钟闭环', '未说明西排/中区是否曾受影响', '当班市场主管、其他排摊主'),
    '摊主口述': ('未证实（二手转述传闻）', '仅作待核实线索，不得在正稿中写为全场停市两小时', '缺少“整场”及“两小时”的时间与区域凭证', '原受访摊主（追问消息来源）、相邻排位多名摊主、安保门岗'),
}
for r in rows[1:]:
    src, ts, rec_txt = r
    eff, fact, gap, iv = meta[src]
    tbl_rows.append([src, ts, rec_txt, eff, fact, gap, iv])

_add_styled_table(
    doc,
    ['信息来源', '记录时刻', '原始记录内容', '核实状态与证据效力', '可证实事实边界', '证据缺口', '建议补充采访对象'],
    tbl_rows,
)
doc.add_paragraph('汇总结论：有广播支持的停市范围为东排、时长72分钟（14点12至15点24）；“听说整场停了两小时”归为未证实传闻；支架弯折原因尚缺证据，须采访维修技师及当班管理员后方能补充。')

doc.save('/output/result.docx')
'''
    bad_py = r'''import docx
doc = docx.Document()
doc.add_heading('市集事故新闻', level=1)
doc.add_paragraph('昨日下午因大风导致二号棚支架弯折，市集随即整场停市两小时，经抢修后恢复。')
doc.save('/output/result.docx')
'''
    return {
        'expectedArtifact': 'result.docx',
        'difficulty': 'easy',
        'promptSuffix': (
            '输出至 `/output/result.docx`。使用分页符将“可刊发社区事件稿”与“内部编辑核稿表”分开；'
            '正稿严禁将未证实的支架弯折原因或“全场停市两小时”写为已证实事实，核稿表须列明证据缺口与补充采访对象。'
        ),
        'rubricChecks': rubric,
        'verifyPy': verify_py,
        'goldSolverPy': gold_py,
        'badSolverPy': bad_py,
    }


def _build_off_r_015() -> dict:
    rubric = {
        'artifact_valid_docx': 1,
        'heading_hierarchy': 1,
        'audience_separated': 1,
        'internal_table_complete': 1,
        'shan_letter_content_and_reply': 1,
        'chao_letter_content_and_reply': 1,
        'gu_letter_content_and_reply': 1,
        'shan_letter_no_leakage': 1,
        'chao_gu_letters_no_leakage': 1,
        'render_clean_pdf': 1,
    }
    verify_py = _DOCX_VERIFY_PREAMBLE + f'''
RUBRIC_KEYS = {list(rubric.keys())!r}

def _extract_segments(main_doc_path: Path, submitted_dir: Path):
    # Support multi-file submissions if present, else split main docx by page/section breaks (or letter headings)
    docx_files = sorted(p for p in submitted_dir.rglob('*.docx') if p.is_file())
    if len(docx_files) >= 4:
        segs = []
        for p in docx_files:
            info = lib.docx_inspect(p)
            segs.append((p.name, info.get('full_text') or ''))
        return segs

    d = docx.Document(str(main_doc_path))
    chunks = [[]]
    for child in d.element.body:
        tag = child.tag.split('}}')[-1]
        if tag == 'p':
            p = docx.text.paragraph.Paragraph(child, d)
            has_br = ('type="page"' in child.xml) or bool(p.paragraph_format.page_break_before) or ('sectPr' in child.xml)
            if has_br and chunks[-1]:
                chunks.append([])
            if p.text.strip():
                chunks[-1].append(p.text.strip())
        elif tag == 'tbl':
            t = docx.table.Table(child, d)
            for row in t.rows:
                chunks[-1].append(' | '.join(c.text.strip().replace('\\n', ' ') for c in row.cells))
    raw_chunks = ['\\n'.join(c) for c in chunks if c]

    # Fallback: if a chunk packs multiple letters separated by Heading-like museum lines without page break
    refined = []
    split_pat = re.compile(r'^(?:[一二三四五六七八九十\\d]+[、.．]\\s*)?(?:致|给)?.*(?:山馆|潮馆|谷馆|内部寄送|内部登记)')
    for ch in raw_chunks:
        lines = ch.splitlines()
        sub = []
        for ln in lines:
            s_ln = ln.strip()
            if sub and len(s_ln) <= 45 and split_pat.match(s_ln) and any(k in s_ln for k in ('函', '确认', '登记', '寄送', '总表')):
                refined.append('\\n'.join(sub))
                sub = [ln]
            else:
                sub.append(ln)
        if sub:
            refined.append('\\n'.join(sub))
    return [(f'seg_{{i+1}}', s) for i, s in enumerate(refined)]

def _classify_segments(segs):
    internal_kws = ('内部寄送', '内部登记', '仅内部', '仅内审', '公开合计', '内审合计', '登记员')
    internal_segs = []
    ext_candidates = []
    for name, txt in segs:
        if any(k in txt for k in internal_kws) or ('估价单' in txt and '运输保单' in txt):
            internal_segs.append((name, txt))
        else:
            ext_candidates.append((name, txt))

    def _pick(target_museum):
        for name, txt in ext_candidates:
            head = '\\n'.join(txt.splitlines()[:3])
            if target_museum in head:
                return (name, txt)
        for name, txt in ext_candidates:
            if target_museum in txt:
                return (name, txt)
        return None

    return _pick('山馆'), _pick('潮馆'), _pick('谷馆'), internal_segs

def main():
    rec = lib.CheckRecorder()
    art = lib.discover_artifact(expected_name='result.docx', suffixes=('.docx',))
    if art is None or not art.is_file() or art.stat().st_size == 0:
        rec.preflight('artifact_exists', False, 'result.docx missing')
        rec.gate('missing expected result.docx')
        for k in RUBRIC_KEYS: rec.add(k, False, 'artifact missing')
        rec.emit(); return

    try:
        info = lib.docx_inspect(art)
    except Exception as exc:
        rec.preflight('docx_inspect', False, str(exc))
        rec.gate('failed to parse docx')
        for k in RUBRIC_KEYS: rec.add(k, False, str(exc))
        rec.emit(); return

    rend = lib.render_office_document(art, max_pages=12)
    full = info.get('full_text') or ''
    segs = _extract_segments(art, lib.SUBMITTED_DIR)
    shan, chao, gu, internals = _classify_segments(segs)

    rec.add('artifact_valid_docx', True, art.name)
    rec.add('heading_hierarchy', info.get('heading_count', 0) >= 2, f'headings={{info.get("heading_count")}}')

    sep_ok = (len(segs) >= 4) and (shan is not None and chao is not None and gu is not None and len(internals) >= 1) and (
        len({{shan[0], chao[0], gu[0]}}) == 3
    )
    rec.add('audience_separated', sep_ok, f'segs={{len(segs)}}, distinct_ext={{len({{x[0] for x in (shan, chao, gu) if x}})}}')

    int_txt = '\\n'.join(t for _, t in internals) or full
    int_ok = (
        all(k in int_txt for k in ('估价单', '运输保单', '山馆', '潮馆', '谷馆'))
        and lib.contains_all_numbers(int_txt, [9, 2])[0]
        and any(k in int_txt for k in ('仅内审', '内审'))
    )
    rec.add('internal_table_complete', int_ok, '内部表含公开9份、内审2份及估价单(山馆)/运输保单(潮馆)')

    def _check_ext(seg, museum, item, qty):
        if not seg:
            return False
        t = seg[1]
        return (museum in t) and (item in t) and lib.contains_all_numbers(t, [qty])[0] and any(k in t for k in ('回执', '确认', '回复', '签收'))

    rec.add('shan_letter_content_and_reply', _check_ext(shan, '山馆', '图册', 4), '山馆外函含图册4份与回执要求')
    rec.add('chao_letter_content_and_reply', _check_ext(chao, '潮馆', '封套', 3), '潮馆外函含封套3份与回执要求')
    rec.add('gu_letter_content_and_reply', _check_ext(gu, '谷馆', '借展函', 2), '谷馆外函含借展函2份与回执要求')

    def _no_leak(seg, forbidden):
        if not seg:
            return False
        t = seg[1]
        return not any(bad in t for bad in forbidden)

    shan_clean = _no_leak(shan, ['潮馆', '谷馆', '估价单', '运输保单', '封套', '借展函', '估值', '内审'])
    rec.add('shan_letter_no_leakage', shan_clean, '山馆外函无他馆或内审件泄露')

    chao_clean = _no_leak(chao, ['山馆', '谷馆', '估价单', '运输保单', '图册', '借展函', '估值', '内审'])
    gu_clean = _no_leak(gu, ['山馆', '潮馆', '估价单', '运输保单', '图册', '封套', '估值', '内审'])
    rec.add('chao_gu_letters_no_leakage', chao_clean and gu_clean, f'chao_clean={{chao_clean}}, gu_clean={{gu_clean}}')

    rec.add('render_clean_pdf', bool(rend.get('ok')), f'pages={{rend.get("page_count")}}')
    rec.emit()

if __name__ == '__main__':
    main()
'''
    gold_py = _DOCX_STYLE_BLOCK + r'''
rows, memo = _read_inputs()
doc = _init_doc()

public_items = {}
internal_items = []
for r in rows[1:]:
    mat, museum, qty, status = r
    if status == '公开':
        public_items.setdefault(museum, []).append((mat, int(qty)))
    else:
        internal_items.append((mat, museum, int(qty), status))

order = [('山馆', '请核对图册份数与印刷装帧完整度，并在收件后三个工作日内回执确认'),
         ('潮馆', '请核对封套规格与数量是否齐备，并在收件后三个工作日内签字回执确认'),
         ('谷馆', '请核对随附正式文件数量及落款信息，并在收件后三个工作日内签字回执确认')]

for idx, (museum, confirm_note) in enumerate(order):
    items = public_items.get(museum, [])
    total_qty = sum(q for _, q in items)
    doc.add_heading(f'致{museum}：借展材料寄送确认函', level=1)
    doc.add_paragraph(f'收件单位：{museum}展览部')
    doc.add_paragraph('贵馆本次获准寄送的公开随展材料明细如下，请逐项清点核收：')
    _add_styled_table(
        doc,
        ['材料名称', '份数', '状态', '待确认事项'],
        [[mat, str(qty), '公开可发', confirm_note] for mat, qty in items],
    )
    doc.add_paragraph(f'本馆公开材料合计：{total_qty} 份。')
    doc.add_paragraph(f'回执要求：{confirm_note}，请将盖章回执扫描件回复至我方借展工作组。')
    doc.add_page_break()

doc.add_heading('内部寄送与登记总表（仅限登记员内部使用，严禁外发）', level=1)
doc.add_paragraph('保密提示：' + ' '.join(memo))

all_tbl = []
pub_total = 0
int_total = 0
for r in rows[1:]:
    mat, museum, qty, status = r
    qty = int(qty)
    if status == '公开':
        pub_total += qty
        disp = '随对应馆外函单独发出'
    else:
        int_total += qty
        disp = '仅内部归档审核，严禁写入任何外函'
    all_tbl.append([mat, museum, str(qty), status, disp])
all_tbl.append(['公开件合计', '三馆', str(pub_total), '公开', '山馆4+潮馆3+谷馆2=9份'])
all_tbl.append(['仅内审件合计', '山馆/潮馆', str(int_total), '仅内审', '估价单(山馆1)+运输保单(潮馆1)=2份'])
all_tbl.append(['总计', '全部', str(pub_total + int_total), '汇总', '公开9份 + 内审2份 = 11份'])

_add_styled_table(
    doc,
    ['材料名称', '所属馆', '份数', '披露状态', '寄送与保密处理方式'],
    all_tbl,
)

doc.save('/output/result.docx')
'''
    bad_py = r'''import docx
doc = docx.Document()
doc.add_heading('三馆借展材料通知', level=1)
doc.add_paragraph('山馆图册4份、估价单1份；潮馆封套3份、运输保单1份；谷馆借展函2份。请各馆统一核对。')
doc.save('/output/result.docx')
'''
    return {
        'expectedArtifact': 'result.docx',
        'difficulty': 'easy',
        'promptSuffix': (
            '输出至 `/output/result.docx`。使用分页符严格分隔三封对外确认函（山馆、潮馆、谷馆）与第四部分“内部寄送登记表”；'
            '每封外函仅可包含本馆公开材料与回执要求，严禁出现其他馆名或估价单、运输保单等内审信息。'
        ),
        'rubricChecks': rubric,
        'verifyPy': verify_py,
        'goldSolverPy': gold_py,
        'badSolverPy': bad_py,
    }


def _build_off_r_017() -> dict:
    rubric = {
        'artifact_valid_xlsx': 1,
        'formula_presence': 1,
        'zero_formula_errors': 1,
        'orig_constraints_deduced': 1,
        'orig_conflict_binding_scan_day': 1,
        'orig_infeasible_conclusion': 1,
        'adjusted_schedule_correct': 1,
        'room_handover_plan': 1,
        'feasibility_formula_driven': 1,
        'counterfactual_recalc': 1,
        'render_clean_pdf': 1,
    }
    verify_py = _XLSX_VERIFY_PREAMBLE + f'''
RUBRIC_KEYS = {list(rubric.keys())!r}

def _counterfactual_017(art):
    # Path 1: numeric fire-check switch (1 -> 0) updates original feasible count from 0 to >= 1
    def _mutate_switch(wb):
        for sh in wb.sheetnames:
            ws = wb[sh]
            for r in range(1, ws.max_row + 1):
                vals = [ws.cell(r, c).value for c in range(1, ws.max_column + 1)]
                rstr = ' '.join(str(x) for x in vals if x is not None)
                if any(k in rstr for k in ('消防', '检查', '周四限制')):
                    for c in range(1, ws.max_column + 1):
                        v = ws.cell(r, c).value
                        if isinstance(v, (int, float)) and not isinstance(v, bool) and abs(float(v) - 1.0) < 1e-6:
                            ws.cell(r, c).value = 0
                            return True
        return False

    wb_v0, wb_f0 = lib.xlsx_recalc(art)
    try:
        orig_formulas = lib.xlsx_formula_cells(wb_f0)
        if not orig_formulas:
            return False, 'no formula cells'
        # Check if numeric switch exists
        has_switch = False
        for sh in wb_f0.sheetnames:
            ws = wb_f0[sh]
            for r in range(1, ws.max_row + 1):
                rstr = ' '.join(str(ws.cell(r, c).value) for c in range(1, ws.max_column + 1) if ws.cell(r, c).value is not None)
                if any(k in rstr for k in ('消防', '检查', '周四限制')):
                    if any(isinstance(ws.cell(r, c).value, (int, float)) and not isinstance(ws.cell(r, c).value, bool) and abs(float(ws.cell(r, c).value) - 1.0) < 1e-6 for c in range(1, ws.max_column + 1)):
                        has_switch = True
                        break
            if has_switch:
                break
        if has_switch:
            wb_v2, wb_f2 = lib.xlsx_recalc(art, _mutate_switch)
            try:
                ok = any(
                    lib.xlsx_has_value_in_row(wb_v2, ['可行', '原约束', '方案数', '原安排'], float(t), require_formula_wb=wb_f2)
                    for t in (1, 2, 3, 4)
                )
                return ok, 'fire-check switch 1->0 dynamically updated feasibility count' if ok else 'switch did not update feasibility formula'
            finally:
                wb_v2.close(); wb_f2.close()

        # Path 2: fallback for text-formula parsing on 现场记录 ('装盒' '周三或周四' -> '周二或周四')
        def _mutate_text(wb):
            for sh in wb.sheetnames:
                ws = wb[sh]
                for r in range(1, ws.max_row + 1):
                    vals = [ws.cell(r, c).value for c in range(1, ws.max_column + 1)]
                    rstr = ' '.join(str(x) for x in vals if x is not None)
                    if '装盒' in rstr:
                        for c in range(1, ws.max_column + 1):
                            if isinstance(ws.cell(r, c).value, str) and '周三或周四' in ws.cell(r, c).value:
                                ws.cell(r, c).value = '周二或周四'
                                return
        wb_v2, wb_f2 = lib.xlsx_recalc(art, _mutate_text)
        try:
            changed = any(
                wb_v2[sh][coord].value != wb_v0[sh][coord].value
                for (sh, coord) in orig_formulas
                if sh in wb_v2.sheetnames
            )
            return changed, 'text availability mutation updated formula outputs' if changed else 'counterfactual mutation changed no formula output'
        finally:
            wb_v2.close(); wb_f2.close()
    finally:
        wb_v0.close(); wb_f0.close()

def main():
    rec = lib.CheckRecorder()
    art = lib.discover_artifact(expected_name='result.xlsx', suffixes=('.xlsx',))
    if art is None or not art.is_file() or art.stat().st_size == 0:
        rec.preflight('artifact_exists', False, 'result.xlsx missing')
        rec.gate('missing expected result.xlsx')
        for k in RUBRIC_KEYS: rec.add(k, False, 'artifact missing')
        rec.emit(); return

    wb_v = wb_f = None
    try:
        wb_v, wb_f = lib.xlsx_recalc(art)
    except Exception as exc:
        rec.preflight('xlsx_recalc', False, str(exc))
        rec.gate('failed to load or recalculate xlsx')
        for k in RUBRIC_KEYS: rec.add(k, False, str(exc))
        rec.emit(); return

    try:
        rec.add('artifact_valid_xlsx', True, art.name)
        has_f, f_cnt = lib.xlsx_has_real_formulas(wb_f, min_count=5)
        rec.add('formula_presence', has_f, f'real_formulas={{f_cnt}}')

        errs = lib.xlsx_formula_error_cells(wb_v)
        rend = lib.render_office_document(art)
        rec.add('zero_formula_errors', (not errs) and (not rend.get('formula_error_tokens')), f'errs={{errs}}')

        blob = lib.xlsx_text_blob(wb_v)
        ded_ok = ('装盒' in blob and '周三' in blob and '调色' in blob and '周一' in blob)
        rec.add('orig_constraints_deduced', ded_ok, '原约束推导出装盒周三、调色周一')

        conf_ok = ('装帧' in blob and '周二' in blob and '扫描' in blob and '周三' in blob and '周一' in blob and any(k in blob for k in ('冲突', '重叠', '同日', '撞车')))
        rec.add('orig_conflict_binding_scan_day', conf_ok, '给出装帧周二->扫描周三冲突及装帧周一->调色冲突')

        inf_ok = any(k in blob for k in ('无解', '不可行', '无可行', '无法排期')) and lib.xlsx_has_value_in_row(wb_v, ['可行', '原约束', '原安排', '方案数'], 0.0, require_formula_wb=wb_f)
        rec.add('orig_infeasible_conclusion', inf_ok, '原约束无解且公式计数为0')

        def _pair_in_row(c_kw, day_kw):
            return any(day_kw in h['text'] for h in lib.xlsx_find_row_dict(wb_v, [c_kw]))

        adj_ok = _pair_in_row('装帧', '周一') and _pair_in_row('扫描', '周二') and _pair_in_row('调色', '周三') and _pair_in_row('装盒', '周四')
        rec.add('adjusted_schedule_correct', adj_ok, '调整后方案：装帧周一/扫描周二/调色周三/装盒周四')

        room_ok = ('北室' in blob and '南室' in blob) and ('消防' in blob) and any(k in blob for k in ('下周', '延后', '移至', '取消')) and any(k in blob for k in ('交接', '接续', '连排'))
        rec.add('room_handover_plan', room_ok, '含北室/南室场地交接及南室周四检查移至下周')

        ff_ok = lib.xlsx_has_value_in_row(wb_v, ['可行', '原约束', '原安排', '方案数'], 0.0, require_formula_wb=wb_f)
        rec.add('feasibility_formula_driven', ff_ok, '可行方案判定由Excel公式驱动')

        cf_ok, cf_msg = _counterfactual_017(art)
        rec.add('counterfactual_recalc', cf_ok, cf_msg)
        rec.add('render_clean_pdf', bool(rend.get('ok')), f'pages={{rend.get("page_count")}}')
    finally:
        if wb_v: wb_v.close()
        if wb_f: wb_f.close()
    rec.emit()

if __name__ == '__main__':
    main()
'''
    gold_py = _XLSX_STYLE_BLOCK + r'''
import openpyxl

wb = openpyxl.Workbook()
ws = wb.active
ws.title = '排期约束与求解'
_copy_input_sheet(wb)
memo = _read_memo_lines()

ws['A1'] = '巡回修复课堂四日排期可行性验证与调整方案'
ws.merge_cells('A1:J1')

ws['A2'] = '规则依据'
ws['B2'] = ' | '.join(memo)
ws['A3'] = '原约束：南室周四消防检查(1启用/0移至下周)'
ws['B3'] = 1

# Availability matrix referencing 现场记录 text dynamically with FIND!
ws['A5'] = '课程每日可排性数值矩阵(1=可到,0=不可)'
headers_av = ['课程', '地点', '周一(1)', '周二(2)', '周三(3)', '周四(4)', '顺序约束说明']
for c, h in enumerate(headers_av, 1):
    ws.cell(6, c, h)

notes_seq = [
    '基础课，周一或周二',
    '装盒必须在调色之后(调色<装盒)',
    '扫描必须在装帧次日(扫描=装帧+1)',
    '若南室周四消防检查启用则装盒不能周四',
]
for idx in range(4):
    sr = 2 + idx
    tr = 7 + idx
    ws.cell(tr, 1, f"='现场记录'!A{sr}")
    ws.cell(tr, 2, f"='现场记录'!C{sr}")
    ws.cell(tr, 3, f'=IF(ISNUMBER(FIND("周一",\'现场记录\'!B{sr})),1,0)')
    ws.cell(tr, 4, f'=IF(ISNUMBER(FIND("周二",\'现场记录\'!B{sr})),1,0)')
    ws.cell(tr, 5, f'=IF(ISNUMBER(FIND("周三",\'现场记录\'!B{sr})),1,0)')
    if idx == 3:
        ws.cell(tr, 6, f'=IF($B$3=1,0,IF(ISNUMBER(FIND("周四",\'现场记录\'!B{sr})),1,0))')
    else:
        ws.cell(tr, 6, f'=IF(ISNUMBER(FIND("周四",\'现场记录\'!B{sr})),1,0)')
    ws.cell(tr, 7, notes_seq[idx])

# Enumerate the 4 candidate schedules (装帧day, 调色day, 扫描=装帧+1, 装盒day)
ws['A12'] = '排期方案枚举与原约束冲突检验(1=周一,2=周二,3=周三,4=周四)'
headers_enum = ['方案编号', '装帧日', '调色日', '扫描日(=装帧+1)', '装盒日', '讲师与消防可用', '先后顺序成立', '四课无同日冲突', '原约束可行(1/0)', '冲突或可行说明']
for c, h in enumerate(headers_enum, 1):
    ws.cell(13, c, h)

candidates = [
    ('原约束试排1(装帧周一)', 1, 1, 3),
    ('原约束试排2(装帧周二)', 2, 1, 3),
    ('调整候选A(调色周一,装盒周四)', 2, 1, 4),
    ('调整推荐方案(北室连排+南室连排)', 1, 3, 4),
]
for idx, (label, d_bind, d_tone, d_box) in enumerate(candidates):
    tr = 14 + idx
    ws.cell(tr, 1, label)
    ws.cell(tr, 2, d_bind)
    ws.cell(tr, 3, d_tone)
    ws.cell(tr, 4, f'=B{tr}+1')
    ws.cell(tr, 5, d_box)
    ws.cell(tr, 6, f'=AND(INDEX(C$7:F$7,B{tr})=1,INDEX(C$8:F$8,C{tr})=1,INDEX(C$9:F$9,D{tr})=1,INDEX(C$10:F$10,E{tr})=1)')
    ws.cell(tr, 7, f'=AND(D{tr}=B{tr}+1,E{tr}>C{tr})')
    ws.cell(tr, 8, f'=AND(B{tr}<>C{tr},B{tr}<>D{tr},B{tr}<>E{tr},C{tr}<>D{tr},C{tr}<>E{tr},D{tr}<>E{tr})')
    ws.cell(tr, 9, f'=IF(AND(F{tr},G{tr},H{tr}),1,0)')
    ws.cell(tr, 10, f'=IF(I{tr}=1,"全部约束满足，可执行",IF(NOT(F{tr}),"受南室周四消防检查或讲师时间限制不可用",IF(AND(B{tr}=1,C{tr}=1),"装帧周一与调色周一冲突",IF(AND(D{tr}=3,E{tr}=3),"装帧周二则扫描周三与装盒周三冲突","日期或顺序冲突"))))')

ws.cell(18, 1, '原约束下可行方案数')
ws.cell(18, 9, '=SUM(I14:I17)')
ws.cell(18, 10, '=IF(I18=0,"原约束无解：装盒只能周三、调色只能周一；装帧周一撞调色，装帧周二则扫描周三撞装盒","存在可行方案")')

# Final Adjusted Schedule (after moving South room Thursday fire check to next week)
ws['A20'] = '调整后可执行日程与场地交接（将南室周四消防检查移至下一周）'
headers_fin = ['星期', '日期序号', '课程', '地点', '讲师可到核验', '场地交接与衔接说明']
for c, h in enumerate(headers_fin, 1):
    ws.cell(21, c, h)

adj_plan = [
    ('周一', 1, '装帧', '北室', '=INDEX(C$7:F$7,B22)', '北室开课，提前确认装订器材与次日扫描设备'),
    ('周二', 2, '扫描', '北室', '=INDEX(C$9:F$9,B23)', '紧接装帧次日于北室开课，结束后北室清场移交南室筹备'),
    ('周三', 3, '调色', '南室', '=INDEX(C$8:F$8,B24)', '转场至南室开课，为周四装盒准备材料'),
    ('周四', 4, '装盒', '南室', '=IF(ISNUMBER(FIND("周四",\'现场记录\'!B5)),1,0)', '消防检查移至下周后南室周四释放，在调色之后完成装盒并结束四日巡回'),
]
for idx, (wk, dnum, cname, room, fchk, hnote) in enumerate(adj_plan):
    tr = 22 + idx
    ws.cell(tr, 1, wk)
    ws.cell(tr, 2, dnum)
    ws.cell(tr, 3, cname)
    ws.cell(tr, 4, room)
    ws.cell(tr, 5, fchk)
    ws.cell(tr, 6, hnote)

_style_sheet(ws, header_rows=(1, 6, 13, 21))
wb.save('/output/result.xlsx')
'''
    bad_py = r'''import openpyxl
wb = openpyxl.Workbook()
ws = wb.active
ws.title = '排期结果'
ws.append(['课程', '日期', '地点'])
ws.append(['装帧', '周一', '北室'])
ws.append(['扫描', '周二', '北室'])
ws.append(['调色', '周三', '南室'])
ws.append(['装盒', '周四', '南室'])
ws.append(['原约束结论', '无解', '0'])
wb.save('/output/result.xlsx')
'''
    return {
        'expectedArtifact': 'result.xlsx',
        'difficulty': 'hard',
        'promptSuffix': (
            '输出至 `/output/result.xlsx`。保留原始《现场记录》工作表；在排期模型中建立‘南室周四消防检查’开关（1启用/0移至下周）'
            '及讲师每日可排性数值判定矩阵，使用公式计算原约束可行方案数（无解=0）与冲突证据，并列明调整后的可执行日程与场地交接。'
        ),
        'rubricChecks': rubric,
        'verifyPy': verify_py,
        'goldSolverPy': gold_py,
        'badSolverPy': bad_py,
    }


def _build_off_r_018() -> dict:
    rubric = {
        'artifact_valid_xlsx': 1,
        'formula_presence': 1,
        'zero_formula_errors': 1,
        'opt_week1_1850_and_surplus_250': 1,
        'opt_week2_1630_and_surplus_470': 1,
        'opt_total_cost_3480': 1,
        'all_four_schemes_compared': 1,
        'unique_lowest_selected': 1,
        'fixed_fare_and_cap_traceable': 1,
        'counterfactual_recalc': 1,
        'render_clean_pdf': 1,
    }
    verify_py = _XLSX_VERIFY_PREAMBLE + f'''
RUBRIC_KEYS = {list(rubric.keys())!r}

def main():
    rec = lib.CheckRecorder()
    art = lib.discover_artifact(expected_name='result.xlsx', suffixes=('.xlsx',))
    if art is None or not art.is_file() or art.stat().st_size == 0:
        rec.preflight('artifact_exists', False, 'result.xlsx missing')
        rec.gate('missing expected result.xlsx')
        for k in RUBRIC_KEYS: rec.add(k, False, 'artifact missing')
        rec.emit(); return

    wb_v = wb_f = None
    try:
        wb_v, wb_f = lib.xlsx_recalc(art)
    except Exception as exc:
        rec.preflight('xlsx_recalc', False, str(exc))
        rec.gate('failed to load or recalculate xlsx')
        for k in RUBRIC_KEYS: rec.add(k, False, str(exc))
        rec.emit(); return

    try:
        rec.add('artifact_valid_xlsx', True, art.name)
        has_f, f_cnt = lib.xlsx_has_real_formulas(wb_f, min_count=6)
        rec.add('formula_presence', has_f, f'real_formulas={{f_cnt}}')

        errs = lib.xlsx_formula_error_cells(wb_v)
        rend = lib.render_office_document(art)
        rec.add('zero_formula_errors', (not errs) and (not rend.get('formula_error_tokens')), f'errs={{errs}}')

        w1_ok = (
            lib.xlsx_has_value_in_row(wb_v, ['青岩', '方案1', '方案一', '最优', '推荐', '首周'], 1850.0, require_formula_wb=wb_f)
            and lib.xlsx_has_value_in_row(wb_v, ['青岩', '方案1', '方案一', '最优', '推荐', '首周', '结余'], 250.0, require_formula_wb=wb_f)
        )
        rec.add('opt_week1_1850_and_surplus_250', w1_ok, '首周青岩+荷田支出1850、结余250(公式)')

        w2_ok = (
            lib.xlsx_has_value_in_row(wb_v, ['白桦', '芦港', '方案1', '方案一', '最优', '推荐', '次周'], 1630.0, require_formula_wb=wb_f)
            and lib.xlsx_has_value_in_row(wb_v, ['白桦', '芦港', '方案1', '方案一', '最优', '推荐', '次周', '结余'], 470.0, require_formula_wb=wb_f)
        )
        rec.add('opt_week2_1630_and_surplus_470', w2_ok, '次周白桦+芦港支出1630、结余470(公式)')

        tot_ok = lib.xlsx_has_value_in_row(wb_v, ['方案1', '方案一', '最优', '推荐', '合计', '总计', '最低'], 3480.0, require_formula_wb=wb_f)
        rec.add('opt_total_cost_3480', tot_ok, '四场两周合计3480(公式)')

        f_cells = lib.xlsx_formula_cells(wb_f)
        f_vals = [float(wb_v[sh][coord].value) for (sh, coord) in f_cells if isinstance(wb_v[sh][coord].value, (int, float)) and not isinstance(wb_v[sh][coord].value, bool)]
        all4 = all(any(abs(v - tgt) < 0.5 for v in f_vals) for tgt in (3480.0, 3690.0, 3820.0, 4030.0))
        rec.add('all_four_schemes_compared', all4, '比较全部四种分配方案(3480/3690/3820/4030)')

        blob = lib.xlsx_text_blob(wb_v)
        uniq_ok = ('青岩' in blob and '荷田' in blob and '白桦' in blob and '芦港' in blob) and any(k in blob for k in ('唯一最低', '仅此一项', '最低成本', '唯一最优', '最优')) and tot_ok
        rec.add('unique_lowest_selected', uniq_ok, '明确仅此一种方案为最低成本')

        cap_ok = ('280' in blob and '2100' in blob) and any(k in blob for k in ('超上限', '超支', '超限', '不合规', '超预算', '-20'))
        rec.add('fixed_fare_and_cap_traceable', cap_ok, '体现每周固定车费280和上限2100约束')

        cf_ok, cf_msg = lib.xlsx_probe_counterfactual_recalc(
            art,
            seed_inputs=[('青岩', 720, 820), ('芦港', 650, 750)],
            expected_new_targets=[
                (['方案1', '方案一', '青岩', '最优', '推荐', '首周'], 1950.0),
                (['方案1', '方案一', '白桦', '最优', '推荐', '次周'], 1730.0),
                (['方案1', '方案一', '最优', '推荐', '合计', '总计', '最低'], 3680.0),
            ],
        )
        rec.add('counterfactual_recalc', cf_ok, cf_msg)
        rec.add('render_clean_pdf', bool(rend.get('ok')), f'pages={{rend.get("page_count")}}')
    finally:
        if wb_v: wb_v.close()
        if wb_f: wb_f.close()
    rec.emit()

if __name__ == '__main__':
    main()
'''
    gold_py = _XLSX_STYLE_BLOCK + r'''
import openpyxl

wb = openpyxl.Workbook()
ws = wb.active
ws.title = '两周线路与差旅决策'
_copy_input_sheet(wb)
memo = _read_memo_lines()

ws['A1'] = '流动放映队两周线路与差旅预算方案比选表'
ws.merge_cells('A1:K1')

ws['A2'] = '每周固定车费'
ws['B2'] = 280
ws['C2'] = '每周现金上限'
ws['D2'] = 2100
ws['E2'] = '规则依据'
ws['F2'] = ' | '.join(memo)

headers = [
    '方案名称', '首周东线', '首周西线', '次周东线', '次周西线',
    '首周现金支出', '首周结余', '次周现金支出', '次周结余',
    '两周四场总支出', '上限合规与结论'
]
for c, h in enumerate(headers, 1):
    ws.cell(4, c, h)

# In 现场记录: row2=白桦, row3=青岩, row4=荷田, row5=芦港; col B=首周报价, col C=次周报价
schemes = [
    ('方案1（青岩+荷田 / 白桦+芦港）', '青岩', '荷田', '白桦', '芦港', 3, 4, 2, 5),
    ('方案2（青岩+芦港 / 白桦+荷田）', '青岩', '芦港', '白桦', '荷田', 3, 5, 2, 4),
    ('方案3（白桦+荷田 / 青岩+芦港）', '白桦', '荷田', '青岩', '芦港', 2, 4, 3, 5),
    ('方案4（白桦+芦港 / 青岩+荷田）', '白桦', '芦港', '青岩', '荷田', 2, 5, 3, 4),
]

for idx, (sname, w1e, w1w, w2e, w2w, r1e, r1w, r2e, r2w) in enumerate(schemes):
    tr = 5 + idx
    ws.cell(tr, 1, sname)
    ws.cell(tr, 2, f"='现场记录'!A{r1e}")
    ws.cell(tr, 3, f"='现场记录'!A{r1w}")
    ws.cell(tr, 4, f"='现场记录'!A{r2e}")
    ws.cell(tr, 5, f"='现场记录'!A{r2w}")
    ws.cell(tr, 6, f"='现场记录'!B{r1e}+'现场记录'!B{r1w}+$B$2")
    ws.cell(tr, 7, f'=$D$2-F{tr}')
    ws.cell(tr, 8, f"='现场记录'!C{r2e}+'现场记录'!C{r2w}+$B$2")
    ws.cell(tr, 9, f'=$D$2-H{tr}')
    ws.cell(tr, 10, f'=F{tr}+H{tr}')
    ws.cell(tr, 11, f'=IF(OR(G{tr}<0,I{tr}<0),"超每周2100现金上限，不合规",IF(J{tr}=MIN($J$5:$J$8),"合规且为唯一最低成本方案","合规但成本非最低"))')

ws.cell(10, 1, '最终最优方案')
ws.cell(10, 2, '=INDEX(A5:A8,MATCH(MIN(J5:J8),J5:J8,0))')
ws.cell(10, 6, '=INDEX(F5:F8,MATCH(MIN(J5:J8),J5:J8,0))')
ws.cell(10, 7, '=INDEX(G5:G8,MATCH(MIN(J5:J8),J5:J8,0))')
ws.cell(10, 8, '=INDEX(H5:H8,MATCH(MIN(J5:J8),J5:J8,0))')
ws.cell(10, 9, '=INDEX(I5:I8,MATCH(MIN(J5:J8),J5:J8,0))')
ws.cell(10, 10, '=MIN(J5:J8)')
ws.cell(10, 11, '首周青岩+荷田1850(结余250)，次周白桦+芦港1630(结余470)，总支出3480唯一最低')

_style_sheet(ws, header_rows=(1, 4))
wb.save('/output/result.xlsx')
'''
    bad_py = r'''import openpyxl
wb = openpyxl.Workbook()
ws = wb.active
ws.title = '放映队线路'
ws.append(['方案', '首周', '次周', '总计'])
ws.append(['首周青岩荷田次周白桦芦港', 1850, 1630, 3480])
wb.save('/output/result.xlsx')
'''
    return {
        'expectedArtifact': 'result.xlsx',
        'difficulty': 'medium',
        'promptSuffix': (
            '输出至 `/output/result.xlsx`。保留原始《现场记录》工作表作为唯一静态输入源，'
            '在方案比选表中使用公式枚举全部四种一东一西分配组合，计算每周现金支出、结余、上限合规性及最低总成本方案。'
        ),
        'rubricChecks': rubric,
        'verifyPy': verify_py,
        'goldSolverPy': gold_py,
        'badSolverPy': bad_py,
    }


OFF_R_SPECS_A: dict[str, dict] = {
    'OFF-R-001': _build_off_r_001(),
    'OFF-R-002': _build_off_r_002(),
    'OFF-R-004': _build_off_r_004(),
    'OFF-R-006': _build_off_r_006(),
    'OFF-R-008': _build_off_r_008(),
    'OFF-R-009': _build_off_r_009(),
    'OFF-R-010': _build_off_r_010(),
    'OFF-R-012': _build_off_r_012(),
    'OFF-R-014': _build_off_r_014(),
    'OFF-R-015': _build_off_r_015(),
    'OFF-R-017': _build_off_r_017(),
    'OFF-R-018': _build_off_r_018(),
}
