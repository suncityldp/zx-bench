"""Office v2 deterministic specifications, verifiers, and solvers for OFF-R-019 through OFF-R-030."""
from __future__ import annotations

import json
import textwrap


def _excel_verify_script(
    checks_code: str,
    seed_inputs: list[tuple[str, float | int, float | int]],
    expected_new_targets: list[tuple[list[str], float]],
    all_check_names: list[str],
    abs_tol: float = 0.1,
) -> str:
    """Build a self-contained /contract/verify.py script for an Excel deliverable."""
    seed_json = json.dumps(seed_inputs, ensure_ascii=False)
    targets_json = json.dumps(expected_new_targets, ensure_ascii=False)
    names_json = json.dumps(all_check_names, ensure_ascii=False)
    indented_checks = textwrap.indent(textwrap.dedent(checks_code).strip(), '        ')
    return f'''"""Deterministic + LibreOffice recalculation + counterfactual verifier."""
from __future__ import annotations

import json
import math
import re
from pathlib import Path

from office_v2_lib import (
    MATERIALS_DIR,
    SUBMITTED_DIR,
    CheckRecorder,
    contains_all_numbers,
    discover_artifact,
    file_sha256,
    material_hashes,
    render_office_document,
    xlsx_find_row_dict,
    xlsx_formula_error_cells,
    xlsx_has_real_formulas,
    xlsx_probe_counterfactual_recalc,
    xlsx_recalc,
    xlsx_text_blob,
)

ALL_CHECKS = {names_json}
SEED_INPUTS = {seed_json}
EXPECTED_NEW_TARGETS = {targets_json}


def _fail_rest(rec: CheckRecorder, reason: str) -> None:
    done = {{c['name'] for c in rec.checks}}
    for name in ALL_CHECKS:
        if name not in done:
            rec.add(name, False, reason)


def has_row_val(wb_v, wb_f, kw_groups, target: float, tol: float = 0.05) -> bool:
    """Return True if a row matching all keyword groups holds `target` in a formula cell."""
    first = list(kw_groups[0]) if isinstance(kw_groups[0], (list, tuple)) else [kw_groups[0]]
    for hit in xlsx_find_row_dict(wb_v, first, wb_f):
        ok_kw = all(
            any(k in hit['text'] for k in (g if isinstance(g, (list, tuple)) else [g]))
            for g in kw_groups
        )
        if ok_kw and any(math.isclose(x[1], float(target), rel_tol=1e-4, abs_tol=tol) for x in hit['formula_nums']):
            return True
    return False


def main() -> None:
    rec = CheckRecorder()
    art = discover_artifact(SUBMITTED_DIR, expected_name='result.xlsx', suffixes=('.xlsx',))
    orig_hashes = material_hashes(MATERIALS_DIR)
    is_fresh = art is not None and art.is_file() and (file_sha256(art) not in orig_hashes)
    rec.preflight('deliverable_not_input_copy', is_fresh, str(art) if art else 'missing')
    if not rec.add('deliverable_exists', is_fresh, str(art) if art else 'result.xlsx missing'):
        rec.gate('missing or copied result.xlsx')
        _fail_rest(rec, 'deliverable missing')
        rec.emit()
        return

    wb_v = wb_f = None
    try:
        wb_v, wb_f = xlsx_recalc(art)
    except Exception as exc:
        rec.gate(f'xlsx_recalc failed: {{exc}}')
        _fail_rest(rec, f'xlsx_recalc error: {{exc}}')
        rec.emit()
        return

    try:
        ok_f, f_cnt = xlsx_has_real_formulas(wb_f, min_count=3)
        rec.add('has_real_formulas', ok_f, f'real_formulas={{f_cnt}}')

        errs = xlsx_formula_error_cells(wb_v)
        rec.add('no_formula_errors', len(errs) == 0, '; '.join(errs[:5]))

        blob = xlsx_text_blob(wb_v)
{indented_checks}
    finally:
        if wb_v is not None:
            wb_v.close()
        if wb_f is not None:
            wb_f.close()

    ok_cf, cf_msg = xlsx_probe_counterfactual_recalc(
        art,
        [tuple(x) for x in SEED_INPUTS],
        [(list(k), float(v)) for k, v in EXPECTED_NEW_TARGETS],
        abs_tol={abs_tol},
    )
    rec.add('counterfactual_recalc', ok_cf, cf_msg)

    ren = render_office_document(art, max_pages=8)
    pdf_txt = ren.get('pdf_text', '')
    ok_ren = bool(ren.get('ok')) and not ren.get('formula_error_tokens') and ('###' not in pdf_txt)
    rec.add(
        'render_clean',
        ok_ren,
        f"pages={{ren.get('page_count')}}, ink={{ren.get('ink_ratios')}}, err={{ren.get('error')}}",
    )
    rec.emit()


if __name__ == '__main__':
    main()
'''


_GOLD_XLSX_HELPERS = '''
import re
from pathlib import Path
import openpyxl
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

FONT_NAME = 'WenQuanYi Zen Hei'
THIN = Side(style='thin', color='CBD5E1')
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
FILL_TITLE = PatternFill('solid', fgColor='1E3A5F')
FILL_HDR = PatternFill('solid', fgColor='2B547E')
FILL_SUB = PatternFill('solid', fgColor='E2E8F0')
FILL_ZEBRA = PatternFill('solid', fgColor='F8FAFC')
FILL_ACCENT = PatternFill('solid', fgColor='ECFDF5')
FILL_INPUT = PatternFill('solid', fgColor='FEF9C3')
FONT_TITLE = Font(name=FONT_NAME, size=13, bold=True, color='FFFFFF')
FONT_HDR = Font(name=FONT_NAME, size=10, bold=True, color='FFFFFF')
FONT_BOLD = Font(name=FONT_NAME, size=10, bold=True, color='0F172A')
FONT_BODY = Font(name=FONT_NAME, size=10, color='0F172A')
FONT_NOTE = Font(name=FONT_NAME, size=9, color='475569')


def style_sheet(ws, title: str, ncols: int, col_widths: list[int], currency_cols: set[int] | None = None):
    ws.views.sheetView[0].showGridLines = True
    ws.page_setup.orientation = ws.ORIENTATION_LANDSCAPE
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=ncols)
    c = ws.cell(1, 1, title)
    c.font = FONT_TITLE
    c.fill = FILL_TITLE
    c.alignment = Alignment(horizontal='left', vertical='center', indent=1)
    ws.row_dimensions[1].height = 28
    for idx, w in enumerate(col_widths, 1):
        ws.column_dimensions[get_column_letter(idx)].width = w
    if currency_cols:
        ws._currency_cols = currency_cols


def style_header_row(ws, row_idx: int, headers: list[str]):
    ws.row_dimensions[row_idx].height = 22
    for c_idx, h in enumerate(headers, 1):
        cell = ws.cell(row_idx, c_idx, h)
        cell.font = FONT_HDR
        cell.fill = FILL_HDR
        cell.border = BORDER
        cell.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)


def style_data_row(ws, row_idx: int, ncols: int, *, bold: bool = False, fill=None, num_fmt: dict[int, str] | None = None):
    ws.row_dimensions[row_idx].height = 20
    for c_idx in range(1, ncols + 1):
        cell = ws.cell(row_idx, c_idx)
        cell.font = FONT_BOLD if bold else FONT_BODY
        if fill is not None:
            cell.fill = fill
        cell.border = BORDER
        is_num = isinstance(cell.value, (int, float)) or (isinstance(cell.value, str) and cell.value.startswith('='))
        cell.alignment = Alignment(horizontal='right' if is_num else 'left', vertical='center', wrap_text=True)
        if num_fmt and c_idx in num_fmt:
            cell.number_format = num_fmt[c_idx]
'''


def _bad_static_xlsx_solver(sheet_title: str, rows: list[list]) -> str:
    rows_json = json.dumps(rows, ensure_ascii=False)
    return f'''"""Negative control: writes static hardcoded summary values with zero Excel formulas."""
from pathlib import Path
import openpyxl

wb = openpyxl.Workbook()
ws = wb.active
ws.title = {sheet_title!r}
for row in {rows_json}:
    ws.append(row)
Path('/output').mkdir(parents=True, exist_ok=True)
wb.save('/output/result.xlsx')
'''


# ---------------------------------------------------------------------------
# Case-specific builders
# ---------------------------------------------------------------------------

def _spec_019() -> dict:
    checks = [
        'deliverable_exists',
        'has_headings',
        'audience_separated',
        'timeline_table_three_updates',
        'hall_and_hours_facts',
        'no_reopen_promise_guard',
        'followup_confirmation_and_recontact',
        'east_hall_two_options',
        'west_hall_capacity_no_seat_promise',
        'render_clean',
    ]
    verify_py = '''"""Deterministic verifier for OFF-R-019 (Word notice + FAQ card)."""
from __future__ import annotations

import json
import re
from pathlib import Path

from office_v2_lib import (
    MATERIALS_DIR,
    SUBMITTED_DIR,
    CheckRecorder,
    discover_artifact,
    docx_audience_separated,
    docx_inspect,
    file_sha256,
    material_hashes,
    render_office_document,
)

ALL_CHECKS = ''' + json.dumps(checks, ensure_ascii=False) + '''
NEGATIONS = ('不得', '不能', '不可', '禁止', '切勿', '严禁', '切忌', '不要', '无权', '不承诺', '不保证', '不确保', '并非', '未', '尚未', '暂不', '无法')


def _has_unnegated_promise(text: str, pattern: str) -> bool:
    for m in re.finditer(pattern, text):
        ctx_start = max(0, m.start() - 28)
        prefix = re.split(r'[。！？\\n；;]', text[ctx_start:m.start()])[-1]
        if not any(neg in (prefix + m.group(0)) for neg in NEGATIONS):
            return True
    return False


def main() -> None:
    rec = CheckRecorder()
    art = discover_artifact(SUBMITTED_DIR, expected_name='result.docx', suffixes=('.docx',))
    orig_hashes = material_hashes(MATERIALS_DIR)
    is_fresh = art is not None and art.is_file() and (file_sha256(art) not in orig_hashes)
    rec.preflight('deliverable_not_input_copy', is_fresh, str(art) if art else 'missing')
    if not rec.add('deliverable_exists', is_fresh, str(art) if art else 'result.docx missing'):
        rec.gate('missing or copied result.docx')
        for name in ALL_CHECKS[1:]:
            rec.add(name, False, 'deliverable missing')
        rec.emit()
        return

    try:
        info = docx_inspect(art)
    except Exception as exc:
        rec.gate(f'docx_inspect failed: {exc}')
        for name in ALL_CHECKS[1:]:
            rec.add(name, False, f'docx_inspect error: {exc}')
        rec.emit()
        return

    txt = info['full_text']
    rec.add('has_headings', info['heading_count'] >= 2 and bool(info['heading_levels']), f"headings={info['heading_count']}, levels={info['heading_levels']}")

    sep_ok = docx_audience_separated(art, SUBMITTED_DIR, info, ['通告', '读者', '闭馆'], ['前台', '应答', '内部'])
    rec.add('audience_separated', sep_ok, f"sections={info['section_count']}, breaks={info['page_breaks']}")

    has_tbl = False
    for tbl in info['tables']:
        t_str = '\\n'.join(' | '.join(r) for r in tbl)
        if ('16点' in t_str or '16:00' in t_str) and ('15点' in t_str or '15:00' in t_str) and ('20点40' in t_str or '20:40' in t_str):
            has_tbl = True
            break
    rec.add('timeline_table_three_updates', has_tbl, f"tables={len(info['tables'])}")

    facts_ok = ('东厅' in txt and '西厅' in txt and '17' in txt and '20' in txt and '21' in txt)
    rec.add('hall_and_hours_facts', facts_ok, 'checked 东厅/西厅 and 17/20/21')

    bad_reopen = _has_unnegated_promise(
        txt,
        r'(?:东厅[^。！？\\n，,；;]{0,18}(?:21点|21:00)[^。！？\\n，,；;]{0,12}(?:必重开|准时重开|准时恢复|准时开放|一定恢复|必定重开|确定重开|确定恢复|肯定恢复))|(?:(?:21点|21:00)[^。！？\\n，,；;]{0,10}(?:必重开|准时重开|准时恢复|准时开放|一定重开))',
    )
    reopen_ok = ('验电记录' in txt or '验电' in txt) and ('20点40' in txt or '20:40' in txt) and (not bad_reopen)
    rec.add('no_reopen_promise_guard', reopen_ok, f'bad_reopen_promise={bad_reopen}')

    followup_ok = (
        any(k in txt for k in ('值班员', '收到验电', '验电确认', '广播', '通知', '公告'))
        and any(k in txt for k in ('再次联系', '重新联系', '二次联系', '逐一联系', '联系提醒'))
        and ('预约' in txt)
    )
    rec.add('followup_confirmation_and_recontact', followup_ok, 'checked confirmation method & recontact group')

    two_opts = ('西厅' in txt and '余位' in txt) and any(k in txt for k in ('免费取消', '退订', '取消预约', '退约'))
    rec.add('east_hall_two_options', two_opts, 'checked west-hall seats or free cancellation')

    bad_seat = _has_unnegated_promise(txt, r'西厅[^。！？\\n，,；;]{0,15}(?:必有座|一定有座|保证有座|确保有座|绝对有座|全员有座|肯定有座)')
    west_ok = ('西厅' in txt and any(k in txt for k in ('余位', '有限', '先到先得', '正常开放')) and not bad_seat)
    rec.add('west_hall_capacity_no_seat_promise', west_ok, f'bad_seat_promise={bad_seat}')

    ren = render_office_document(art, max_pages=8)
    rec.add('render_clean', bool(ren.get('ok')) and not ren.get('formula_error_tokens'), f"pages={ren.get('page_count')}, ink={ren.get('ink_ratios')}")
    rec.emit()


if __name__ == '__main__':
    main()
'''
    gold_py = '''"""Gold solver for OFF-R-019: reads /input/* and writes /output/result.docx."""
from pathlib import Path
import openpyxl
import docx
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.shared import Pt, RGBColor

wb = openpyxl.load_workbook('/input/现场记录.xlsx', data_only=True)
ws = wb.active
records = [list(r) for r in ws.iter_rows(min_row=2, values_only=True) if any(r)]
memo_doc = docx.Document('/input/交班备忘.docx')
memo_lines = [p.text.strip() for p in memo_doc.paragraphs if p.text.strip()]

doc = docx.Document()
normal = doc.styles['Normal']
normal.font.name = 'WenQuanYi Zen Hei'
normal.font.size = Pt(10.5)

# Part 1: External Reader Notice
h1 = doc.add_heading('夜间阅览室临时闭馆及开放调整通告（对外张贴版）', level=1)
h1.alignment = WD_ALIGN_PARAGRAPH.CENTER

p_intro = doc.add_paragraph(
    '各位读者：接临时电力调度通知，本周六夜间阅览室开放安排已调整，具体以本通告及后续现场确认通知为准。'
)
p_intro.paragraph_format.space_after = Pt(6)

doc.add_heading('一、最新开放与供电状态', level=2)
doc.add_paragraph('1. 东厅：原周五16点工单通知周六17点至20点断电；周六15点更新通知断电延长至21点。截至周六20点40复核，值班台尚未收到东厅验电记录。根据安全规程，东厅须同时满足断电时段结束且值班员收到正式验电记录后方可恢复开放，目前无法确定21点准时重开。')
doc.add_paragraph('2. 西厅：周六全天及夜间维持正常开放，面向读者提供阅读席位。')

doc.add_heading('二、已预约东厅读者处理选项', level=2)
doc.add_paragraph('已预约周六夜间东厅席位的读者，可任选以下两种方式之一办理：')
doc.add_paragraph('• 选项一（改选西厅余位）：持原预约信息前往西厅登记入座。由于西厅容量有限且优先保障已有席位，现场仅按西厅实际余位先到先得协调，不作一定有座的承诺。')
doc.add_paragraph('• 选项二（免费取消）：通过原预约渠道或前台直接办理免费取消，不计入爽约记录。')

doc.add_heading('三、后续恢复确认与通知方式', level=2)
doc.add_paragraph('值班员收到供电部门出具的正式验电记录并完成设备安全复核后，将立即通过馆内广播、入口电子屏及官方预约平台推送恢复开放确认通知。请现场等候读者留意广播播报，或联系大厅前台查询最新进展。')

# Explicit page break separating external notice and internal FAQ card
doc.add_page_break()

# Part 2: Internal Front Desk FAQ Card & Recontact List
doc.add_heading('前台应答卡、时点追踪与再次联系清单（内部工作版）', level=1)
doc.add_paragraph(f"交班规则依据：{' '.join(memo_lines)}")

doc.add_heading('一、现场记录与三个更新时点状态对照表', level=2)
tbl = doc.add_table(rows=1, cols=4)
tbl.style = 'Table Grid'
hdr = tbl.rows[0].cells
for idx, text in enumerate(['记录阶段', '时点', '现场记录与状态变化', '对外口径与联系动作']):
    hdr[idx].text = text

action_map = {
    '原计划': '对外正常开放（历史基线，无受影响读者）',
    '工单': '初告周六17至20点东厅断电，按20点恢复登记预警',
    '更新': '东厅断电延至21点并明确西厅仍开放；须再次联系原按20点重开登记的读者',
    '复核': '未取得东厅验电记录；禁止承诺21点重开，须再次联系等待21点入馆及候补读者并待值班员验电确认后分流',
}
for rec_type, ts, detail in records:
    row_cells = tbl.add_row().cells
    row_cells[0].text = str(rec_type)
    row_cells[1].text = str(ts)
    row_cells[2].text = str(detail)
    row_cells[3].text = action_map.get(str(rec_type), '')

doc.add_heading('二、前台标准应答口径（禁止越线承诺）', level=2)
doc.add_paragraph('1. 关于东厅重开时间（红线）：周六20点40尚未取得验电记录，不得向任何读者承诺东厅21点必重开。应如实答复：“东厅需过了21点断电时段且值班员收到验电记录后才可恢复，收到确认后我们会立即广播并短信通知。”')
doc.add_paragraph('2. 关于西厅座位保障（红线）：西厅正常开放但容量有限，不得承诺西厅必有座。应告知：“东厅预约读者可选择前往西厅使用余位（先到先得，不保证全员有座），或直接免费取消本次预约。”')

doc.add_heading('三、需要再次联系的读者清单与闭环规则', level=2)
doc.add_paragraph('• 优先再次联系对象一：周五16点工单发布后、周六15点延长通知发布前，曾获悉“东厅20点恢复”并留存等待或保留20点后东厅预约的读者，须立即电话/短信告知闭馆已延至21点且重开待验电确认。')
doc.add_paragraph('• 优先再次联系对象二：周六15点至20点40期间登记候补东厅21点入场、或尚未确认“转西厅余位/免费取消”二选一的东厅预约读者，待值班员收到验电记录后第一时间定向发送重开或分流通知。')

Path('/output').mkdir(parents=True, exist_ok=True)
doc.save('/output/result.docx')
'''
    bad_py = '''"""Negative control for OFF-R-019: unseparated single doc with forbidden promises."""
from pathlib import Path
import docx

doc = docx.Document()
doc.add_paragraph(
    '通知：周六17至20点东厅停电，现调整到21点。东厅将于21点准时恢复开放，请读者在门口稍候。'
    '已预约东厅的读者也可直接去西厅，西厅必有座。'
)
Path('/output').mkdir(parents=True, exist_ok=True)
doc.save('/output/result.docx')
'''
    return {
        'expectedArtifact': 'result.docx',
        'difficulty': 'easy',
        'promptSuffix': '请将最终可直接使用、对外通告与内部应答卡按对象分页/分节隔离的 Word 文档保存至 /output/result.docx；严格依据《现场记录》和《交班备忘》，写明三个更新时点（16点、15点、20点40）状态、需再次联系的读者与两种处理选项，不得承诺东厅21点必重开或西厅必有座。',
        'rubricChecks': {k: 1 for k in checks},
        'verifyPy': verify_py,
        'goldSolverPy': gold_py,
        'badSolverPy': bad_py,
    }


def _spec_020() -> dict:
    checks = [
        'deliverable_exists',
        'has_real_formulas',
        'no_formula_errors',
        'team_a_day1_2h',
        'team_a_day2_3h_overlap_1h',
        'team_a_total_5h',
        'team_b_day2_active_1h_standby_075',
        'team_b_total_175',
        'grand_total_675_daily_split',
        'counterfactual_recalc',
        'render_clean',
    ]
    checks_code = '''
rec.add('team_a_day1_2h', has_row_val(wb_v, wb_f, ['甲', '1日'], 2.0), 'checked 甲 1日 = 2h')
ok_a2 = has_row_val(wb_v, wb_f, ['甲', '2日'], 3.0) and has_row_val(wb_v, wb_f, ['甲', ('2日', '重复', '交叉', '小计')], 1.0)
rec.add('team_a_day2_3h_overlap_1h', ok_a2, 'checked 甲 2日 = 3h and overlap = 1h')
rec.add('team_a_total_5h', has_row_val(wb_v, wb_f, ['甲', ('小计', '合计', '总计')], 5.0), 'checked 甲 total = 5h')
ok_b2 = (
    has_row_val(wb_v, wb_f, ['乙', '2日'], 1.0)
    and has_row_val(wb_v, wb_f, ['乙', '2日'], 0.75)
    and has_row_val(wb_v, wb_f, ['乙', '2日'], 1.75)
)
rec.add('team_b_day2_active_1h_standby_075', ok_b2, 'checked 乙 2日 active=1, standby_eq=0.75, sum=1.75')
rec.add('team_b_total_175', has_row_val(wb_v, wb_f, ['乙', ('小计', '合计', '总计')], 1.75), 'checked 乙 total = 1.75h')
ok_gt = has_row_val(wb_v, wb_f, [('总计', '合计', '两组总计')], 6.75) and ('1日' in blob and '2日' in blob and '甲' in blob and '乙' in blob)
rec.add('grand_total_675_daily_split', ok_gt, 'checked grand total = 6.75h with day/team split')
'''
    verify_py = _excel_verify_script(
        checks_code=checks_code,
        seed_inputs=[('K1', 22, 20)],
        expected_new_targets=[(['甲'], 4.0), (['甲'], 7.0), (['总计', '合计', '两组总计'], 8.75)],
        all_check_names=checks,
    )
    gold_py = _GOLD_XLSX_HELPERS + '''
def parse_day_hour(text: str) -> tuple[int, int]:
    m = re.search(r'(\\d+)日\\s*(\\d+)时', str(text))
    if not m:
        raise ValueError(f'Unparseable timestamp: {text}')
    return int(m.group(1)), int(m.group(2))


src = openpyxl.load_workbook('/input/现场记录.xlsx', data_only=True)
ws_src = src.active
rows = [list(r) for r in ws_src.iter_rows(min_row=2, values_only=True) if any(r)]

wb = openpyxl.Workbook()

# Sheet 1: Daily Report (all numeric outputs are Excel formulas -> no static collision)
ws_rep = wb.active
ws_rep.title = '工时核定日报'
style_sheet(ws_rep, '跨班设备巡查工时核定日报（按自然日与班组核算）', 8, [12, 10, 14, 16, 16, 16, 16, 36])
style_header_row(ws_rep, 3, ['班组', '自然日', '主动作业(h)', '主动重复扣减(h)', '有效待命原时(h)', '待命折算工时(h)', '核定可记工时(h)', '规则与差异说明'])

report_specs = [
    ('甲', '1日', 1, 'E', 'F', 'H', 'I', 'K1跨午夜切分：1日22时-24时计2小时', False),
    ('甲', '2日', 2, 'E', 'F', 'H', 'I', 'K1(00-02)与K2(01-03)在01-02交叉1小时，主动不重复计时净计3小时', False),
    ('甲', '小计', None, None, None, None, None, '甲组跨两日主动作业累计5小时，扣除重复1小时', True),
    ('乙', '1日', 1, 'K', 'L', 'N', 'O', '乙组1日无巡查及待命记录', False),
    ('乙', '2日', 2, 'K', 'L', 'N', 'O', 'K4主动1小时覆盖K3待命(02-03)，余3小时待命×0.25=0.75小时，共1.75小时', False),
    ('乙', '小计', None, None, None, None, None, '乙组主动作业1小时 + 折算待命0.75小时 = 1.75小时', True),
]
for idx, (team, day_lbl, day_num, c_act, c_dup, c_st, c_tot, note, is_sub) in enumerate(report_specs, 4):
    ws_rep.cell(idx, 1, team)
    ws_rep.cell(idx, 2, day_lbl)
    if not is_sub:
        ws_rep.cell(idx, 3, f'=SUMIFS(时段拆分明细!{c_act}$3:{c_act}$50,时段拆分明细!$B$3:$B$50,{day_num})')
        ws_rep.cell(idx, 4, f'=SUMIFS(时段拆分明细!{c_dup}$3:{c_dup}$50,时段拆分明细!$B$3:$B$50,{day_num})')
        ws_rep.cell(idx, 5, f'=SUMIFS(时段拆分明细!{c_st}$3:{c_st}$50,时段拆分明细!$B$3:$B$50,{day_num})')
        ws_rep.cell(idx, 6, f'=C{idx}*0+E{idx}*原始输入!$B$2')
        ws_rep.cell(idx, 7, f'=C{idx}+F{idx}')
    else:
        r1 = idx - 2
        r2 = idx - 1
        for ci, col_l in [(3, 'C'), (4, 'D'), (5, 'E'), (6, 'F'), (7, 'G')]:
            ws_rep.cell(idx, ci, f'=SUM({col_l}{r1}:{col_l}{r2})')
    ws_rep.cell(idx, 8, note)
    style_data_row(ws_rep, idx, 8, bold=is_sub, fill=FILL_SUB if is_sub else (FILL_ZEBRA if idx % 2 else None), num_fmt={3: '0.00', 4: '0.00', 5: '0.00', 6: '0.00', 7: '0.00'})

ws_rep.cell(10, 1, '两组总计')
ws_rep.cell(10, 2, '全周期')
for ci, col_l in [(3, 'C'), (4, 'D'), (5, 'E'), (6, 'F'), (7, 'G')]:
    ws_rep.cell(10, ci, f'={col_l}6+{col_l}9')
ws_rep.cell(10, 8, '不归并不同班组，两组核定可记工时总计6.75小时')
style_data_row(ws_rep, 10, 8, bold=True, fill=FILL_ACCENT, num_fmt={3: '0.00', 4: '0.00', 5: '0.00', 6: '0.00', 7: '0.00'})

# Sheet 2: Editable Input Records & Parameters
ws_in = wb.create_sheet('原始输入')
style_sheet(ws_in, '巡查记录原始输入与数值化参数（修改黄色单元格可自动重算）', 12, [10, 8, 12, 12, 10, 10, 10, 10, 10, 12, 12, 12])
ws_in.cell(2, 1, '待命折算系数').font = FONT_BOLD
c_coef = ws_in.cell(2, 2, 0.25)
c_coef.font = FONT_BOLD
c_coef.fill = FILL_INPUT
c_coef.border = BORDER
ws_in.cell(2, 3, '规则：同组同时段主动优先不重复，其余待命按1/4折算；午夜24时为自然日分界').font = FONT_NOTE

style_header_row(ws_in, 4, ['记录', '班组', '开工文本', '完工文本', '性质', '开工日', '开工时', '完工日', '完工时', '连续起始时', '连续完工时', '记录时长(h)'])
for idx, (rec_id, team, start_s, end_s, kind) in enumerate(rows, 5):
    sd, sh = parse_day_hour(start_s)
    ed, eh = parse_day_hour(end_s)
    ws_in.cell(idx, 1, rec_id)
    ws_in.cell(idx, 2, team)
    ws_in.cell(idx, 3, start_s)
    ws_in.cell(idx, 4, end_s)
    ws_in.cell(idx, 5, kind)
    ws_in.cell(idx, 6, sd)
    ws_in.cell(idx, 7, sh)
    ws_in.cell(idx, 8, ed)
    ws_in.cell(idx, 9, eh)
    ws_in.cell(idx, 10, f'=(F{idx}-1)*24+G{idx}')
    ws_in.cell(idx, 11, f'=(H{idx}-1)*24+I{idx}')
    ws_in.cell(idx, 12, f'=K{idx}-J{idx}')
    style_data_row(ws_in, idx, 12)
    for ci in (6, 7, 8, 9):
        ws_in.cell(idx, ci).fill = FILL_INPUT

# Sheet 3: 48-hour Timeline Calculation Grid
ws_grid = wb.create_sheet('时段拆分明细')
style_sheet(ws_grid, '48小时逐时工时归属与重叠扣除明细', 15, [10, 8, 10, 12, 12, 12, 12, 12, 12, 12, 12, 12, 12, 12, 12])
headers_g = [
    '连续时点h', '自然日', '日内时点',
    '甲主动次数', '甲主动有效', '甲主动重复', '甲待命次数', '甲待命有效', '甲可记工时',
    '乙主动次数', '乙主动有效', '乙主动重复', '乙待命次数', '乙待命有效', '乙可记工时',
]
style_header_row(ws_grid, 2, headers_g)
last_in = 4 + len(rows)
for h in range(48):
    r = h + 3
    ws_grid.cell(r, 1, h)
    ws_grid.cell(r, 2, f'=INT(A{r}/24)+1')
    ws_grid.cell(r, 3, f'=MOD(A{r},24)')
    ws_grid.cell(r, 4, f'=SUMPRODUCT((原始输入!$B$5:$B${last_in}="甲")*(原始输入!$E$5:$E${last_in}="主动")*(原始输入!$J$5:$J${last_in}<=A{r})*(原始输入!$K$5:$K${last_in}>=A{r}+1))')
    ws_grid.cell(r, 5, f'=IF(D{r}>0,1,0)')
    ws_grid.cell(r, 6, f'=MAX(0,D{r}-1)')
    ws_grid.cell(r, 7, f'=SUMPRODUCT((原始输入!$B$5:$B${last_in}="甲")*(原始输入!$E$5:$E${last_in}="待命")*(原始输入!$J$5:$J${last_in}<=A{r})*(原始输入!$K$5:$K${last_in}>=A{r}+1))')
    ws_grid.cell(r, 8, f'=IF(AND(E{r}=0,G{r}>0),1,0)')
    ws_grid.cell(r, 9, f'=E{r}+H{r}*原始输入!$B$2')
    ws_grid.cell(r, 10, f'=SUMPRODUCT((原始输入!$B$5:$B${last_in}="乙")*(原始输入!$E$5:$E${last_in}="主动")*(原始输入!$J$5:$J${last_in}<=A{r})*(原始输入!$K$5:$K${last_in}>=A{r}+1))')
    ws_grid.cell(r, 11, f'=IF(J{r}>0,1,0)')
    ws_grid.cell(r, 12, f'=MAX(0,J{r}-1)')
    ws_grid.cell(r, 13, f'=SUMPRODUCT((原始输入!$B$5:$B${last_in}="乙")*(原始输入!$E$5:$E${last_in}="待命")*(原始输入!$J$5:$J${last_in}<=A{r})*(原始输入!$K$5:$K${last_in}>=A{r}+1))')
    ws_grid.cell(r, 14, f'=IF(AND(K{r}=0,M{r}>0),1,0)')
    ws_grid.cell(r, 15, f'=K{r}+N{r}*原始输入!$B$2')
    style_data_row(ws_grid, r, 15)

Path('/output').mkdir(parents=True, exist_ok=True)
wb.save('/output/result.xlsx')
'''
    bad_py = _bad_static_xlsx_solver(
        '工时汇总',
        [
            ['班组', '1日', '2日', '合计'],
            ['甲', 2, 3, 5],
            ['乙', 0, 1.75, 1.75],
            ['总计', 2, 4.75, 6.75],
        ],
    )
    return {
        'expectedArtifact': 'result.xlsx',
        'difficulty': 'hard',
        'promptSuffix': '请将可编辑工作簿保存至 /output/result.xlsx；保留《现场记录》原始记录并拆出可编辑的起止日/时数值输入列（如 K1 开工时 22）及待命折算系数 0.25，跨午夜自然日切分、同组主动去重、待命折算与日报总计均须通过引用输入单元格的 Excel 公式动态计算。',
        'rubricChecks': {k: 1 for k in checks},
        'verifyPy': verify_py,
        'goldSolverPy': gold_py,
        'badSolverPy': bad_py,
    }


def _spec_021() -> dict:
    checks = [
        'deliverable_exists',
        'has_real_formulas',
        'no_formula_errors',
        'axu_day6_645',
        'axu_day7_160_total_805',
        'aliang_day6_400_day7_190',
        'aliang_total_590',
        'grand_total_1395_once_rules',
        'counterfactual_recalc',
        'render_clean',
    ]
    checks_code = '''
rec.add('axu_day6_645', has_row_val(wb_v, wb_f, ['阿许', '6日'], 645.0), 'checked 阿许 6日 = 645')
ok_axu7 = has_row_val(wb_v, wb_f, ['阿许', '7日'], 160.0) and has_row_val(wb_v, wb_f, ['阿许', ('小计', '合计', '总计')], 805.0)
rec.add('axu_day7_160_total_805', ok_axu7, 'checked 阿许 7日 = 160 & total = 805')
ok_al_days = has_row_val(wb_v, wb_f, ['阿梁', '6日'], 400.0) and has_row_val(wb_v, wb_f, ['阿梁', '7日'], 190.0)
rec.add('aliang_day6_400_day7_190', ok_al_days, 'checked 阿梁 6日 = 400, 7日 = 190')
rec.add('aliang_total_590', has_row_val(wb_v, wb_f, ['阿梁', ('小计', '合计', '总计')], 590.0), 'checked 阿梁 total = 590')
ok_gt = has_row_val(wb_v, wb_f, [('总计', '合计')], 1395.0) and has_row_val(wb_v, wb_f, ['阿许', '6日'], 45.0) and has_row_val(wb_v, wb_f, ['阿梁', '7日'], 30.0)
rec.add('grand_total_1395_once_rules', ok_gt, 'checked total=1395, cross-site=45, sub=30 once')
'''
    verify_py = _excel_verify_script(
        checks_code=checks_code,
        seed_inputs=[('阿许', 4, 5)],
        expected_new_targets=[(['阿许'], 745.0), (['阿许'], 905.0), (['总计', '合计'], 1495.0)],
        all_check_names=checks,
    )
    gold_py = _GOLD_XLSX_HELPERS + '''
src = openpyxl.load_workbook('/input/现场记录.xlsx', data_only=True)
ws_src = src.active
rows = [list(r) for r in ws_src.iter_rows(min_row=2, values_only=True) if any(r)]

wb = openpyxl.Workbook()

# Sheet 1: Settlement Summary & Daily Breakdown (all formulas -> safe from static mutation match)
ws_sum = wb.active
ws_sum.title = '津贴结算表'
style_sheet(ws_sum, '驻场技术员跨场津贴与应付结算表', 10, [10, 8, 12, 12, 12, 12, 12, 12, 12, 34])
style_header_row(ws_sum, 3, ['人员', '日期', '当日总工时', '首5h费用', '超时费用', '涉及场次数', '跨场津贴', '替班津贴', '应付小计', '规则复核说明'])

pairs = [('阿许', '6日', '跨甲乙两场，合并计7小时：5×80+2×100+45=645'),
         ('阿许', '7日', '单场乙2小时，未满5小时且无跨场/替班：2×80=160'),
         ('阿梁', '6日', '单场甲5小时，无超时、无跨场/替班：5×80=400'),
         ('阿梁', '7日', '单场甲2小时，已签收替班津贴仅计一次：2×80+30=190')]

last_in = 3 + len(rows)
for idx, (person, day_s, note) in enumerate(pairs, 4):
    ws_sum.cell(idx, 1, person)
    ws_sum.cell(idx, 2, day_s)
    ws_sum.cell(idx, 3, f'=SUMIFS(原始明细!$D$4:$D${last_in},原始明细!$A$4:$A${last_in},A{idx},原始明细!$B$4:$B${last_in},B{idx})')
    ws_sum.cell(idx, 4, f'=MIN(C{idx},规则参数!$B$3)*规则参数!$B$4')
    ws_sum.cell(idx, 5, f'=MAX(0,C{idx}-规则参数!$B$3)*规则参数!$B$5')
    ws_sum.cell(idx, 6, f'=IF(COUNTIFS(原始明细!$A$4:$A${last_in},A{idx},原始明细!$B$4:$B${last_in},B{idx},原始明细!$C$4:$C${last_in},"甲")>0,1,0)+IF(COUNTIFS(原始明细!$A$4:$A${last_in},A{idx},原始明细!$B$4:$B${last_in},B{idx},原始明细!$C$4:$C${last_in},"乙")>0,1,0)')
    ws_sum.cell(idx, 7, f'=IF(F{idx}>=2,规则参数!$B$6,0)')
    ws_sum.cell(idx, 8, f'=IF(AND(A{idx}="阿梁",B{idx}="7日",规则参数!$B$8=1,C{idx}>0),规则参数!$B$7,0)')
    ws_sum.cell(idx, 9, f'=D{idx}+E{idx}+G{idx}+H{idx}')
    ws_sum.cell(idx, 10, note)
    style_data_row(ws_sum, idx, 10, fill=FILL_ZEBRA if idx % 2 else None, num_fmt={9: '#,##0.00'})

# Person subtotals and Grand total
sub_specs = [
    (8, '阿许', '个人小计', '阿许6日645 + 7日160 = 805元'),
    (9, '阿梁', '个人小计', '阿梁6日400 + 7日190 = 590元'),
]
for r_idx, person, lbl, note in sub_specs:
    ws_sum.cell(r_idx, 1, person)
    ws_sum.cell(r_idx, 2, lbl)
    for c_idx, col_l in [(3, 'C'), (4, 'D'), (5, 'E'), (7, 'G'), (8, 'H'), (9, 'I')]:
        ws_sum.cell(r_idx, c_idx, f'=SUMIFS({col_l}$4:{col_l}$7,$A$4:$A$7,A{r_idx})')
    ws_sum.cell(r_idx, 6, '-')
    ws_sum.cell(r_idx, 10, note)
    style_data_row(ws_sum, r_idx, 10, bold=True, fill=FILL_SUB, num_fmt={9: '#,##0.00'})

ws_sum.cell(10, 1, '全部合计')
ws_sum.cell(10, 2, '当月总计')
for c_idx, col_l in [(3, 'C'), (4, 'D'), (5, 'E'), (7, 'G'), (8, 'H'), (9, 'I')]:
    ws_sum.cell(10, c_idx, f'=SUM({col_l}8:{col_l}9)')
ws_sum.cell(10, 6, '-')
ws_sum.cell(10, 10, '跨场45元与替班30元均只计一次，总应付1395元')
style_data_row(ws_sum, 10, 10, bold=True, fill=FILL_ACCENT, num_fmt={9: '#,##0.00'})

# Sheet 2: Personal Check Detail (per input record)
ws_in = wb.create_sheet('原始明细')
style_sheet(ws_in, '现场出勤原始记录与个人逐条可复核分摊', 7, [10, 10, 10, 12, 16, 16, 28])
style_header_row(ws_in, 3, ['人员', '日期', '场地', '工时(h)', '当日累计工时', '当日应付总额', '跨日/跨场/替班归属备注'])
for idx, (person, day_s, site, hrs) in enumerate(rows, 4):
    ws_in.cell(idx, 1, person)
    ws_in.cell(idx, 2, day_s)
    ws_in.cell(idx, 3, site)
    ws_in.cell(idx, 4, hrs)
    ws_in.cell(idx, 5, f'=SUMIFS(津贴结算表!$C$4:$C$7,津贴结算表!$A$4:$A$7,A{idx},津贴结算表!$B$4:$B$7,B{idx})')
    ws_in.cell(idx, 6, f'=SUMIFS(津贴结算表!$I$4:$I$7,津贴结算表!$A$4:$A$7,A{idx},津贴结算表!$B$4:$B$7,B{idx})')
    ws_in.cell(idx, 7, '同人同日按合并工时分档计费')
    style_data_row(ws_in, idx, 7)
    ws_in.cell(idx, 4).fill = FILL_INPUT

# Sheet 3: Rule Parameters
ws_p = wb.create_sheet('规则参数')
style_sheet(ws_p, '津贴计费规则参数表', 3, [22, 12, 34])
style_header_row(ws_p, 2, ['参数名称', '参数值', '来源依据'])
params = [
    ('首段工时阈值(h)', 5, '交班备忘：同人同日头5小时'),
    ('基础时段单价(元/h)', 80, '交班备忘：头5小时每小时80'),
    ('超时时段单价(元/h)', 100, '交班备忘：其余每小时100'),
    ('同日跨场津贴(元/次)', 45, '交班备忘：同日跨场另加45一次'),
    ('替班签收津贴(元/次)', 30, '交班备忘：7日阿梁替班签收后另加30'),
    ('替班签收标志(1=已签收)', 1, '交班备忘：本记录已签收'),
]
for idx, (pname, pval, psrc) in enumerate(params, 3):
    ws_p.cell(idx, 1, pname)
    ws_p.cell(idx, 2, pval)
    ws_p.cell(idx, 3, psrc)
    style_data_row(ws_p, idx, 3)

Path('/output').mkdir(parents=True, exist_ok=True)
wb.save('/output/result.xlsx')
'''
    bad_py = _bad_static_xlsx_solver(
        '结算表',
        [
            ['人员', '6日', '7日', '合计'],
            ['阿许', 645, 160, 805],
            ['阿梁', 400, 190, 590],
            ['合计', 1045, 350, 1395],
        ],
    )
    return {
        'expectedArtifact': 'result.xlsx',
        'difficulty': 'medium',
        'promptSuffix': '请将可编辑结算工作簿保存至 /output/result.xlsx；保留《现场记录》原始记录作为可修改输入单元格，个人逐日工时、分段计费、同日跨场津贴、替班津贴及汇总均须通过 Excel 公式动态引用输入单元格计算。',
        'rubricChecks': {k: 1 for k in checks},
        'verifyPy': verify_py,
        'goldSolverPy': gold_py,
        'badSolverPy': bad_py,
    }


def _spec_022() -> dict:
    checks = [
        'deliverable_exists',
        'has_real_formulas',
        'no_formula_errors',
        'cash_net_increase_19520',
        'recognized_revenue_15800',
        'platform_fee_480_net_15320',
        'unearned_1800_deposit_2400',
        'bridge_reconciliation_19520',
        'counterfactual_recalc',
        'render_clean',
    ]
    checks_code = '''
rec.add('cash_net_increase_19520', has_row_val(wb_v, wb_f, [('现金净增加', '净增加', '现金变动')], 19520.0), 'checked cash net increase = 19520')
rec.add('recognized_revenue_15800', has_row_val(wb_v, wb_f, [('确认票款', '已赚取票款', '票款收入')], 15800.0), 'checked recognized revenue = 15800')
ok_fee = has_row_val(wb_v, wb_f, [('平台费', '平台费用')], 480.0) and has_row_val(wb_v, wb_f, [('票款减费用', '票款净额', '净收益')], 15320.0)
rec.add('platform_fee_480_net_15320', ok_fee, 'checked platform fee=480 and net=15320')
ok_liab = has_row_val(wb_v, wb_f, [('未履约', '下月场次', '预收')], 1800.0) and has_row_val(wb_v, wb_f, [('押金', '应退押金')], 2400.0)
rec.add('unearned_1800_deposit_2400', ok_liab, 'checked unearned=1800 and deposit=2400')
ok_bridge = has_row_val(wb_v, wb_f, [('调节', '核对合计', '现金净增加', '差异调节')], 19520.0)
rec.add('bridge_reconciliation_19520', ok_bridge, 'checked reconciliation bridge = 19520')
'''
    verify_py = _excel_verify_script(
        checks_code=checks_code,
        seed_inputs=[('现场购票', 12800, 14800)],
        expected_new_targets=[(['确认票款'], 17800.0), (['票款减费用'], 17320.0), (['现金净增加'], 21520.0)],
        all_check_names=checks,
    )
    gold_py = _GOLD_XLSX_HELPERS + '''
src = openpyxl.load_workbook('/input/现场记录.xlsx', data_only=True)
ws_src = src.active
rows = [list(r) for r in ws_src.iter_rows(min_row=2, values_only=True) if any(r)]

wb = openpyxl.Workbook()

# Sheet 1: Reconciliation Summary (formulas only, referencing 原始记录明细)
ws_rep = wb.active
ws_rep.title = '现金与收入核对表'
style_sheet(ws_rep, '短期展览结项：现金变动与已赚取票款核对表', 4, [28, 16, 22, 42])
style_header_row(ws_rep, 3, ['核对项目', '金额(元)', '所属口径', '会计处理与差异解释'])

items = [
    ('本期现金流入小计', '=SUM(原始记录明细!D3:D7)', '现金流', '现场购票12800 + 预售全部收现5400 + 押金收现2400'),
    ('本期现金流出小计', '=SUM(原始记录明细!E3:E7)', '现金流', '已入场退票600 + 平台已扣费480'),
    ('本期现金净增加', '=B4-B5', '现金流核心结论', '期末净现金流入 = 20600 - 1080 = 19520元'),
    ('已入场预售票款', '=SUMIFS(原始记录明细!B3:B7,原始记录明细!A3:A7,"预售")-SUM(原始记录明细!F3:F7)', '权责发生制收入', '预售5400扣除下月未履约场次1800，本期入场确认3600元'),
    ('确认票款(已赚取票款)', '=SUMIFS(原始记录明细!B3:B7,原始记录明细!A3:A7,"现场购票")+B7-SUMIFS(原始记录明细!B3:B7,原始记录明细!A3:A7,"退回")', '权责发生制收入', '现场购票12800 + 已入场预售3600 - 已入场退款600 = 15800元'),
    ('平台费(单列费用)', '=SUMIFS(原始记录明细!B3:B7,原始记录明细!A3:A7,"平台费")', '期间费用', '平台费480单列费用，不冲减确认票款15800'),
    ('票款减费用净额', '=B8-B9', '收入扣费净额', '确认票款15800 - 平台费480 = 15320元'),
    ('未履约预售款(下月场次)', '=SUM(原始记录明细!F3:F7)', '递延收益/预收负债', '已收现但属下月场次，本期不确认收入(+1800)'),
    ('应退观众押金(负债)', '=SUMIFS(原始记录明细!B3:B7,原始记录明细!A3:A7,"押金")', '其他应付款(负债)', '期末须退观众，属代收负债不计收入(+2400)'),
    ('差异调节核对(票款减费用+两项负债)', '=B10+B11+B12', '双向核对', '15320 + 1800 + 2400 = 19520，与现金净增加完全勾稽(差额=0)'),
    ('调节勾稽差额', '=B6-B13', '校验位', '必须为0'),
]
for idx, (name, formula, cat, desc) in enumerate(items, 4):
    ws_rep.cell(idx, 1, name)
    ws_rep.cell(idx, 2, formula)
    ws_rep.cell(idx, 3, cat)
    ws_rep.cell(idx, 4, desc)
    is_key = name in ('本期现金净增加', '确认票款(已赚取票款)', '票款减费用净额', '差异调节核对(票款减费用+两项负债)')
    style_data_row(ws_rep, idx, 4, bold=is_key, fill=FILL_ACCENT if is_key else (FILL_ZEBRA if idx % 2 else None), num_fmt={2: '#,##0.00'})

# Sheet 2: Editable Raw Inputs
ws_in = wb.create_sheet('原始记录明细')
style_sheet(ws_in, '现场记录原始收支台账（输入修改自动触发核对重算）', 7, [14, 14, 24, 14, 14, 14, 14])
style_header_row(ws_in, 2, ['渠道', '金额(元)', '情形说明', '现金流入(元)', '现金流出(元)', '未履约预收(元)', '确认收入影响(元)'])
for idx, (channel, amt, note) in enumerate(rows, 3):
    ch = str(channel)
    nt = str(note)
    m_un = re.search(r'(\\d+)', nt) if '下月' in nt else None
    unearned = int(m_un.group(1)) if m_un else 0
    ws_in.cell(idx, 1, ch)
    ws_in.cell(idx, 2, amt)
    ws_in.cell(idx, 3, nt)
    ws_in.cell(idx, 4, f'=IF(OR(A{idx}="现场购票",A{idx}="预售",A{idx}="押金"),B{idx},0)')
    ws_in.cell(idx, 5, f'=IF(OR(A{idx}="退回",A{idx}="平台费"),B{idx},0)')
    ws_in.cell(idx, 6, unearned)
    ws_in.cell(idx, 7, f'=IF(A{idx}="现场购票",B{idx},IF(A{idx}="预售",B{idx}-F{idx},IF(A{idx}="退回",-B{idx},0)))')
    style_data_row(ws_in, idx, 7, num_fmt={2: '#,##0.00', 4: '#,##0.00', 5: '#,##0.00', 6: '#,##0.00', 7: '#,##0.00'})
    ws_in.cell(idx, 2).fill = FILL_INPUT

Path('/output').mkdir(parents=True, exist_ok=True)
wb.save('/output/result.xlsx')
'''
    bad_py = _bad_static_xlsx_solver(
        '现金与收入',
        [
            ['项目', '金额'],
            ['本期现金净增加', 19520],
            ['确认票款', 15800],
            ['平台费', 480],
        ],
    )
    return {
        'expectedArtifact': 'result.xlsx',
        'difficulty': 'medium',
        'promptSuffix': '请将可编辑核对工作簿保存至 /output/result.xlsx；保留《现场记录》原始金额单元格并全部使用 Excel 公式计算本期现金净增加、确认票款、平台费单列净额及未履约/押金差异调节表，确保修改输入后可自动重算。',
        'rubricChecks': {k: 1 for k in checks},
        'verifyPy': verify_py,
        'goldSolverPy': gold_py,
        'badSolverPy': bad_py,
    }


def _spec_023() -> dict:
    checks = [
        'deliverable_exists',
        'slide_count_ge_3',
        'has_editable_table',
        'has_editable_chart',
        'layout_no_overlap_or_oob',
        'missed_swipes_70_32_72',
        'per_offline_trip_35_1067_72',
        'priority_station_yunting',
        'correlation_not_causation',
        'recovery_coverage_and_kpi_denominator',
        'render_clean',
    ]
    verify_py = '''"""Deterministic verifier for OFF-R-023 (PowerPoint bus swipe analysis)."""
from __future__ import annotations

import json
from pathlib import Path

from office_v2_lib import (
    MATERIALS_DIR,
    SUBMITTED_DIR,
    CheckRecorder,
    contains_all_numbers,
    discover_artifact,
    file_sha256,
    material_hashes,
    pptx_inspect,
    render_office_document,
)

ALL_CHECKS = ''' + json.dumps(checks, ensure_ascii=False) + '''


def main() -> None:
    rec = CheckRecorder()
    art = discover_artifact(SUBMITTED_DIR, expected_name='result.pptx', suffixes=('.pptx',))
    orig_hashes = material_hashes(MATERIALS_DIR)
    is_fresh = art is not None and art.is_file() and (file_sha256(art) not in orig_hashes)
    rec.preflight('deliverable_not_input_copy', is_fresh, str(art) if art else 'missing')
    if not rec.add('deliverable_exists', is_fresh, str(art) if art else 'result.pptx missing'):
        rec.gate('missing or copied result.pptx')
        for name in ALL_CHECKS[1:]:
            rec.add(name, False, 'deliverable missing')
        rec.emit()
        return

    try:
        info = pptx_inspect(art)
    except Exception as exc:
        rec.gate(f'pptx_inspect failed: {exc}')
        for name in ALL_CHECKS[1:]:
            rec.add(name, False, f'pptx_inspect error: {exc}')
        rec.emit()
        return

    txt = info['full_text'] + '\\n' + info['notes_text']
    rec.add('slide_count_ge_3', info['slide_count'] >= 3, f"slides={info['slide_count']}")
    rec.add('has_editable_table', len(info['tables']) >= 1, f"tables={len(info['tables'])}")
    rec.add('has_editable_chart', len(info['charts']) >= 1, f"charts={len(info['charts'])}")
    geo_ok = (not info['overlap_violations']) and (not info['oob_violations'])
    rec.add('layout_no_overlap_or_oob', geo_ok, f"overlap={info['overlap_violations']}, oob={info['oob_violations']}")

    ok_miss, miss_list = contains_all_numbers(txt, [70, 32, 72], tol=0.05)
    rec.add('missed_swipes_70_32_72', ok_miss, f'missing={miss_list}')

    ok_rate, rate_miss = contains_all_numbers(txt, [35, 10.67, 72], tol=0.1)
    rec.add('per_offline_trip_35_1067_72', ok_rate, f'missing={rate_miss}')

    prio_ok = ('云亭' in txt) and any(k in txt for k in ('优先', '先修', '第一'))
    rec.add('priority_station_yunting', prio_ok, 'checked 云亭 priority recommendation')

    corr_ok = (
        any(k in txt for k in ('相关', '相关性'))
        and any(k in txt for k in ('不能断言', '并非因果', '非因果', '不是全部', '不代表全部', '不能直接归因', '非唯一'))
        and any(k in txt for k in ('客流', '登车人数'))
    )
    rec.add('correlation_not_causation', corr_ok, 'checked correlation vs causation + passenger load distinction')

    cov_ok = (
        any(k in txt for k in ('覆盖', '恢复策略'))
        and any(k in txt for k in ('分母', '登车人数', '离线车次', '车次'))
        and any(k in txt for k in ('复核', '验证', '验收', '责任'))
    )
    rec.add('recovery_coverage_and_kpi_denominator', cov_ok, 'checked recovery coverage, denominator, responsibility')

    ren = render_office_document(art, max_pages=8)
    rec.add('render_clean', bool(ren.get('ok')) and not ren.get('formula_error_tokens'), f"pages={ren.get('page_count')}, ink={ren.get('ink_ratios')}")
    rec.emit()


if __name__ == '__main__':
    main()
'''
    gold_py = '''"""Gold solver for OFF-R-023: reads /input/* and writes /output/result.pptx."""
from pathlib import Path
import openpyxl
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor
from pptx.enum.chart import XL_CHART_TYPE, XL_LEGEND_POSITION
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import PP_ALIGN
from pptx.util import Inches, Pt

wb = openpyxl.load_workbook('/input/现场记录.xlsx', data_only=True)
ws = wb.active
raw = [list(r) for r in ws.iter_rows(min_row=2, values_only=True) if any(r)]
stats = []
for st, trips, board, valid, offline in raw:
    missed = board - valid
    per_off = missed / offline
    miss_rate = missed / board * 100
    stats.append({
        'station': st, 'trips': trips, 'board': board, 'valid': valid,
        'offline': offline, 'missed': missed, 'per_off': per_off, 'miss_rate': miss_rate,
    })
stats.sort(key=lambda x: (-x['per_off'], -x['missed']))
top_st = stats[0]['station']
total_off = sum(x['offline'] for x in stats)

prs = Presentation()
prs.slide_width = Inches(13.333)
prs.slide_height = Inches(7.5)
blank = prs.slide_layouts[6]

FONT = 'WenQuanYi Zen Hei'
NAVY = RGBColor(0x1E, 0x3A, 0x5F)
SLATE = RGBColor(0x33, 0x41, 0x55)
LIGHT = RGBColor(0xF1, 0xF5, 0xF9)
ACCENT = RGBColor(0xD9, 0x77, 0x06)
WHITE = RGBColor(0xFF, 0xFF, 0xFF)


def add_box(slide, left, top, width, height, title, lines, fill_rgb=LIGHT, title_rgb=NAVY, font_size=13):
    shp = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(left), Inches(top), Inches(width), Inches(height))
    shp.fill.solid()
    shp.fill.fore_color.rgb = fill_rgb
    shp.line.color.rgb = RGBColor(0xCB, 0xD5, 0xE1)
    tf = shp.text_frame
    tf.word_wrap = True
    tf.margin_left = Inches(0.18)
    tf.margin_right = Inches(0.18)
    tf.margin_top = Inches(0.12)
    p0 = tf.paragraphs[0]
    p0.text = title
    p0.font.name = FONT
    p0.font.size = Pt(font_size + 2)
    p0.font.bold = True
    p0.font.color.rgb = title_rgb
    for ln in lines:
        p = tf.add_paragraph()
        p.text = ln
        p.font.name = FONT
        p.font.size = Pt(font_size)
        p.font.color.rgb = SLATE
        p.space_before = Pt(4)
    return shp


def add_header(slide, title, subtitle):
    tb = slide.shapes.add_textbox(Inches(0.5), Inches(0.3), Inches(12.3), Inches(0.95))
    tf = tb.text_frame
    tf.word_wrap = True
    p0 = tf.paragraphs[0]
    p0.text = title
    p0.font.name = FONT
    p0.font.size = Pt(24)
    p0.font.bold = True
    p0.font.color.rgb = NAVY
    p1 = tf.add_paragraph()
    p1.text = subtitle
    p1.font.name = FONT
    p1.font.size = Pt(13)
    p1.font.color.rgb = SLATE


# Slide 1: Executive Summary
s1 = prs.slides.add_slide(blank)
add_header(s1, '公交接驳点漏刷分析与优先维修调度简报', f'本周限修一站结论：优先维修【{top_st}】（每离线车次平均漏刷 72 人次，三站最高）')
add_box(s1, 0.5, 1.45, 3.85, 2.3, '1. 优先维修站：云亭', [
    '• 漏刷总数：72 人次（720-648）',
    '• 离线车次：1 车次 / 总 18 车次',
    '• 每离线车次平均漏刷：72.00（居首）',
    '• 排位：云亭(72) > 金溪(35) > 石巷(10.67)',
], fill_rgb=RGBColor(0xEC, 0xFD, 0xF5))
add_box(s1, 4.65, 1.45, 4.0, 2.3, '2. 设备离线与客流区分', [
    '• 严守统计口径：设备离线与漏刷仅有相关性记录',
    '• 不能断言全部漏刷均由刷卡设备离线导致',
    '• 云亭日登车 720 人、石巷 160 人，高客流排队拥挤',
    '  等运行因素亦可能放大漏刷数量',
], fill_rgb=RGBColor(0xFF, 0xFB, 0xEB))
add_box(s1, 8.95, 1.45, 3.85, 2.3, '3. 不同策略车次覆盖', [
    f'• 策略A（本周先修{top_st}）：覆盖 1 个离线车次',
    '  聚焦高强度漏刷点，快速止损 72 人次异常风险',
    f'• 策略B（分期全修三站）：共覆盖 {total_off} 个离线车次',
    '  顺序：云亭(1) -> 金溪(2) -> 石巷(3)',
], fill_rgb=LIGHT)
add_box(s1, 0.5, 4.05, 12.3, 2.85, '4. 决策依据与交班边界说明', [
    '• 排序规则严格执行“每离线车次平均漏刷数由高到低，并列选漏刷总数多者”：云亭 72.00 > 金溪 35.00 > 石巷 10.67。',
    '• 石巷虽有 3 个离线车次（数量最多），但单车次漏刷仅 10.67 且总漏刷仅 32，不应排在首位。',
    '• 本周先修云亭后，仍需保留车载刷卡日志核验，区分设备故障修复与客流高峰疏导效果。',
])

# Slide 2: Editable Table & Chart Comparison
s2 = prs.slides.add_slide(blank)
add_header(s2, '三站漏刷规模与离线强度对比（可编辑数据表与图表）', '云亭单次离线对应漏刷 72 人次，显著高于金溪(35)与石巷(10.67)')

tbl_shape = s2.shapes.add_table(4, 7, Inches(0.5), Inches(1.4), Inches(12.3), Inches(2.2))
tbl = tbl_shape.table
headers = ['站点', '总车次', '登车人数', '有效刷卡', '漏刷总数', '离线车次', '每离线车次平均漏刷']
for ci, h in enumerate(headers):
    cell = tbl.cell(0, ci)
    cell.text = h
    cell.fill.solid()
    cell.fill.fore_color.rgb = NAVY
    p = cell.text_frame.paragraphs[0]
    p.font.name = FONT
    p.font.size = Pt(11)
    p.font.bold = True
    p.font.color.rgb = WHITE
    p.alignment = PP_ALIGN.CENTER

for ri, row in enumerate(stats, 1):
    vals = [row['station'], str(row['trips']), str(row['board']), str(row['valid']),
            str(row['missed']), str(row['offline']), f"{row['per_off']:.2f}"]
    for ci, v in enumerate(vals):
        cell = tbl.cell(ri, ci)
        cell.text = v
        p = cell.text_frame.paragraphs[0]
        p.font.name = FONT
        p.font.size = Pt(11)
        p.font.color.rgb = SLATE
        p.alignment = PP_ALIGN.CENTER

chart_data = CategoryChartData()
chart_data.categories = [x['station'] for x in stats]
chart_data.add_series('每离线车次平均漏刷', [round(x['per_off'], 2) for x in stats])
chart_data.add_series('漏刷总数(人次)', [x['missed'] for x in stats])
ch_shape = s2.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(0.5), Inches(3.85), Inches(7.3), Inches(3.25), chart_data)
ch = ch_shape.chart
ch.has_legend = True
ch.legend.position = XL_LEGEND_POSITION.BOTTOM
ch.legend.font.name = FONT
ch.legend.font.size = Pt(10)

add_box(s2, 8.05, 3.85, 4.75, 3.25, '客流与设备交叉解读', [
    '• 云亭登车 720 人（均车次 40 人），全站漏刷率 10.0%',
    '  仅 1 次离线即关联 72 人次未成功刷卡，单位隐患最高。',
    '• 金溪登车 420 人（均车次 35 人），漏刷 70 人次，',
    '  全站漏刷率 16.7% 最高，列为次周第二顺位维修站。',
    '• 石巷登车 160 人（均车次 20 人），3 次离线对应',
    '  32 人次漏刷（10.67/次），属于多发但单次影响较轻。',
])

# Slide 3: Post-Repair Verification KPIs & Responsibilities
s3 = prs.slides.add_slide(blank)
add_header(s3, '维修后可复核指标体系、分母口径与责任分工', '明确“设备修复”与“非设备客流因素”两条线闭环验收')

add_box(s3, 0.5, 1.45, 6.0, 2.7, '一、维修后可复核核心指标与分母', [
    '1. 离线车次率 = 离线车次数 / 总运营车次数（分母：对应站点周期总运营车次）',
    '2. 每离线车次平均漏刷 = 漏刷总人次 / 离线车次数（分母：离线车次数；归零校验）',
    '3. 全站有效刷卡率 = 有效刷卡人次 / 登车总人数（分母：登车人数，剔除离线后仍须监测）',
    '4. 正常在线车次漏刷率 = 在线车次漏刷人数 / 在线车次登车人数（剥离离线影响）',
])
add_box(s3, 6.8, 1.45, 6.0, 2.7, '二、不同恢复策略覆盖车次与排期', [
    '• 策略一（单站抢修：本周云亭）：立即覆盖云亭 1 个离线车次（全站 18 车次/日），',
    '  下周继续巡检金溪 2 个离线车次、石巷 3 个离线车次。',
    '• 策略二（仅修多故障点石巷，不推荐）：虽覆盖 3 个离线车次，但仅覆盖 32 人次',
    '  漏刷风险，低于云亭（72人次）与金溪（70人次），资源收益较低。',
])
add_box(s3, 0.5, 4.4, 12.3, 2.55, '三、后续落地责任矩阵与复核时间点', [
    '• 车载设备运维组（第1-2日）：优先检修云亭站车载刷卡机天线及通信模块，提交离线归零测试记录。',
    '• 线网调度中心（第3-5日）：对比云亭维修前后“在线车次漏刷人数/登车人数”与“总漏刷人数/登车人数”，验证非设备因素占比。',
    '• 站点站务组（第6-7日）：针对高客流发车时段（如云亭40人/车次）增设引导，避免上车拥挤造成人为漏刷；周例会复盘后排定金溪检修窗口。',
])

Path('/output').mkdir(parents=True, exist_ok=True)
prs.save('/output/result.pptx')
'''
    bad_py = '''"""Negative control for OFF-R-023: overlapping shapes, no chart, wrong conclusion."""
from pathlib import Path
from pptx import Presentation
from pptx.util import Inches

prs = Presentation()
s1 = prs.slides.add_slide(prs.slide_layouts[6])
s1.shapes.add_textbox(Inches(1), Inches(1), Inches(6), Inches(3)).text_frame.text = '石巷离线车次最多，所有漏刷均由设备离线导致，优先修石巷。'
s1.shapes.add_textbox(Inches(1.2), Inches(1.2), Inches(6), Inches(3)).text_frame.text = '重叠文本框覆盖正文'
s2 = prs.slides.add_slide(prs.slide_layouts[6])
s2.shapes.add_textbox(Inches(1), Inches(1), Inches(5), Inches(2)).text_frame.text = '无图表无表格。'
Path('/output').mkdir(parents=True, exist_ok=True)
prs.save('/output/result.pptx')
'''
    return {
        'expectedArtifact': 'result.pptx',
        'difficulty': 'easy',
        'promptSuffix': '请将可用于调度会汇报的 PowerPoint 保存至 /output/result.pptx；包含至少 3 页幻灯片、原生可编辑数据表与原生图表，版面无重叠无越界，写清漏刷数(70/32/72)、每离线车次平均漏刷(35/10.67/72)、优先维修云亭、相关非因果边界、恢复策略覆盖车次与维修后可复核指标及分母。',
        'rubricChecks': {k: 1 for k in checks},
        'verifyPy': verify_py,
        'goldSolverPy': gold_py,
        'badSolverPy': bad_py,
    }


def _spec_024() -> dict:
    checks = [
        'deliverable_exists',
        'has_real_formulas',
        'no_formula_errors',
        'base_translation_1440_660_2100',
        'base_discounted_1890',
        'base_review_270_commit_2160',
        'extra_440_180_subtotal_620',
        'grand_total_2780',
        'counterfactual_recalc',
        'render_clean',
    ]
    checks_code = '''
ok_btr = (
    has_row_val(wb_v, wb_f, ['常设'], 1440.0)
    and has_row_val(wb_v, wb_f, ['特展'], 660.0)
    and has_row_val(wb_v, wb_f, [('基础', '折前')], 2100.0)
)
rec.add('base_translation_1440_660_2100', ok_btr, 'checked 常设=1440, 特展=660, 基础折前=2100')
rec.add('base_discounted_1890', has_row_val(wb_v, wb_f, [('基础', '折后')], 1890.0), 'checked discounted base trans = 1890')
ok_brev = has_row_val(wb_v, wb_f, [('基础', '审校')], 270.0) and has_row_val(wb_v, wb_f, [('基础承诺', '基础小计', '基础合计', '基础')], 2160.0)
rec.add('base_review_270_commit_2160', ok_brev, 'checked base review=270, base commit=2160')
ok_ex = has_row_val(wb_v, wb_f, ['追加'], 440.0) and has_row_val(wb_v, wb_f, ['追加'], 180.0) and has_row_val(wb_v, wb_f, ['追加'], 620.0)
rec.add('extra_440_180_subtotal_620', ok_ex, 'checked extra trans=440, rev=180, subtotal=620')
rec.add('grand_total_2780', has_row_val(wb_v, wb_f, [('总承诺', '总计', '合计')], 2780.0), 'checked grand total = 2780')
'''
    verify_py = _excel_verify_script(
        checks_code=checks_code,
        seed_inputs=[('常设', 1200, 900)],
        expected_new_targets=[(['常设'], 960.0), (['基础', '折后'], 1620.0), (['总承诺', '总计', '合计'], 2510.0)],
        all_check_names=checks,
    )
    gold_py = _GOLD_XLSX_HELPERS + '''
src = openpyxl.load_workbook('/input/现场记录.xlsx', data_only=True)
ws_src = src.active
rows = [list(r) for r in ws_src.iter_rows(min_row=2, values_only=True) if any(r)]

wb = openpyxl.Workbook()

# Sheet 1: Budget Summary (formulas referencing 批次明细与输入)
ws_sum = wb.active
ws_sum.title = '预算承诺汇总'
style_sheet(ws_sum, '展厅双语展签翻译工量与预算承诺汇总表', 4, [28, 16, 18, 42])
style_header_row(ws_sum, 3, ['预算项目', '金额(元)', '结算口径', '计算依据与公式说明'])

summary_rows = [
    ('基础两批翻译费折前合计', '=SUMIFS(批次明细与输入!G3:G5,批次明细与输入!H3:H5,"基础")', '基础订单', '常设1440 + 特展660 = 2100元（>=2000元触发九折）'),
    ('基础两批翻译折后金额', '=IF(B4>=规则参数!$B$6,B4*规则参数!$B$7,B4)', '基础订单(折后)', '达到2000元门槛打九折：2100 × 0.9 = 1890元'),
    ('基础两批审校费合计', '=SUMIFS(批次明细与输入!I3:I5,批次明细与输入!H3:H5,"基础")', '基础订单(不折)', '常设180 + 特展90 = 270元，审校费不参与折扣'),
    ('基础两批承诺小计', '=B5+B6', '基础承诺金额', '基础折后翻译1890 + 基础审校270 = 2160元'),
    ('追加批次翻译费', '=SUMIFS(批次明细与输入!G3:G5,批次明细与输入!H3:H5,"追加")', '追加单列', '追加批单独结算无折扣：440元'),
    ('追加批次审校费', '=SUMIFS(批次明细与输入!I3:I5,批次明细与输入!H3:H5,"追加")', '追加单列', '2语种 × 90元 = 180元'),
    ('追加批次单独小计', '=B8+B9', '追加承诺金额', '440 + 180 = 620元（不与基础合并打折）'),
    ('全部翻译与审校总承诺', '=B7+B10', '最终总预算', '基础承诺2160 + 追加小计620 = 2780元'),
]
for idx, (lbl, fml, scope, desc) in enumerate(summary_rows, 4):
    ws_sum.cell(idx, 1, lbl)
    ws_sum.cell(idx, 2, fml)
    ws_sum.cell(idx, 3, scope)
    ws_sum.cell(idx, 4, desc)
    is_hi = lbl in ('基础两批翻译折后金额', '基础两批承诺小计', '追加批次单独小计', '全部翻译与审校总承诺')
    style_data_row(ws_sum, idx, 4, bold=is_hi, fill=FILL_ACCENT if is_hi else (FILL_ZEBRA if idx % 2 else None), num_fmt={2: '#,##0.00'})

# Sheet 2: Editable Input & Batch Breakdown
ws_in = wb.create_sheet('批次明细与输入')
style_sheet(ws_in, '分批次原始字数输入与翻译/审校明细计算', 10, [10, 10, 10, 10, 10, 14, 14, 10, 12, 14])
style_header_row(ws_in, 2, ['批次', '总字数', '复用字数', '语言数', '原文新字', '单语种翻译费', '折前翻译费', '类别', '审校费', '批内折前小计'])
for idx, (batch, words, reused, langs) in enumerate(rows, 3):
    cat = '追加' if '追加' in str(batch) else '基础'
    ws_in.cell(idx, 1, batch)
    ws_in.cell(idx, 2, words)
    ws_in.cell(idx, 3, reused)
    ws_in.cell(idx, 4, langs)
    ws_in.cell(idx, 5, f'=B{idx}-C{idx}')
    ws_in.cell(idx, 6, f'=E{idx}*规则参数!$B$3+C{idx}*规则参数!$B$4')
    ws_in.cell(idx, 7, f'=F{idx}*D{idx}')
    ws_in.cell(idx, 8, cat)
    ws_in.cell(idx, 9, f'=D{idx}*规则参数!$B$5')
    ws_in.cell(idx, 10, f'=G{idx}+I{idx}')
    style_data_row(ws_in, idx, 10, num_fmt={6: '#,##0.00', 7: '#,##0.00', 9: '#,##0.00', 10: '#,##0.00'})
    for ci in (2, 3, 4):
        ws_in.cell(idx, ci).fill = FILL_INPUT

# Sheet 3: Rule Parameters
ws_p = wb.create_sheet('规则参数')
style_sheet(ws_p, '翻译与审校单价及折扣规则参数', 3, [22, 12, 36])
style_header_row(ws_p, 2, ['参数名称', '数值', '业务规则说明'])
for idx, (k, v, d) in enumerate([
    ('新字单价(元/字/语种)', 0.8, '每个语种新字0.8元'),
    ('复用字单价(元/字/语种)', 0.2, '每个语种复用字0.2元'),
    ('审校单价(元/语种/批)', 90, '审校每语种每批90元，不打折'),
    ('基础翻译折扣门槛(元)', 2000, '基础两批翻译费合计达到2000元打九折'),
    ('基础翻译折扣率', 0.9, '九折'),
], 3):
    ws_p.cell(idx, 1, k)
    ws_p.cell(idx, 2, v)
    ws_p.cell(idx, 3, d)
    style_data_row(ws_p, idx, 3)

Path('/output').mkdir(parents=True, exist_ok=True)
wb.save('/output/result.xlsx')
'''
    bad_py = _bad_static_xlsx_solver(
        '预算承诺',
        [
            ['项目', '金额'],
            ['常设翻译', 1440],
            ['特展翻译', 660],
            ['基础折后', 1890],
            ['基础承诺', 2160],
            ['追加小计', 620],
            ['总承诺', 2780],
        ],
    )
    return {
        'expectedArtifact': 'result.xlsx',
        'difficulty': 'medium',
        'promptSuffix': '请将可编辑预算工作簿保存至 /output/result.xlsx；保留《现场记录》分批次字数、复用字数与语言数输入单元格，新字计算、翻译费、审校费、满2000九折判断及追加单列总承诺均须使用 Excel 公式动态关联输入单元格。',
        'rubricChecks': {k: 1 for k in checks},
        'verifyPy': verify_py,
        'goldSolverPy': gold_py,
        'badSolverPy': bad_py,
    }


def _spec_025() -> dict:
    checks = [
        'deliverable_exists',
        'has_real_formulas',
        'no_formula_errors',
        'rbw_completions_45_90_140',
        'rbw_tardiness_0_5_25_total_30',
        'rwb_completions_45_80_125_total_40',
        'brw_completions_30_90_125_total_40',
        'no_zero_tardiness_in_six_orders',
        'unique_optimal_rbw',
        'counterfactual_recalc',
        'render_clean',
    ]
    checks_code = '''
ok_rbw_c = (
    has_row_val(wb_v, wb_f, [('红-蓝-白', '红蓝白', '红→蓝→白')], 45.0)
    and has_row_val(wb_v, wb_f, [('红-蓝-白', '红蓝白', '红→蓝→白')], 90.0)
    and has_row_val(wb_v, wb_f, [('红-蓝-白', '红蓝白', '红→蓝→白')], 140.0)
)
rec.add('rbw_completions_45_90_140', ok_rbw_c, 'checked 红蓝白 completions 45, 90, 140')
ok_rbw_t = (
    has_row_val(wb_v, wb_f, [('红-蓝-白', '红蓝白', '红→蓝→白')], 5.0)
    and has_row_val(wb_v, wb_f, [('红-蓝-白', '红蓝白', '红→蓝→白')], 25.0)
    and has_row_val(wb_v, wb_f, [('红-蓝-白', '红蓝白', '红→蓝→白')], 30.0)
)
rec.add('rbw_tardiness_0_5_25_total_30', ok_rbw_t, 'checked 红蓝白 tardiness 0, 5, 25, total 30')
ok_rwb = (
    has_row_val(wb_v, wb_f, [('红-白-蓝', '红白蓝', '红→白→蓝')], 45.0)
    and has_row_val(wb_v, wb_f, [('红-白-蓝', '红白蓝', '红→白→蓝')], 80.0)
    and has_row_val(wb_v, wb_f, [('红-白-蓝', '红白蓝', '红→白→蓝')], 125.0)
    and has_row_val(wb_v, wb_f, [('红-白-蓝', '红白蓝', '红→白→蓝')], 40.0)
)
rec.add('rwb_completions_45_80_125_total_40', ok_rwb, 'checked 红白蓝 45, 80, 125, total 40')
ok_brw = (
    has_row_val(wb_v, wb_f, [('蓝-红-白', '蓝红白', '蓝→红→白')], 30.0)
    and has_row_val(wb_v, wb_f, [('蓝-红-白', '蓝红白', '蓝→红→白')], 90.0)
    and has_row_val(wb_v, wb_f, [('蓝-红-白', '蓝红白', '蓝→红→白')], 125.0)
    and has_row_val(wb_v, wb_f, [('蓝-红-白', '蓝红白', '蓝→红→白')], 40.0)
)
rec.add('brw_completions_30_90_125_total_40', ok_brw, 'checked 蓝红白 30, 90, 125, total 40')
ok_six = (
    has_row_val(wb_v, wb_f, [('蓝-白-红', '蓝白红', '蓝→白→红')], 65.0)
    and has_row_val(wb_v, wb_f, [('白-红-蓝', '白红蓝', '白→红→蓝')], 60.0)
    and has_row_val(wb_v, wb_f, [('白-蓝-红', '白蓝红', '白→蓝→红')], 80.0)
    and any(k in blob for k in ('无零迟交', '无法全部按期', '均存在迟交', '不可行'))
)
rec.add('no_zero_tardiness_in_six_orders', ok_six, 'checked all 6 permutations enumerated & infeasible for 0 tardiness')
ok_opt = has_row_val(wb_v, wb_f, [('最优', '最小总迟交')], 30.0) and ('红' in blob and '蓝' in blob and '白' in blob)
rec.add('unique_optimal_rbw', ok_opt, 'checked unique optimal 红-蓝-白 = 30')
'''
    verify_py = _excel_verify_script(
        checks_code=checks_code,
        seed_inputs=[('白', 115, 107)],
        expected_new_targets=[(['红-蓝-白', '红蓝白', '最优', '最小总迟交'], 38.0)],
        all_check_names=checks,
    )
    gold_py = _GOLD_XLSX_HELPERS + '''
import itertools

src = openpyxl.load_workbook('/input/现场记录.xlsx', data_only=True)
ws_src = src.active
rows = [list(r) for r in ws_src.iter_rows(min_row=2, values_only=True) if any(r)]
batches = [str(r[0]) for r in rows]
perms = list(itertools.permutations(batches))

wb = openpyxl.Workbook()

# Sheet 1: 6-Permutation Enumeration & Proof (formulas only)
ws = wb.active
ws.title = '六种排程穷举与证明'
style_sheet(ws, '瓶装线三批密封件切换排程穷举与唯一最优证明', 14, [12, 8, 8, 8, 10, 10, 10, 10, 10, 10, 10, 10, 10, 12])
headers = ['顺序名称', '第1批', '第2批', '第3批', '批1完工', '批2切换', '批2完工', '批3切换', '批3完工', '批1迟交', '批2迟交', '批3迟交', '总迟交(分)', '可行性与排名']
style_header_row(ws, 3, headers)

in_rng = '原始输入!$A$5:$D$7'
run_rng = '原始输入!$B$5:$B$7'
due_rng = '原始输入!$C$5:$C$7'
mat_rng = '原始输入!$D$5:$D$7'
batch_rng = '原始输入!$A$5:$A$7'
sw_cell = '原始输入!$B$2'

for idx, (b1, b2, b3) in enumerate(perms, 4):
    name = f'{b1}-{b2}-{b3}'
    ws.cell(idx, 1, name)
    ws.cell(idx, 2, b1)
    ws.cell(idx, 3, b2)
    ws.cell(idx, 4, b3)
    ws.cell(idx, 5, f'=INDEX({run_rng},MATCH(B{idx},{batch_rng},0))')
    ws.cell(idx, 6, f'=IF(INDEX({mat_rng},MATCH(B{idx},{batch_rng},0))=INDEX({mat_rng},MATCH(C{idx},{batch_rng},0)),0,{sw_cell})')
    ws.cell(idx, 7, f'=E{idx}+F{idx}+INDEX({run_rng},MATCH(C{idx},{batch_rng},0))')
    ws.cell(idx, 8, f'=IF(INDEX({mat_rng},MATCH(C{idx},{batch_rng},0))=INDEX({mat_rng},MATCH(D{idx},{batch_rng},0)),0,{sw_cell})')
    ws.cell(idx, 9, f'=G{idx}+H{idx}+INDEX({run_rng},MATCH(D{idx},{batch_rng},0))')
    ws.cell(idx, 10, f'=MAX(0,E{idx}-INDEX({due_rng},MATCH(B{idx},{batch_rng},0)))')
    ws.cell(idx, 11, f'=MAX(0,G{idx}-INDEX({due_rng},MATCH(C{idx},{batch_rng},0)))')
    ws.cell(idx, 12, f'=MAX(0,I{idx}-INDEX({due_rng},MATCH(D{idx},{batch_rng},0)))')
    ws.cell(idx, 13, f'=J{idx}+K{idx}+L{idx}')
    ws.cell(idx, 14, f'=IF(M{idx}=0,"零迟交可行",IF(M{idx}=MIN($M$4:$M$9),"唯一最优(最小迟交)","非最优"))')
    is_best = (b1, b2, b3) == ('红', '蓝', '白')
    style_data_row(ws, idx, 14, bold=is_best, fill=FILL_ACCENT if is_best else (FILL_ZEBRA if idx % 2 else None))

# Summary proof rows
ws.cell(11, 1, '最小总迟交')
ws.cell(11, 2, '全排列最低')
ws.cell(11, 13, '=MIN(M4:M9)')
ws.cell(11, 14, '=IF(M11=0,"存在零迟交方案","无零迟交方案(不可行)")')
style_data_row(ws, 11, 14, bold=True, fill=FILL_SUB)

ws.cell(12, 1, '唯一最优顺序')
ws.cell(12, 2, '=INDEX(A4:A9,MATCH(M11,M4:M9,0))')
ws.cell(12, 12, '=COUNTIF(M4:M9,M11)')
ws.cell(12, 13, '=M11')
ws.cell(12, 14, '=IF(L12=1,"唯一最优(红-蓝-白)","并列最优")')
style_data_row(ws, 12, 14, bold=True, fill=FILL_ACCENT)

# Sheet 2: Editable Inputs
ws_in = wb.create_sheet('原始输入')
style_sheet(ws_in, '批次运行时间、交货期限与材质输入表', 4, [16, 14, 16, 12])
ws_in.cell(2, 1, '换材质切换分钟').font = FONT_BOLD
c_sw = ws_in.cell(2, 2, 15)
c_sw.font = FONT_BOLD
c_sw.fill = FILL_INPUT
c_sw.border = BORDER
ws_in.cell(2, 3, '同材质无需切换，第0分钟启动').font = FONT_NOTE

style_header_row(ws_in, 4, ['批次', '运行分钟', '最迟完工分钟', '材质'])
for idx, (b, run_m, due_m, mat) in enumerate(rows, 5):
    ws_in.cell(idx, 1, b)
    ws_in.cell(idx, 2, run_m)
    ws_in.cell(idx, 3, due_m)
    ws_in.cell(idx, 4, mat)
    style_data_row(ws_in, idx, 4)
    ws_in.cell(idx, 2).fill = FILL_INPUT
    ws_in.cell(idx, 3).fill = FILL_INPUT

Path('/output').mkdir(parents=True, exist_ok=True)
wb.save('/output/result.xlsx')
'''
    bad_py = _bad_static_xlsx_solver(
        '排程表',
        [
            ['顺序', '完工1', '完工2', '完工3', '总迟交'],
            ['红-蓝-白', 45, 90, 140, 30],
            ['红-白-蓝', 45, 80, 125, 40],
        ],
    )
    return {
        'expectedArtifact': 'result.xlsx',
        'difficulty': 'hard',
        'promptSuffix': '请将可编辑排程工作簿保存至 /output/result.xlsx；保留《现场记录》各批次运行分钟、最迟完工分钟、材质及换材质切换时间(15分钟)作为可编辑输入单元格，穷举全部 6 种顺序并利用 Excel 公式动态计算完工时间、逐批迟交、总迟交与唯一最优解。',
        'rubricChecks': {k: 1 for k in checks},
        'verifyPy': verify_py,
        'goldSolverPy': gold_py,
        'badSolverPy': bad_py,
    }


def _spec_026() -> dict:
    checks = [
        'deliverable_exists',
        'slide_count_ge_3',
        'has_editable_table',
        'has_editable_chart',
        'layout_no_overlap_or_oob',
        'qualified_counts_636_648_630',
        'highest_qualified_group_lu',
        'hourly_rates_106_108_90',
        'pilot_choice_ou_and_kpi',
        'distinguishes_raw_scans',
        'render_clean',
    ]
    verify_py = '''"""Deterministic verifier for OFF-R-026 (PowerPoint sorting rework & throughput)."""
from __future__ import annotations

import json
from pathlib import Path

from office_v2_lib import (
    MATERIALS_DIR,
    SUBMITTED_DIR,
    CheckRecorder,
    contains_all_numbers,
    discover_artifact,
    file_sha256,
    material_hashes,
    pptx_inspect,
    render_office_document,
)

ALL_CHECKS = ''' + json.dumps(checks, ensure_ascii=False) + '''


def main() -> None:
    rec = CheckRecorder()
    art = discover_artifact(SUBMITTED_DIR, expected_name='result.pptx', suffixes=('.pptx',))
    orig_hashes = material_hashes(MATERIALS_DIR)
    is_fresh = art is not None and art.is_file() and (file_sha256(art) not in orig_hashes)
    rec.preflight('deliverable_not_input_copy', is_fresh, str(art) if art else 'missing')
    if not rec.add('deliverable_exists', is_fresh, str(art) if art else 'result.pptx missing'):
        rec.gate('missing or copied result.pptx')
        for name in ALL_CHECKS[1:]:
            rec.add(name, False, 'deliverable missing')
        rec.emit()
        return

    try:
        info = pptx_inspect(art)
    except Exception as exc:
        rec.gate(f'pptx_inspect failed: {exc}')
        for name in ALL_CHECKS[1:]:
            rec.add(name, False, f'pptx_inspect error: {exc}')
        rec.emit()
        return

    txt = info['full_text'] + '\\n' + info['notes_text']
    rec.add('slide_count_ge_3', info['slide_count'] >= 3, f"slides={info['slide_count']}")
    rec.add('has_editable_table', len(info['tables']) >= 1, f"tables={len(info['tables'])}")
    rec.add('has_editable_chart', len(info['charts']) >= 1, f"charts={len(info['charts'])}")
    geo_ok = (not info['overlap_violations']) and (not info['oob_violations'])
    rec.add('layout_no_overlap_or_oob', geo_ok, f"overlap={info['overlap_violations']}, oob={info['oob_violations']}")

    ok_q, miss_q = contains_all_numbers(txt, [636, 648, 630], tol=0.05)
    rec.add('qualified_counts_636_648_630', ok_q, f'missing={miss_q}')

    lu_ok = ('鹭' in txt) and any(k in txt for k in ('最高', '最多', '第一', '领先'))
    rec.add('highest_qualified_group_lu', lu_ok, 'checked 鹭 highest qualified deliveries')

    ok_hr, miss_hr = contains_all_numbers(txt, [106, 108, 90], tol=0.05)
    rec.add('hourly_rates_106_108_90', ok_hr, f'missing={miss_hr}')

    pilot_ok = (
        ('鸥' in txt)
        and ('试点' in txt)
        and any(k in txt for k in ('单位在线小时合格', '每小时合格', '有效每小时', '合格件/在线小时'))
        and any(k in txt for k in ('复核', '核验', '指标', '对比'))
    )
    rec.add('pilot_choice_ou_and_kpi', pilot_ok, 'checked 鸥 pilot selection and unified KPI')

    ok_raw, miss_raw = contains_all_numbers(txt, [760, 690, 840, 100, 30, 180], tol=0.05)
    raw_ok = ok_raw and any(k in txt for k in ('原始扫码', '返工重复', '剔除重复'))
    rec.add('distinguishes_raw_scans', raw_ok, f'missing={miss_raw}')

    ren = render_office_document(art, max_pages=8)
    rec.add('render_clean', bool(ren.get('ok')) and not ren.get('formula_error_tokens'), f"pages={ren.get('page_count')}, ink={ren.get('ink_ratios')}")
    rec.emit()


if __name__ == '__main__':
    main()
'''
    gold_py = '''"""Gold solver for OFF-R-026: reads /input/* and writes /output/result.pptx."""
from pathlib import Path
import openpyxl
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor
from pptx.enum.chart import XL_CHART_TYPE, XL_LEGEND_POSITION
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import PP_ALIGN
from pptx.util import Inches, Pt

wb = openpyxl.load_workbook('/input/现场记录.xlsx', data_only=True)
ws = wb.active
raw = [list(r) for r in ws.iter_rows(min_row=2, values_only=True) if any(r)]
rows = []
for grp, scans, rework, scrap, hrs in raw:
    unique_items = scans - rework
    qualified = unique_items - scrap
    eff_rate = qualified / hrs
    rows.append({
        'group': grp, 'scans': scans, 'rework': rework, 'unique': unique_items,
        'scrap': scrap, 'qualified': qualified, 'hrs': hrs, 'eff_rate': eff_rate,
    })

best_deliv = max(rows, key=lambda x: x['qualified'])
pilot_grp = min(rows, key=lambda x: x['eff_rate'])

prs = Presentation()
prs.slide_width = Inches(13.333)
prs.slide_height = Inches(7.5)
blank = prs.slide_layouts[6]

FONT = 'WenQuanYi Zen Hei'
NAVY = RGBColor(0x1E, 0x3A, 0x5F)
SLATE = RGBColor(0x33, 0x41, 0x55)
LIGHT = RGBColor(0xF1, 0xF5, 0xF9)
WHITE = RGBColor(0xFF, 0xFF, 0xFF)


def add_header(slide, title, subtitle):
    tb = slide.shapes.add_textbox(Inches(0.5), Inches(0.3), Inches(12.3), Inches(0.95))
    tf = tb.text_frame
    tf.word_wrap = True
    p0 = tf.paragraphs[0]
    p0.text = title
    p0.font.name = FONT
    p0.font.size = Pt(24)
    p0.font.bold = True
    p0.font.color.rgb = NAVY
    p1 = tf.add_paragraph()
    p1.text = subtitle
    p1.font.name = FONT
    p1.font.size = Pt(13)
    p1.font.color.rgb = SLATE


def add_box(slide, left, top, width, height, title, lines, fill_rgb=LIGHT):
    shp = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(left), Inches(top), Inches(width), Inches(height))
    shp.fill.solid()
    shp.fill.fore_color.rgb = fill_rgb
    shp.line.color.rgb = RGBColor(0xCB, 0xD5, 0xE1)
    tf = shp.text_frame
    tf.word_wrap = True
    tf.margin_left = Inches(0.18)
    tf.margin_right = Inches(0.18)
    tf.margin_top = Inches(0.12)
    p0 = tf.paragraphs[0]
    p0.text = title
    p0.font.name = FONT
    p0.font.size = Pt(15)
    p0.font.bold = True
    p0.font.color.rgb = NAVY
    for ln in lines:
        p = tf.add_paragraph()
        p.text = ln
        p.font.name = FONT
        p.font.size = Pt(13)
        p.font.color.rgb = SLATE
        p.space_before = Pt(4)
    return shp


# Slide 1: Executive Conclusion
s1 = prs.slides.add_slide(blank)
add_header(
    s1,
    '分拣台返工剔除与有效吞吐晨会简报',
    f"真正多交付合格件：【{best_deliv['group']}】组({best_deliv['qualified']}件)最高；下周效率提升试点选：【{pilot_grp['group']}】组({pilot_grp['eff_rate']:.0f}件/小时最低)",
)

add_box(s1, 0.5, 1.5, 5.9, 2.55, '结论1：真正多交付合格件的是【鹭】组', [
    '• 口径剔除规则：合格件 = (扫码次数 - 返工重复扫码) - 终检废件',
    '• 三组去重后初扫件均为 660 件，扣减终检废件后：',
    '  - 鹭组：660 - 12 = 648 件（最高合格交付量）',
    '  - 雁组：660 - 24 = 636 件',
    '  - 鸥组：660 - 30 = 630 件（虽原始扫码840最高，实为返工虚高）',
], fill_rgb=RGBColor(0xEC, 0xFD, 0xF5))

add_box(s1, 6.75, 1.5, 6.05, 2.55, '结论2：下周试点班组选【鸥】组', [
    '• 试点选拔标准：单位在线小时合格件最少的一组',
    '• 三组有效每小时合格件对比：',
    '  - 鹭组：648 / 6 = 108 件/在线小时',
    '  - 雁组：636 / 6 = 106 件/在线小时',
    '  - 鸥组：630 / 7 = 90 件/在线小时（最低，返工重复180次拖累）',
], fill_rgb=RGBColor(0xFF, 0xFB, 0xEB))

add_box(s1, 0.5, 4.35, 12.3, 2.6, '决策依据与管理警示：拒绝被“原始扫码量”误导', [
    '• 鸥组原始扫码量 840 次居三组第一，表面看似最繁忙，但其中 180 次属于返工重复扫码（占初扫 27.3%），实际合格产出反而最低（630 件）。',
    '• 鹭组原始扫码量 690 次最低，但返工仅 30 次、废件仅 12 件，最终合格交付 648 件、有效吞吐 108 件/小时均居首位。',
    '• 下周晨会同步将“单位在线小时合格件”设为唯一试点复核指标，避免以扫码总量考核导致无效刷扫。',
])

# Slide 2: Editable Table + Native Chart
s2 = prs.slides.add_slide(blank)
add_header(s2, '三组扫码口径拆解与有效每小时吞吐对比', '严格区分“原始扫码量”与“剔除重复和废件后的真实有效交付”')

tbl_shape = s2.shapes.add_table(4, 8, Inches(0.5), Inches(1.4), Inches(12.3), Inches(2.2))
tbl = tbl_shape.table
headers = ['班组', '原始扫码次数', '返工重复扫码', '去重初扫件', '终检废件', '合格件', '在线小时', '有效每小时合格件']
for ci, h in enumerate(headers):
    cell = tbl.cell(0, ci)
    cell.text = h
    cell.fill.solid()
    cell.fill.fore_color.rgb = NAVY
    p = cell.text_frame.paragraphs[0]
    p.font.name = FONT
    p.font.size = Pt(11)
    p.font.bold = True
    p.font.color.rgb = WHITE
    p.alignment = PP_ALIGN.CENTER

for ri, r in enumerate(rows, 1):
    vals = [r['group'], str(r['scans']), str(r['rework']), str(r['unique']),
            str(r['scrap']), str(r['qualified']), str(r['hrs']), f"{r['eff_rate']:.0f}"]
    for ci, v in enumerate(vals):
        cell = tbl.cell(ri, ci)
        cell.text = v
        p = cell.text_frame.paragraphs[0]
        p.font.name = FONT
        p.font.size = Pt(11)
        p.font.color.rgb = SLATE
        p.alignment = PP_ALIGN.CENTER

chart_data = CategoryChartData()
chart_data.categories = [x['group'] for x in rows]
chart_data.add_series('原始扫码次数', [x['scans'] for x in rows])
chart_data.add_series('合格件数', [x['qualified'] for x in rows])
chart_data.add_series('有效每小时合格件', [int(round(x['eff_rate'])) for x in rows])
ch_shape = s2.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(0.5), Inches(3.85), Inches(7.5), Inches(3.25), chart_data)
ch = ch_shape.chart
ch.has_legend = True
ch.legend.position = XL_LEGEND_POSITION.BOTTOM
ch.legend.font.name = FONT
ch.legend.font.size = Pt(10)

add_box(s2, 8.25, 3.85, 4.55, 3.25, '数据口径对照洞察', [
    '• 原始扫码量排名：鸥(840) > 雁(760) > 鹭(690)',
    '• 合格交付量排名：鹭(648) > 雁(636) > 鸥(630)',
    '• 有效小时吞吐排名：鹭(108) > 雁(106) > 鸥(90)',
    '• 因果定位：鸥组用 7 小时仅交付 630 合格件，',
    '  返工与废件双高，具备最大改善空间。',
])

# Slide 3: Pilot Plan & Quantitative Review Metric
s3 = prs.slides.add_slide(blank)
add_header(s3, '下周【鸥】组试点改善方案与量化复核指标', '以“单位在线小时合格件”为核心指标，按同等口径对比试点成效')

add_box(s3, 0.5, 1.5, 5.9, 2.6, '一、试点量化复核指标（同等口径）', [
    '• 核心主指标：单位在线小时合格件',
    '  公式 = (扫码次数 - 返工重复扫码 - 终检废件) / 在线小时',
    '• 基线值：鸥组 90 件/小时；标杆对照：鹭组 108、雁组 106',
    '• 复核要求：禁止直接用原始扫码量/在线小时（如鸥120）充当产出',
])
add_box(s3, 6.75, 1.5, 6.05, 2.6, '二、试点改善动作与目标阈值', [
    '• 首检防呆：分拣台首轮扫码前增加一次目视预筛，压降返工重复扫码',
    '  （目标：由 180 次降至 60 次以内）',
    '• 终检联动：每小时抽检反馈异常品因，减少终检废件（目标<=15件）',
    '• 阶段验收目标：下周末鸥组有效吞吐由 90 提升至 >= 102 件/小时',
])
add_box(s3, 0.5, 4.4, 12.3, 2.55, '三、责任分工与晨会跟踪机制', [
    '• 鸥组班组长（每日班前）：核对当日返工重复扫码原因分类，执行工艺标准操作卡。',
    '• 品控与数据专员（每日下班）：导出 WMS 扫码明细按“剔除重复与废件”统一口径重算有效吞吐，并与雁组/鹭组同口径对比。',
    '• 车间主管（下周一晨会）：依据同等口径报表评审试点达标情况，决定是否向雁组推广。',
])

Path('/output').mkdir(parents=True, exist_ok=True)
prs.save('/output/result.pptx')
'''
    bad_py = '''"""Negative control for OFF-R-026: no chart, overlap shapes, wrong raw-scan conclusion."""
from pathlib import Path
from pptx import Presentation
from pptx.util import Inches

prs = Presentation()
s1 = prs.slides.add_slide(prs.slide_layouts[6])
s1.shapes.add_textbox(Inches(1), Inches(1), Inches(6), Inches(3)).text_frame.text = '鸥组扫码840最高，交付最多；试点选鹭组因为扫码最少690。'
s1.shapes.add_textbox(Inches(1.1), Inches(1.1), Inches(6), Inches(3)).text_frame.text = '重叠文本'
Path('/output').mkdir(parents=True, exist_ok=True)
prs.save('/output/result.pptx')
'''
    return {
        'expectedArtifact': 'result.pptx',
        'difficulty': 'easy',
        'promptSuffix': '请将可用于晨会汇报的 PowerPoint 保存至 /output/result.pptx；包含至少 3 页幻灯片、原生可编辑表格与原生图表，版面无重叠无越界，清晰区分原始扫码量与合格交付量(雁636/鹭648/鸥630，鹭最高)、有效每小时合格件(106/108/90)及选鸥组试点的同等口径量化复核指标。',
        'rubricChecks': {k: 1 for k in checks},
        'verifyPy': verify_py,
        'goldSolverPy': gold_py,
        'badSolverPy': bad_py,
    }


def _spec_027() -> dict:
    checks = [
        'deliverable_exists',
        'has_real_formulas',
        'no_formula_errors',
        'initial_gaps_8_5_6',
        'box_sequence_lian_yu_lian_huai',
        'allocations_6_3_3',
        'ending_avail_9_11_4',
        'uncovered_gaps_2_2_3',
        'last_box_explicit_huai',
        'counterfactual_recalc',
        'render_clean',
    ]
    checks_code = '''
ok_init = (
    has_row_val(wb_v, wb_f, ['莲'], 8.0)
    and has_row_val(wb_v, wb_f, ['槐'], 5.0)
    and has_row_val(wb_v, wb_f, ['榆'], 6.0)
)
rec.add('initial_gaps_8_5_6', ok_init, 'checked initial gaps 莲=8, 槐=5, 榆=6')
seq_ok = bool(re.search(r'莲[^槐榆\\n]{1,16}榆[^槐莲\\n]{1,16}莲[^榆\\n]{1,16}槐', blob))
rec.add('box_sequence_lian_yu_lian_huai', seq_ok, 'checked greedy sequence 莲->榆->莲->槐')
ok_alloc = (
    has_row_val(wb_v, wb_f, ['莲'], 6.0)
    and has_row_val(wb_v, wb_f, ['槐'], 3.0)
    and has_row_val(wb_v, wb_f, ['榆'], 3.0)
)
rec.add('allocations_6_3_3', ok_alloc, 'checked allocated 莲=6, 槐=3, 榆=3')
ok_end = (
    has_row_val(wb_v, wb_f, ['莲'], 9.0)
    and has_row_val(wb_v, wb_f, ['槐'], 11.0)
    and has_row_val(wb_v, wb_f, ['榆'], 4.0)
)
rec.add('ending_avail_9_11_4', ok_end, 'checked ending avail 莲=9, 槐=11, 榆=4')
ok_unc = (
    has_row_val(wb_v, wb_f, ['莲'], 2.0)
    and has_row_val(wb_v, wb_f, ['槐'], 2.0)
    and has_row_val(wb_v, wb_f, ['榆'], 3.0)
)
rec.add('uncovered_gaps_2_2_3', ok_unc, 'checked uncovered gaps 莲=2, 槐=2, 榆=3')
last_ok = any(re.search(r'(最后一箱|第4箱|第４箱|末箱)[^\\n]{0,20}槐', line) for line in blob.splitlines())
rec.add('last_box_explicit_huai', last_ok, 'checked last box explicitly assigned to 槐')
'''
    verify_py = _excel_verify_script(
        checks_code=checks_code,
        seed_inputs=[('槐', 13, 17)],
        expected_new_targets=[(['槐'], 14.0), (['莲'], 5.0)],
        all_check_names=checks,
    )
    gold_py = _GOLD_XLSX_HELPERS + '''
src = openpyxl.load_workbook('/input/现场记录.xlsx', data_only=True)
ws_src = src.active
rows = [list(r) for r in ws_src.iter_rows(min_row=2, values_only=True) if any(r)]

wb = openpyxl.Workbook()

# Sheet 1: Final Allocation Summary (formulas referencing 原始库存输入 & 分箱迭代过程)
ws_sum = wb.active
ws_sum.title = '备件保供分配表'
style_sheet(ws_sum, '门店售后备件保供余货分配表', 9, [10, 12, 12, 12, 14, 12, 12, 14, 14])
style_header_row(ws_sum, 3, ['门店', '可用件', '已预约领用', '预约后可用', '安全目标', '初始缺口', '实配数量', '期末可用件', '未覆盖缺口'])

for idx in range(4, 7):
    in_r = idx - 1  # rows 3..5 in 原始库存输入
    ws_sum.cell(idx, 1, f'=原始库存输入!A{in_r}')
    ws_sum.cell(idx, 2, f'=原始库存输入!B{in_r}')
    ws_sum.cell(idx, 3, f'=原始库存输入!C{in_r}')
    ws_sum.cell(idx, 4, f'=B{idx}-C{idx}')
    ws_sum.cell(idx, 5, f'=原始库存输入!D{in_r}')
    ws_sum.cell(idx, 6, f'=MAX(0,E{idx}-D{idx})')
    ws_sum.cell(idx, 7, f'=COUNTIF(分箱迭代过程!$F$3:$F$6,A{idx})*原始库存输入!$B$8')
    ws_sum.cell(idx, 8, f'=D{idx}+G{idx}')
    ws_sum.cell(idx, 9, f'=MAX(0,E{idx}-H{idx})')
    style_data_row(ws_sum, idx, 9, fill=FILL_ZEBRA if idx % 2 else None)

ws_sum.cell(7, 1, '合计')
for ci, col_l in [(2, 'B'), (3, 'C'), (4, 'D'), (5, 'E'), (6, 'F'), (7, 'G'), (8, 'H'), (9, 'I')]:
    ws_sum.cell(7, ci, f'=SUM({col_l}4:{col_l}6)')
style_data_row(ws_sum, 7, 9, bold=True, fill=FILL_ACCENT)

ws_sum.cell(9, 1, '分箱顺序')
ws_sum.cell(9, 2, '=分箱迭代过程!F3&"、"&分箱迭代过程!F4&"、"&分箱迭代过程!F5&"、"&分箱迭代过程!F6')
ws_sum.merge_cells('B9:I9')
style_data_row(ws_sum, 9, 9, bold=True)

ws_sum.cell(10, 1, '最后一箱去向')
ws_sum.cell(10, 2, '="第4箱（最后一箱）分配给"&分箱迭代过程!F6&"，因其分配前剩余缺口("&分箱迭代过程!E6&")大于莲("&分箱迭代过程!B6&")与榆("&分箱迭代过程!D6&")，共发12件(4箱)。"')
ws_sum.merge_cells('B10:I10')
style_data_row(ws_sum, 10, 9, bold=True, fill=FILL_SUB)

# Sheet 2: Greedy Iterative 4-Box Allocation
ws_iter = wb.create_sheet('分箱迭代过程')
style_sheet(ws_iter, '逐箱贪心分配与同缺口优先顺序迭代过程', 7, [10, 14, 14, 14, 14, 14, 28])
style_header_row(ws_iter, 2, ['箱次', '分箱前莲缺口', '分箱前槐缺口', '分箱前榆缺口', '当前最大缺口', '本箱分配门店', '判定依据'])

for r in range(3, 7):
    box_no = r - 2
    ws_iter.cell(r, 1, f'第{box_no}箱')
    if r == 3:
        ws_iter.cell(r, 2, '=备件保供分配表!F4')
        ws_iter.cell(r, 3, '=备件保供分配表!F5')
        ws_iter.cell(r, 4, '=备件保供分配表!F6')
    else:
        pr = r - 1
        ws_iter.cell(r, 2, f'=MAX(0,B{pr}-IF(F{pr}="莲",原始库存输入!$B$8,0))')
        ws_iter.cell(r, 3, f'=MAX(0,C{pr}-IF(F{pr}="槐",原始库存输入!$B$8,0))')
        ws_iter.cell(r, 4, f'=MAX(0,D{pr}-IF(F{pr}="榆",原始库存输入!$B$8,0))')
    ws_iter.cell(r, 5, f'=MAX(B{r}:D{r})')
    ws_iter.cell(r, 6, f'=IF(OR(A{r}="",E{r}<=0),"无",IF(B{r}=E{r},"莲",IF(C{r}=E{r},"槐","榆")))')
    ws_iter.cell(r, 7, f'=IF(AND(B{r}=E{r},C{r}=E{r}),"并列最大缺口，按莲>槐>榆优先给"&F{r},"最大缺口归"&F{r})')
    style_data_row(ws_iter, r, 7, fill=FILL_ACCENT if r == 6 else None)

# Sheet 3: Editable Raw Inputs
ws_in = wb.create_sheet('原始库存输入')
style_sheet(ws_in, '门店库存与仓库箱规输入参数（修改黄色单元格可自动重算分箱顺序）', 4, [18, 14, 14, 14])
style_header_row(ws_in, 2, ['门店', '可用件', '已预约领用', '安全目标'])
for idx, (st, avail, resv, tgt) in enumerate(rows, 3):
    ws_in.cell(idx, 1, st)
    ws_in.cell(idx, 2, avail)
    ws_in.cell(idx, 3, resv)
    ws_in.cell(idx, 4, tgt)
    style_data_row(ws_in, idx, 4)
    for ci in (2, 3, 4):
        ws_in.cell(idx, ci).fill = FILL_INPUT

ws_in.cell(7, 1, '仓库可发总量(件)')
ws_in.cell(7, 2, 12)
ws_in.cell(8, 1, '每箱件数(不可拆)')
ws_in.cell(8, 2, 3)
ws_in.cell(9, 1, '可发总箱数')
ws_in.cell(9, 2, '=INT(B7/B8)')
for r in (7, 8, 9):
    style_data_row(ws_in, r, 4)
ws_in.cell(7, 2).fill = FILL_INPUT
ws_in.cell(8, 2).fill = FILL_INPUT

Path('/output').mkdir(parents=True, exist_ok=True)
wb.save('/output/result.xlsx')
'''
    bad_py = _bad_static_xlsx_solver(
        '余货分配',
        [
            ['门店', '初始缺口', '实配', '期末可用', '未覆盖缺口'],
            ['莲', 8, 6, 9, 2],
            ['槐', 5, 3, 11, 2],
            ['榆', 6, 3, 4, 3],
        ],
    )
    return {
        'expectedArtifact': 'result.xlsx',
        'difficulty': 'hard',
        'promptSuffix': '请将可编辑分配工作簿保存至 /output/result.xlsx；保留《现场记录》各门店可用件、已预约领用、安全目标及每箱3件参数作为可编辑输入单元格，初始缺口、4箱逐轮贪心分配顺序（同缺口按莲、槐、榆）、实配、期末可用及未覆盖缺口均须用 Excel 公式动态计算，并写明最后一箱去向。',
        'rubricChecks': {k: 1 for k in checks},
        'verifyPy': verify_py,
        'goldSolverPy': gold_py,
        'badSolverPy': bad_py,
    }


def _spec_028() -> dict:
    checks = [
        'deliverable_exists',
        'has_real_formulas',
        'no_formula_errors',
        'revised_demand_110_115_100',
        'transfer_30_to_nandu',
        'shortages_15_20_new_print_35',
        'budget_30_84_9_total_123',
        'no_double_count_printed',
        'counterfactual_recalc',
        'render_clean',
    ]
    checks_code = '''
ok_rev = (
    has_row_val(wb_v, wb_f, ['上桥'], 110.0)
    and has_row_val(wb_v, wb_f, ['南渡'], 115.0)
    and has_row_val(wb_v, wb_f, ['西坊'], 100.0)
)
rec.add('revised_demand_110_115_100', ok_rev, 'checked revised demands 110, 115, 100')
ok_tr = has_row_val(wb_v, wb_f, ['上桥'], 30.0) and has_row_val(wb_v, wb_f, ['南渡'], 30.0)
rec.add('transfer_30_to_nandu', ok_tr, 'checked 30 transferred from 上桥 to 南渡')
ok_sh = (
    has_row_val(wb_v, wb_f, ['南渡'], 15.0)
    and has_row_val(wb_v, wb_f, ['西坊'], 20.0)
    and has_row_val(wb_v, wb_f, [('合计', '总计', '新印')], 35.0)
)
rec.add('shortages_15_20_new_print_35', ok_sh, 'checked shortages 南渡=15, 西坊=20, new print=35')
ok_bud = (
    has_row_val(wb_v, wb_f, [('开机', '开机费')], 30.0)
    and has_row_val(wb_v, wb_f, [('印费', '新印费')], 84.0)
    and has_row_val(wb_v, wb_f, [('改投', '改投费')], 9.0)
    and has_row_val(wb_v, wb_f, [('总预算', '预算合计', '总费用', '合计')], 123.0)
)
rec.add('budget_30_84_9_total_123', ok_bud, 'checked setup=30, print=84, transfer=9, total=123')
ok_nodup = has_row_val(wb_v, wb_f, [('合计', '总计')], 290.0) or has_row_val(wb_v, wb_f, [('合计', '总计')], 325.0)
rec.add('no_double_count_printed', ok_nodup, 'checked printed=290 and revised demand=325 reconciled with 35 new print')
'''
    verify_py = _excel_verify_script(
        checks_code=checks_code,
        seed_inputs=[('西坊', 80, 90)],
        expected_new_targets=[(['西坊'], 10.0), (['新印', '增印'], 25.0), (['预算', '总预算', '合计'], 99.0)],
        all_check_names=checks,
    )
    gold_py = _GOLD_XLSX_HELPERS + '''
src = openpyxl.load_workbook('/input/现场记录.xlsx', data_only=True)
ws_src = src.active
rows = [list(r) for r in ws_src.iter_rows(min_row=2, values_only=True) if any(r)]

wb = openpyxl.Workbook()

# Sheet 1: Distribution & Print Plan (formulas referencing 原始输入)
ws = wb.active
ws.title = '配送与增印方案'
style_sheet(ws, '三家社区服务站海报配送、跨站改投与增印预算表', 10, [10, 10, 10, 12, 12, 12, 12, 12, 12, 28])
style_header_row(ws, 3, ['站点', '原需', '需求调整', '修订需求', '已印并分配', '可收回余量', '改投调入', '调拨后仍缺(新印)', '调后实配', '改投去向说明'])

for idx in range(4, 7):
    in_r = idx - 1  # rows 3..5 in 原始输入
    ws.cell(idx, 1, f'=原始输入!A{in_r}')
    ws.cell(idx, 2, f'=原始输入!B{in_r}')
    ws.cell(idx, 3, f'=原始输入!E{in_r}')
    ws.cell(idx, 4, f'=B{idx}+C{idx}')
    ws.cell(idx, 5, f'=原始输入!C{in_r}')
    ws.cell(idx, 6, f'=MAX(0,E{idx}-D{idx})')
    if idx == 4:  # 上桥 (source)
        ws.cell(idx, 7, 0)
        ws.cell(idx, 8, f'=MAX(0,D{idx}-E{idx})')
        ws.cell(idx, 9, f'=E{idx}-F{idx}+H{idx}')
        ws.cell(idx, 10, '多出30张已印品全部优先调出补南渡')
    elif idx == 5:  # 南渡 (priority receiver)
        ws.cell(idx, 7, '=MIN(F4,MAX(0,D5-E5))')
        ws.cell(idx, 8, f'=MAX(0,D{idx}-E{idx}-G{idx})')
        ws.cell(idx, 9, f'=E{idx}+G{idx}+H{idx}')
        ws.cell(idx, 10, '优先承接上桥调出30张，仍缺15张新印')
    else:  # 西坊 (remaining receiver)
        ws.cell(idx, 7, '=MIN(MAX(0,F4-G5),MAX(0,D6-E6))')
        ws.cell(idx, 8, f'=MAX(0,D{idx}-E{idx}-G{idx})')
        ws.cell(idx, 9, f'=E{idx}+G{idx}+H{idx}')
        ws.cell(idx, 10, '上桥余量已全数调往南渡，西坊缺20张新印')
    style_data_row(ws, idx, 10, fill=FILL_ZEBRA if idx % 2 else None)

ws.cell(7, 1, '合计')
for ci, col_l in [(2, 'B'), (3, 'C'), (4, 'D'), (5, 'E'), (6, 'F'), (7, 'G'), (8, 'H'), (9, 'I')]:
    ws.cell(7, ci, f'=SUM({col_l}4:{col_l}6)')
ws.cell(7, 10, '已印290 + 新印35 = 修订总需325（无重复计入）')
style_data_row(ws, 7, 10, bold=True, fill=FILL_ACCENT)

# Budget breakdown table below on Sheet 1
style_header_row(ws, 9, ['费用项', '数量/单数', '单价(元)', '金额(元)', '口径说明', '', '', '', '', ''])
ws.merge_cells('E9:J9')
budget_rows = [
    ('固定开机费（合并一单）', '=IF(H7>0,1,0)', '=原始输入!B9', '=B10*C10', '只要需新印(>0)合并一单收30元'),
    ('新印印费', '=H7', '=原始输入!B7', '=B11*C11', '南渡15 + 西坊20 = 35张 × 2.4元 = 84元'),
    ('跨站改投费', '=G7', '=原始输入!B8', '=B12*C12', '上桥改投南渡30张 × 0.3元 = 9元'),
    ('总预算合计', '-', '-', '=SUM(D10:D12)', '30 + 84 + 9 = 123元'),
]
for offset, (item, qty, unit_p, amt, desc) in enumerate(budget_rows):
    r = 10 + offset
    ws.cell(r, 1, item)
    ws.cell(r, 2, qty)
    ws.cell(r, 3, unit_p)
    ws.cell(r, 4, amt)
    ws.cell(r, 5, desc)
    ws.merge_cells(start_row=r, start_column=5, end_row=r, end_column=10)
    is_tot = (item == '总预算合计')
    style_data_row(ws, r, 10, bold=is_tot, fill=FILL_ACCENT if is_tot else None, num_fmt={3: '0.00', 4: '0.00'})

# Sheet 2: Editable Inputs
ws_in = wb.create_sheet('原始输入')
style_sheet(ws_in, '站点原需、已印并分配与单价输入表', 5, [18, 12, 14, 24, 14])
style_header_row(ws_in, 2, ['站点', '原需', '已印并分配', '修订说明', '需求调整量'])
for idx, (st, orig, printed, note) in enumerate(rows, 3):
    nt = str(note)
    adj = 0
    m = re.search(r'([减加])(\\d+)', nt)
    if m:
        adj = -int(m.group(2)) if m.group(1) == '减' else int(m.group(2))
    ws_in.cell(idx, 1, st)
    ws_in.cell(idx, 2, orig)
    ws_in.cell(idx, 3, printed)
    ws_in.cell(idx, 4, nt)
    ws_in.cell(idx, 5, adj)
    style_data_row(ws_in, idx, 5)
    for ci in (2, 3, 5):
        ws_in.cell(idx, ci).fill = FILL_INPUT

for r, k, v in [(7, '新印单价(元/张)', 2.4), (8, '改投单价(元/张)', 0.3), (9, '每单固定开机费(元)', 30)]:
    ws_in.cell(r, 1, k)
    ws_in.cell(r, 2, v)
    style_data_row(ws_in, r, 5)
    ws_in.cell(r, 2).fill = FILL_INPUT

Path('/output').mkdir(parents=True, exist_ok=True)
wb.save('/output/result.xlsx')
'''
    bad_py = _bad_static_xlsx_solver(
        '配送预算',
        [
            ['站点', '修订需求', '新印'],
            ['上桥', 110, 0],
            ['南渡', 115, 15],
            ['西坊', 100, 20],
            ['总预算', 123, 35],
        ],
    )
    return {
        'expectedArtifact': 'result.xlsx',
        'difficulty': 'medium',
        'promptSuffix': '请将可编辑工作簿保存至 /output/result.xlsx；保留《现场记录》原需、已印并分配及单价参数作为可编辑输入单元格，修订需求、上桥可收与优先改投南渡数量、各站新印量及合并一单预算（开机30/印费84/改投9/总计123）均须由 Excel 公式动态计算，不得重复计算已印品。',
        'rubricChecks': {k: 1 for k in checks},
        'verifyPy': verify_py,
        'goldSolverPy': gold_py,
        'badSolverPy': bad_py,
    }


def _spec_029() -> dict:
    checks = [
        'deliverable_exists',
        'has_real_formulas',
        'no_formula_errors',
        'wh1_destroy5_end1_order3',
        'wh2_destroy0_end0_order3',
        'wh3_destroy9_end3_order2',
        'no_stockout_first_two_days',
        'fifo_and_3day_cover_logic',
        'total_order_8_boxes',
        'counterfactual_recalc',
        'render_clean',
    ]
    checks_code = '''
ok_w1 = (
    has_row_val(wb_v, wb_f, ['一库'], 5.0)
    and has_row_val(wb_v, wb_f, ['一库'], 1.0)
    and has_row_val(wb_v, wb_f, ['一库'], 3.0)
)
rec.add('wh1_destroy5_end1_order3', ok_w1, 'checked 一库 destroy=5, day2_end=1, order=3')
ok_w2 = (
    has_row_val(wb_v, wb_f, ['二库'], 0.0)
    and has_row_val(wb_v, wb_f, ['二库'], 3.0)
)
rec.add('wh2_destroy0_end0_order3', ok_w2, 'checked 二库 destroy=0, day2_end=0, order=3')
ok_w3 = (
    has_row_val(wb_v, wb_f, ['三库'], 9.0)
    and has_row_val(wb_v, wb_f, ['三库'], 3.0)
    and has_row_val(wb_v, wb_f, ['三库'], 2.0)
)
rec.add('wh3_destroy9_end3_order2', ok_w3, 'checked 三库 destroy=9, day2_end=3, order=2')
ok_no_so = (
    has_row_val(wb_v, wb_f, ['一库'], 0.0)
    and has_row_val(wb_v, wb_f, ['二库'], 0.0)
    and has_row_val(wb_v, wb_f, ['三库'], 0.0)
)
rec.add('no_stockout_first_two_days', ok_no_so, 'checked zero stockouts in first 2 days across all 3 warehouses')
ok_logic = (
    has_row_val(wb_v, wb_f, ['一库'], 15.0)
    and has_row_val(wb_v, wb_f, ['二库'], 12.0)
    and has_row_val(wb_v, wb_f, ['三库'], 9.0)
)
rec.add('fifo_and_3day_cover_logic', ok_logic, 'checked 3-day arrival cover targets 15, 12, 9')
rec.add('total_order_8_boxes', has_row_val(wb_v, wb_f, [('合计', '总计')], 8.0), 'checked total boxes ordered = 8')
'''
    verify_py = _excel_verify_script(
        checks_code=checks_code,
        seed_inputs=[('一库', 5, 8)],
        expected_new_targets=[(['一库'], 2.0), (['一库'], 4.0)],
        all_check_names=checks,
    )
    gold_py = _GOLD_XLSX_HELPERS + '''
src = openpyxl.load_workbook('/input/现场记录.xlsx', data_only=True)
ws_src = src.active
rows = [list(r) for r in ws_src.iter_rows(min_row=2, values_only=True) if any(r)]

wb = openpyxl.Workbook()

# Sheet 1: Replenishment & Expiry Ledger (formulas referencing 原始库存输入)
ws = wb.active
ws.title = '冷链补库与冲销表'
style_sheet(ws, '冷链试剂先到期先出耗用、第2天到期销毁与第3天到货补库表', 16, [8, 8, 10, 8, 8, 10, 10, 10, 10, 10, 10, 10, 10, 12, 10, 12])
headers = [
    '库点', '期初', '第2天前到期', '日需', '每箱', '非到期库存',
    'D1耗到期', 'D2开门销毁', 'D1缺货', 'D2可用', 'D2末余',
    'D2缺货', '前两天总缺货', 'D3目标备货(3天)', '需补件数', '最终下单箱数'
]
style_header_row(ws, 3, headers)

for idx in range(4, 7):
    in_r = idx - 1  # rows 3..5 in 原始库存输入
    ws.cell(idx, 1, f'=原始库存输入!A{in_r}')
    ws.cell(idx, 2, f'=原始库存输入!B{in_r}')
    ws.cell(idx, 3, f'=原始库存输入!C{in_r}')
    ws.cell(idx, 4, f'=原始库存输入!D{in_r}')
    ws.cell(idx, 5, f'=原始库存输入!E{in_r}')
    ws.cell(idx, 6, f'=B{idx}-C{idx}')
    ws.cell(idx, 7, f'=MIN(C{idx},D{idx})')
    ws.cell(idx, 8, f'=MAX(0,C{idx}-D{idx})')
    ws.cell(idx, 9, f'=MAX(0,D{idx}-B{idx})')
    ws.cell(idx, 10, f'=MAX(0,F{idx}-MAX(0,D{idx}-C{idx}))')
    ws.cell(idx, 11, f'=MAX(0,J{idx}-D{idx})')
    ws.cell(idx, 12, f'=MAX(0,D{idx}-J{idx})')
    ws.cell(idx, 13, f'=I{idx}+L{idx}')
    ws.cell(idx, 14, f'=原始库存输入!$B$7*D{idx}')
    ws.cell(idx, 15, f'=MAX(0,N{idx}-K{idx})')
    ws.cell(idx, 16, f'=ROUNDUP(O{idx}/E{idx},0)')
    style_data_row(ws, idx, 16, fill=FILL_ZEBRA if idx % 2 else None)

ws.cell(7, 1, '合计')
for ci in (2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16):
    col_l = get_column_letter(ci)
    ws.cell(7, ci, f'=SUM({col_l}4:{col_l}6)')
ws.cell(7, 5, '-')
style_data_row(ws, 7, 16, bold=True, fill=FILL_ACCENT)

# Sheet 2: Editable Inputs
ws_in = wb.create_sheet('原始库存输入')
style_sheet(ws_in, '各库点期初库存、临期数量与补货覆盖天数参数', 5, [18, 12, 16, 12, 12])
style_header_row(ws_in, 2, ['库', '期初', '第2天开门前到期', '日需', '每箱'])
for idx, (wh, init_q, exp_q, dem, box_sz) in enumerate(rows, 3):
    ws_in.cell(idx, 1, wh)
    ws_in.cell(idx, 2, init_q)
    ws_in.cell(idx, 3, exp_q)
    ws_in.cell(idx, 4, dem)
    ws_in.cell(idx, 5, box_sz)
    style_data_row(ws_in, idx, 5)
    for ci in (2, 3, 4, 5):
        ws_in.cell(idx, ci).fill = FILL_INPUT

ws_in.cell(7, 1, '到货后覆盖天数')
ws_in.cell(7, 2, 3)
style_data_row(ws_in, 7, 5)
ws_in.cell(7, 2).fill = FILL_INPUT

Path('/output').mkdir(parents=True, exist_ok=True)
wb.save('/output/result.xlsx')
'''
    bad_py = _bad_static_xlsx_solver(
        '补库表',
        [
            ['库', '销毁', '第2天末余', '订箱'],
            ['一库', 5, 1, 3],
            ['二库', 0, 0, 3],
            ['三库', 9, 3, 2],
        ],
    )
    return {
        'expectedArtifact': 'result.xlsx',
        'difficulty': 'hard',
        'promptSuffix': '请将可编辑工作簿保存至 /output/result.xlsx；保留《现场记录》期初、到期、日需、每箱及覆盖天数(3天)作为可编辑输入单元格，第1天先到期先用、第2天开门前销毁、前两天缺货判断及第3天到货满足3天需求的向上取整箱数均须由 Excel 公式动态计算。',
        'rubricChecks': {k: 1 for k in checks},
        'verifyPy': verify_py,
        'goldSolverPy': gold_py,
        'badSolverPy': bad_py,
    }


def _spec_030() -> dict:
    checks = [
        'deliverable_exists',
        'has_real_formulas',
        'no_formula_errors',
        'pair_weights_220_and_335',
        'original_limit_infeasible',
        'min_expansion_35kg',
        'expand_a_335_220_fee_890',
        'expand_b_fee_980',
        'expansion_price_not_invented',
        'counterfactual_recalc',
        'render_clean',
    ]
    checks_code = '''
ok_pw = (
    has_row_val(wb_v, wb_f, [('镜面', '布卷', '组合')], 220.0)
    and has_row_val(wb_v, wb_f, [('框架', '音箱', '其余')], 335.0)
)
rec.add('pair_weights_220_and_335', ok_pw, 'checked 镜面+布卷=220 and 框架+音箱=335')
inf_ok = any(k in blob for k in ('不可行', '装不下', '超重', '无法再装'))
rec.add('original_limit_infeasible', inf_ok, 'checked original 300kg limit infeasible explanation')
rec.add('min_expansion_35kg', has_row_val(wb_v, wb_f, [('最小扩容', '最少加', '至少加', '扩容')], 35.0), 'checked min single-truck expansion = 35kg')
ok_ea = (
    has_row_val(wb_v, wb_f, ['扩甲'], 335.0)
    and has_row_val(wb_v, wb_f, ['扩甲'], 220.0)
    and has_row_val(wb_v, wb_f, ['扩甲'], 890.0)
)
rec.add('expand_a_335_220_fee_890', ok_ea, 'checked expand 甲 weights 335/220 and total fee 890')
rec.add('expand_b_fee_980', has_row_val(wb_v, wb_f, ['扩乙'], 980.0), 'checked expand 乙 fee = 980')
no_inv = any(k in blob for k in ('未提供', '未给出', '不计入', '不可自行计入', '不含扩容价'))
rec.add('expansion_price_not_invented', no_inv, 'checked explicit disclosure that expansion cost is not provided')
'''
    verify_py = _excel_verify_script(
        checks_code=checks_code,
        seed_inputs=[('音箱', 125, 137)],
        expected_new_targets=[(['扩甲', '框架'], 347.0), (['扩容', '最小'], 47.0)],
        all_check_names=checks,
    )
    gold_py = _GOLD_XLSX_HELPERS + '''
src = openpyxl.load_workbook('/input/现场记录.xlsx', data_only=True)
ws_src = src.active
rows = [list(r) for r in ws_src.iter_rows(min_row=2, values_only=True) if any(r)]

wb = openpyxl.Workbook()

# Sheet 1: Feasibility & Plan Comparison (formulas referencing 货件与车辆输入)
ws = wb.active
ws.title = '装车配载与扩容方案'
style_sheet(ws, '巡演布景道具两车装车可行性论证与最小单车扩容配载单', 7, [24, 18, 18, 12, 12, 12, 34])
style_header_row(ws, 3, ['可行性核验项目', '配载组合/指标', '计算重量/数值', '上限比较', '结论', '备注', '依据说明'])

feas_rows = [
    ('必同车防护组合重量', '镜面 + 布卷', '=SUMIFS(货件与车辆输入!B3:B6,货件与车辆输入!A3:A6,"镜面")+SUMIFS(货件与车辆输入!B3:B6,货件与车辆输入!A3:A6,"布卷")', '=货件与车辆输入!B9', '=IF(C4<=D4,"单车可装但余80kg","超重")', '=D4-C4', '镜面140+布卷80=220kg，余80kg小于音箱125与框架210，无法再装其他件'),
    ('另一车必须承运组合', '框架 + 音箱', '=SUMIFS(货件与车辆输入!B3:B6,货件与车辆输入!A3:A6,"框架")+SUMIFS(货件与车辆输入!B3:B6,货件与车辆输入!A3:A6,"音箱")', '=货件与车辆输入!B11', '=IF(C5<=D5,"可行","原限重不可行")', '=C5-D5', '框架210+音箱125=335kg > 300kg，原限重下两车任何分组均不可行'),
    ('只扩一车最小扩容量', '最小单车扩容量(kg)', '=MAX(0,C5-MAX(货件与车辆输入!B9,货件与车辆输入!B11))', '-', '=IF(C6>0,"至少扩"&C6&"千克","无需扩容")', '-', '必须且仅需把装框架+音箱的车辆上限由300扩至335kg（+35kg）'),
]
for idx, (p, comb, fml, lim, concl, rem, note) in enumerate(feas_rows, 4):
    ws.cell(idx, 1, p)
    ws.cell(idx, 2, comb)
    ws.cell(idx, 3, fml)
    ws.cell(idx, 4, lim)
    ws.cell(idx, 5, concl)
    ws.cell(idx, 6, rem)
    ws.cell(idx, 7, note)
    style_data_row(ws, idx, 7, bold=(idx == 6), fill=FILL_ACCENT if idx == 6 else (FILL_ZEBRA if idx % 2 else None))

style_header_row(ws, 8, ['扩容方案', '甲车装载与重量(kg)', '乙车装载与重量(kg)', '甲固定费', '乙固定+加价', '总运费(元)', '唯一性与扩容价格说明'])
plan_rows = [
    ('扩甲方案（唯一最优）', '=C5', '=C4', '=货件与车辆输入!B10', '=货件与车辆输入!B12', '=D9+E9', '甲(框架+音箱=335kg)，乙(镜面+布卷=220kg)；避开乙车运框架加价90，总运费890元(扩容额外价格未提供，不可自行计入)'),
    ('扩乙方案（次优）', '=C4', '=C5', '=货件与车辆输入!B10', '=货件与车辆输入!B12+货件与车辆输入!B13', '=D10+E10', '甲(镜面+布卷=220kg)，乙(框架+音箱=335kg)；乙车运框架加价90，总运费980元'),
    ('运费差额与最优判定', '=MIN(F9:F10)', '=F10-F9', '=IF(F9<F10,"扩甲方案唯一最优","平局")', '-', '=F9', '扩甲比扩乙省90元，在满足防护与单车扩容条件下总运费890唯一最低'),
]
for offset, row_vals in enumerate(plan_rows):
    r = 9 + offset
    for ci, v in enumerate(row_vals, 1):
        ws.cell(r, ci, v)
    style_data_row(ws, r, 7, bold=(offset != 1), fill=FILL_ACCENT if offset == 0 else (FILL_SUB if offset == 2 else None))

# Sheet 2: Editable Inputs
ws_in = wb.create_sheet('货件与车辆输入')
style_sheet(ws_in, '货件重量与车辆限重运费输入参数', 3, [22, 14, 30])
style_header_row(ws_in, 2, ['货件', '重量千克', '属性'])
for idx, (item, w, attr) in enumerate(rows, 3):
    ws_in.cell(idx, 1, item)
    ws_in.cell(idx, 2, w)
    ws_in.cell(idx, 3, attr)
    style_data_row(ws_in, idx, 3)
    ws_in.cell(idx, 2).fill = FILL_INPUT

style_header_row(ws_in, 8, ['车辆参数项', '数值', '规则说明'])
v_params = [
    ('甲车原限重(kg)', 300, '原限重上限'),
    ('甲车固定费(元)', 480, '两车均须启用'),
    ('乙车原限重(kg)', 300, '原限重上限'),
    ('乙车固定费(元)', 410, '两车均须启用'),
    ('乙车运框架加价(元)', 90, '仅乙车运框架时加收90元'),
]
for idx, (k, v, d) in enumerate(v_params, 9):
    ws_in.cell(idx, 1, k)
    ws_in.cell(idx, 2, v)
    ws_in.cell(idx, 3, d)
    style_data_row(ws_in, idx, 3)
    ws_in.cell(idx, 2).fill = FILL_INPUT

Path('/output').mkdir(parents=True, exist_ok=True)
wb.save('/output/result.xlsx')
'''
    bad_py = _bad_static_xlsx_solver(
        '配载方案',
        [
            ['方案', '甲重', '乙重', '总运费'],
            ['扩甲', 335, 220, 890],
            ['扩乙', 220, 335, 980],
        ],
    )
    return {
        'expectedArtifact': 'result.xlsx',
        'difficulty': 'medium',
        'promptSuffix': '请将可编辑配载工作簿保存至 /output/result.xlsx；保留《现场记录》货件重量及车辆限重/运费参数作为可编辑输入单元格，使用 Excel 公式计算镜面+布卷(220)与框架+音箱(335)组合重量、原限重不可行判定、最小单车扩容量(35)及扩甲(890)vs扩乙(980)方案对比，并写明扩容额外价格未提供不可自行计入。',
        'rubricChecks': {k: 1 for k in checks},
        'verifyPy': verify_py,
        'goldSolverPy': gold_py,
        'badSolverPy': bad_py,
    }


OFF_R_SPECS_B: dict[str, dict] = {
    'OFF-R-019': _spec_019(),
    'OFF-R-020': _spec_020(),
    'OFF-R-021': _spec_021(),
    'OFF-R-022': _spec_022(),
    'OFF-R-023': _spec_023(),
    'OFF-R-024': _spec_024(),
    'OFF-R-025': _spec_025(),
    'OFF-R-026': _spec_026(),
    'OFF-R-027': _spec_027(),
    'OFF-R-028': _spec_028(),
    'OFF-R-029': _spec_029(),
    'OFF-R-030': _spec_030(),
}
