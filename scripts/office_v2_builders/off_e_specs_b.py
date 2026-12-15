"""Office v2 deterministic task specifications: OFF-E-007 through OFF-E-011."""
from __future__ import annotations

_TARGET_DIR_SNIPPET = """
def _target_dir() -> Path:
    for gname in ('PUBLIC_DIR', 'OUT_DIR', 'OUTPUT_DIR', 'public_dir', 'out_dir'):
        val = globals().get(gname)
        if val:
            p = Path(val)
            p.mkdir(parents=True, exist_ok=True)
            return p
    if len(sys.argv) > 1 and sys.argv[1].strip():
        p = Path(sys.argv[1])
        p.mkdir(parents=True, exist_ok=True)
        return p
    for env_key in ('PUBLIC_DIR', 'OUT_DIR', 'OUTPUT_DIR'):
        if os.environ.get(env_key):
            p = Path(os.environ[env_key])
            p.mkdir(parents=True, exist_ok=True)
            return p
    for cand in ('/public', '/output', '/out'):
        p = Path(cand)
        if p.is_dir() and os.access(p, os.W_OK):
            return p
    return Path.cwd()
"""

_CN_FONT_SNIPPET = """
def _register_cn_font() -> str:
    import glob
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.pdfbase.cidfonts import UnicodeCIDFont
    for pat in (
        '/usr/share/fonts/**/wqy-zenhei.ttc',
        '/usr/share/fonts/**/*noto*cjk*',
        'C:/Windows/Fonts/msyh.ttc',
        'C:/Windows/Fonts/simsun.ttc',
        'C:/Windows/Fonts/simhei.ttf',
    ):
        hits = glob.glob(pat, recursive=True)
        if hits:
            fp = hits[0]
            try:
                if fp.lower().endswith('.ttc'):
                    pdfmetrics.registerFont(TTFont('CNFont', fp, subfontIndex=0))
                else:
                    pdfmetrics.registerFont(TTFont('CNFont', fp))
                return 'CNFont'
            except Exception:
                pass
    pdfmetrics.registerFont(UnicodeCIDFont('STSong-Light'))
    return 'STSong-Light'
"""

_XLSX_STYLE_SNIPPET = """
def _style_sheet(ws, col_widths: list[int]) -> None:
    from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
    thin = Side(style='thin', color='CBD5E1')
    border = Border(left=thin, right=thin, top=thin, bottom=thin)
    hdr_fill = PatternFill('solid', fgColor='1E3A5F')
    hdr_font = Font(name='Microsoft YaHei', size=10, bold=True, color='FFFFFF')
    body_font = Font(name='Microsoft YaHei', size=10, color='0F172A')
    for idx, w in enumerate(col_widths, 1):
        ws.column_dimensions[get_column_letter(idx)].width = w
    for r_i, row in enumerate(ws.iter_rows(), 1):
        for cell in row:
            cell.border = border
            if r_i == 1:
                cell.fill = hdr_fill
                cell.font = hdr_font
                cell.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
            else:
                cell.font = body_font
                cell.alignment = Alignment(vertical='center', wrap_text=True)
    ws.page_setup.orientation = ws.ORIENTATION_LANDSCAPE
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
"""


# ---------------------------------------------------------------------------
# OFF-E-007: 客户月度对账单与增值税开票核对单 (easy, billing_statement.pdf)
# ---------------------------------------------------------------------------

_E007_GEN = (
    "from pathlib import Path\nimport os, sys\nimport openpyxl\nfrom openpyxl.utils import get_column_letter\nimport docx\n"
    + _TARGET_DIR_SNIPPET
    + _XLSX_STYLE_SNIPPET
    + """
out = _target_dir()

wb = openpyxl.Workbook()
ws1 = wb.active
ws1.title = '账期与期初汇总'
ws1.append(['项目', '内容'])
for row in [
    ('客户编号', 'CUST-SH-2088'),
    ('客户名称', '上海联创智能制造有限公司'),
    ('纳税人识别号', '91310115MA1K88294X'),
    ('对账账期', '2026-10'),
    ('开票主体', '华芯工业自动化技术（苏州）有限公司'),
    ('期初应收余额(元)', 84500.00),
    ('本期已收银行回款(元)', 62000.00),
]:
    ws1.append(list(row))
_style_sheet(ws1, [26, 42])

ws2 = wb.create_sheet('本期开票明细')
ws2.append(['明细单号', '日期', '订单号', '业务类别', '品名及规格', '数量', '未税单价(元)', '未税金额(元)', '适用税率'])
items_13 = [
    ('LN-001', '2026-10-02', 'SO-2610-01', '工业硬件', 'PLC主控模块 X7-Pro', 10, 1800.00),
    ('LN-002', '2026-10-03', 'SO-2610-01', '工业硬件', '高精度光电传感器', 40, 350.00),
    ('LN-003', '2026-10-04', 'SO-2610-02', '工业硬件', '伺服驱动器 400W', 12, 1250.00),
    ('LN-004', '2026-10-05', 'SO-2610-03', '工业硬件', '工业触摸屏 HMI-10', 8, 2000.00),
    ('LN-005', '2026-10-06', 'SO-2610-04', '工业硬件', '分布式IO采集箱', 15, 800.00),
    ('LN-006', '2026-10-08', 'SO-2610-05', '工业硬件', '安全光栅组件 SG-20', 10, 1100.00),
    ('LN-007', '2026-10-09', 'SO-2610-06', '工业硬件', '千兆工业交换机 8口', 10, 900.00),
    ('LN-008', '2026-10-10', 'SO-2610-07', '工业硬件', '条码视觉读码器', 6, 2500.00),
    ('LN-009', '2026-10-11', 'SO-2610-08', '工业硬件', '变频器 VFD-5.5kW', 5, 2400.00),
    ('LN-010', '2026-10-12', 'SO-2610-09', '工业硬件', '直线导轨模组 1200mm', 4, 3000.00),
    ('LN-011', '2026-10-14', 'SO-2610-10', '工业硬件', '防爆温度变送器', 20, 450.00),
    ('LN-012', '2026-10-15', 'SO-2610-11', '工业硬件', '开关电源 24V-20A', 25, 320.00),
    ('LN-013', '2026-10-16', 'SO-2610-12', '工业硬件', '电动夹爪执行器', 5, 2200.00),
    ('LN-014', '2026-10-18', 'SO-2610-13', '工业硬件', '边缘网关机盒 GW-800', 8, 1500.00),
    ('LN-015', '2026-10-19', 'SO-2610-14', '工业硬件', '压力比例控制阀', 10, 1000.00),
    ('LN-016', '2026-10-20', 'SO-2610-15', '工业硬件', '工业UPS电源 3kVA', 4, 2750.00),
    ('LN-017', '2026-10-22', 'SO-2610-16', '工业硬件', '编码器高精度套件', 12, 750.00),
    ('LN-018', '2026-10-24', 'SO-2610-17', '工业硬件', '声光报警立柱套件', 20, 400.00),
    ('LN-019', '2026-10-26', 'SO-2610-18', '工业硬件', '机柜温控风扇组件', 30, 300.00),
    ('LN-020', '2026-10-28', 'SO-2610-19', '工业硬件', '屏蔽动力线缆套装', 40, 600.00),
]  # Sum pre-tax = 18000+14000+15000+16000+12000+11000+9000+15000+12000+12000+9000+8000+11000+12000+10000+11000+9000+8000+9000+15000 = 245000
items_6 = [
    ('LN-021', '2026-10-03', 'SV-2610-01', '技术服务', '产线PLC程序调试服务', 5, 2000.00),
    ('LN-022', '2026-10-05', 'SV-2610-02', '技术服务', 'MES接口对接开发', 1, 12000.00),
    ('LN-023', '2026-10-07', 'SV-2610-03', '技术服务', '视觉算法标定驻场服务', 4, 1500.00),
    ('LN-024', '2026-10-09', 'SV-2610-04', '技术服务', '控制柜接线工艺巡检', 3, 2000.00),
    ('LN-025', '2026-10-11', 'SV-2610-05', '技术服务', 'SCADA看板定制开发', 1, 10000.00),
    ('LN-026', '2026-10-13', 'SV-2610-06', '技术服务', '设备预测性维护诊断', 4, 1750.00),
    ('LN-027', '2026-10-15', 'SV-2610-07', '技术服务', '年度工业网络巡检', 1, 8000.00),
    ('LN-028', '2026-10-17', 'SV-2610-08', '技术服务', '操作员实操培训专场', 2, 3000.00),
    ('LN-029', '2026-10-19', 'SV-2610-09', '技术服务', '旧线改造方案咨询', 1, 9000.00),
    ('LN-030', '2026-10-21', 'SV-2610-10', '技术服务', '历史数据迁移清洗', 2, 2500.00),
    ('LN-031', '2026-10-22', 'SV-2610-11', '技术服务', '伺服参数整定优化', 4, 1500.00),
    ('LN-032', '2026-10-24', 'SV-2610-12', '技术服务', '远程值守运维月度包', 1, 8000.00),
    ('LN-033', '2026-10-25', 'SV-2610-13', '技术服务', '安全合规点检评估', 2, 3500.00),
    ('LN-034', '2026-10-27', 'SV-2610-14', '技术服务', '备件库编码标准化咨询', 1, 6000.00),
    ('LN-035', '2026-10-28', 'SV-2610-15', '技术服务', 'ERP工单集成联调', 2, 3000.00),
    ('LN-036', '2026-10-30', 'SV-2610-16', '技术服务', '能耗采集点位配置', 4, 1500.00),
]  # Sum pre-tax = 10000+12000+6000+6000+10000+7000+8000+6000+9000+5000+6000+8000+7000+6000+6000+6000 = 118000
for lid, dt, ono, cat, desc, qty, up in items_13:
    ws2.append([lid, dt, ono, cat, desc, qty, up, round(qty * up, 2), 0.13])
for lid, dt, ono, cat, desc, qty, up in items_6:
    ws2.append([lid, dt, ono, cat, desc, qty, up, round(qty * up, 2), 0.06])
_style_sheet(ws2, [10, 12, 13, 12, 26, 8, 14, 15, 11])

ws3 = wb.create_sheet('红字冲减贷项单')
ws3.append(['贷项单号', '日期', '原关联订单', '冲减原因', '适用税率', '冲减未税金额(元)'])
for row in [
    ('CM-001', '2026-10-16', 'SO-2610-03', '部分HMI退货折让', 0.13, -12000.00),
    ('CM-002', '2026-10-23', 'SO-2610-12', '执行器价格复核折让', 0.13, -5000.00),
    ('CM-003', '2026-10-26', 'SV-2610-05', '看板开发模块缩减', 0.06, -8000.00),
]:
    ws3.append(list(row))
_style_sheet(ws3, [12, 12, 14, 24, 12, 18])
wb.save(out / '对账明细与税率表.xlsx')

d = docx.Document()
d.add_heading('客户月度对账单与增值税开票核算口径说明', level=1)
d.add_paragraph('1. 客户抬头信息须完整载入对账单首页：客户名称为“上海联创智能制造有限公司”，纳税人识别号为“91310115MA1K88294X”，对账账期为“2026-10”。')
d.add_paragraph('2. 增值税分税率核算规则：分别按 13%（工业硬件）与 6%（技术服务）归集正向开票未税金额，并将对应税率的《红字冲减贷项单》未税金额直接冲减同类税率未税基数，得出分税率“净未税金额”、“净销项税额（= 净未税金额 × 税率，保留2位小数）”及“价税合计”。')
d.add_paragraph('3. 往来余额调节公式：期末应收余额 = 期初应收余额 - 本期已收银行回款 + 本期净应付价税合计。')
d.add_paragraph('4. PDF 版式要求：交付文件 /output/billing_statement.pdf 须不少于 2 页。第 1 页展示客户抬头、期初至期末余额调节表、分税率（13%/6%）增值税开票核对表及贷项冲减汇总表；第 2 页及以后展示全部 36 笔正向明细与 3 笔红字贷项单的完整逐行清单（带清晰边框表格）。')
d.save(out / '开票规则与客户抬头.docx')
"""
)

_E007_GOLD = (
    "from pathlib import Path\nimport openpyxl\nimport docx\n"
    "from reportlab.lib.pagesizes import A4\n"
    "from reportlab.lib import colors\n"
    "from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak\n"
    "from reportlab.lib.styles import ParagraphStyle\n"
    + _CN_FONT_SNIPPET
    + """
wb = openpyxl.load_workbook('/input/对账明细与税率表.xlsx', data_only=True)
ws1 = wb['账期与期初汇总']
meta = {r[0]: r[1] for r in ws1.iter_rows(min_row=2, values_only=True) if r[0]}
ws2 = wb['本期开票明细']
lines = [r for r in ws2.iter_rows(min_row=2, values_only=True) if r[0]]
ws3 = wb['红字冲减贷项单']
credits = [r for r in ws3.iter_rows(min_row=2, values_only=True) if r[0]]

pos_13 = sum(float(r[7]) for r in lines if abs(float(r[8]) - 0.13) < 1e-6)
pos_6 = sum(float(r[7]) for r in lines if abs(float(r[8]) - 0.06) < 1e-6)
cred_13 = sum(float(r[5]) for r in credits if abs(float(r[4]) - 0.13) < 1e-6)
cred_6 = sum(float(r[5]) for r in credits if abs(float(r[4]) - 0.06) < 1e-6)

net_13 = round(pos_13 + cred_13, 2)
vat_13 = round(net_13 * 0.13, 2)
gross_13 = round(net_13 + vat_13, 2)

net_6 = round(pos_6 + cred_6, 2)
vat_6 = round(net_6 * 0.06, 2)
gross_6 = round(net_6 + vat_6, 2)

cred_vat = round(cred_13 * 0.13 + cred_6 * 0.06, 2)
cred_gross = round(abs(cred_13 + cred_6 + cred_vat), 2)

net_total = round(net_13 + net_6, 2)
vat_total = round(vat_13 + vat_6, 2)
gross_total = round(gross_13 + gross_6, 2)

opening = float(meta['期初应收余额(元)'])
received = float(meta['本期已收银行回款(元)'])
closing = round(opening - received + gross_total, 2)

fn = _register_cn_font()
s_title = ParagraphStyle('T', fontName=fn, fontSize=16, leading=22, spaceAfter=8)
s_h2 = ParagraphStyle('H2', fontName=fn, fontSize=11.5, leading=16, spaceBefore=8, spaceAfter=4)
s_body = ParagraphStyle('B', fontName=fn, fontSize=9.5, leading=13.5, spaceAfter=3)
s_cell = ParagraphStyle('C', fontName=fn, fontSize=8, leading=10.5)

def _tbl(data, col_widths):
    t = Table(data, colWidths=col_widths, repeatRows=1)
    t.setStyle(TableStyle([
        ('FONTNAME', (0, 0), (-1, -1), fn),
        ('FONTSIZE', (0, 0), (-1, -1), 8.5),
        ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#1E3A5F')),
        ('TEXTCOLOR', (0, 0), (-1, 0), colors.white),
        ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#94A3B8')),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, colors.HexColor('#F8FAFC')]),
    ]))
    return t

doc = SimpleDocTemplate('/output/billing_statement.pdf', pagesize=A4, leftMargin=30, rightMargin=30, topMargin=32, bottomMargin=32)
story = [
    Paragraph('客户月度对账单与增值税开票核对单', s_title),
    Paragraph(f"客户名称：{meta['客户名称']}  |  客户编号：{meta['客户编号']}", s_body),
    Paragraph(f"纳税人识别号：{meta['纳税人识别号']}  |  对账账期：{meta['对账账期']}  |  开票主体：{meta['开票主体']}", s_body),
    Spacer(1, 6),
    Paragraph('一、分税率增值税开票核对汇总（含红字贷项冲减）', s_h2),
    _tbl([
        ['税率档位', '正向未税金额(元)', '红字冲减未税(元)', '净未税金额(元)', '净增值税额(元)', '价税合计(元)'],
        ['13% 工业硬件', f'{pos_13:,.2f}', f'{cred_13:,.2f}', f'{net_13:,.2f}', f'{vat_13:,.2f}', f'{gross_13:,.2f}'],
        ['6% 技术服务', f'{pos_6:,.2f}', f'{cred_6:,.2f}', f'{net_6:,.2f}', f'{vat_6:,.2f}', f'{gross_6:,.2f}'],
        ['合计', f'{pos_13+pos_6:,.2f}', f'{cred_13+cred_6:,.2f}', f'{net_total:,.2f}', f'{vat_total:,.2f}', f'{gross_total:,.2f}'],
    ], [85, 92, 92, 90, 88, 88]),
    Spacer(1, 8),
    Paragraph('二、往来账款与红字冲减余额调节表', s_h2),
    _tbl([
        ['调节项目', '金额(元)', '说明'],
        ['期初应收余额', f'{opening:,.2f}', '上期结转应收账款'],
        ['减：本期已收银行回款', f'-{received:,.2f}', f'已到账回款 {received:,.2f} 元'],
        ['本期正向开票含税金额', f'{round(pos_13*1.13 + pos_6*1.06, 2):,.2f}', '未扣减贷项单前全额'],
        ['减：本期红字贷项冲减含税合计', f'-{cred_gross:,.2f}', f'含税冲减总额 {cred_gross:,.2f} 元（未税 {abs(cred_13+cred_6):,.2f} + 税额 {abs(cred_vat):,.2f}）'],
        ['加：本期净应付价税合计', f'{gross_total:,.2f}', f'净未税 {net_total:,.2f} + 增值税 {vat_total:,.2f}'],
        ['期末应收余额', f'{closing:,.2f}', '期初 - 回款 + 本期净应付'],
    ], [160, 110, 265]),
    Spacer(1, 8),
    Paragraph('三、红字冲减贷项单明细', s_h2),
    _tbl(
        [['贷项单号', '日期', '原关联订单', '冲减原因', '税率', '冲减未税(元)', '冲减含税(元)']] +
        [[r[0], r[1], r[2], r[3], f'{int(r[4]*100)}%', f'{float(r[5]):,.2f}', f'{float(r[5])*(1+float(r[4])):,.2f}'] for r in credits],
        [62, 68, 72, 130, 42, 80, 81]
    ),
    PageBreak(),
    Paragraph('四、本期开票逐笔明细清单（共36笔）', s_h2),
    _tbl(
        [['单号', '日期', '订单号', '类别', '品名及规格', '数量', '未税单价', '未税金额', '税率']] +
        [[r[0], r[1], r[2], r[3], Paragraph(str(r[4]), s_cell), str(r[5]), f'{float(r[6]):,.2f}', f'{float(r[7]):,.2f}', f'{int(r[8]*100)}%'] for r in lines],
        [45, 58, 62, 48, 128, 32, 54, 68, 40]
    ),
]
doc.build(story)
"""
)

_E007_BAD = (
    "from reportlab.lib.pagesizes import A4\n"
    "from reportlab.platypus import SimpleDocTemplate, Paragraph\n"
    "from reportlab.lib.styles import ParagraphStyle\n"
    + _CN_FONT_SNIPPET
    + """
fn = _register_cn_font()
st = ParagraphStyle('B', fontName=fn, fontSize=11, leading=16)
doc = SimpleDocTemplate('/output/billing_statement.pdf', pagesize=A4)
# Bad solver: single page only, ignores credit memo offsets (401,930 instead of 374,240; wrong closing 424,430)
doc.build([
    Paragraph('上海联创智能制造有限公司 2026-10 简版对账单（未扣减红字贷项）', st),
    Paragraph('本期含税总额：401,930.00 元，期末应收余额：424,430.00 元。', st),
])
"""
)

_E007_VERIFY = """
from pathlib import Path
from office_v2_lib import CheckRecorder, SUBMITTED_DIR, MATERIALS_DIR, discover_artifact, material_hashes, file_sha256, pdf_inspect, contains_all_numbers

rec = CheckRecorder()
pdf_path = discover_artifact(SUBMITTED_DIR, expected_name='billing_statement.pdf', suffixes=('.pdf',))
exists = pdf_path is not None and pdf_path.is_file()
rec.add('deliverable_exists', exists, str(pdf_path) if exists else 'billing_statement.pdf missing')
if exists:
    not_copy = file_sha256(pdf_path) not in material_hashes(MATERIALS_DIR)
    rec.preflight('not_input_copy', not_copy, 'differ from materials')
    if not not_copy:
        rec.gate('deliverable is verbatim input copy')
else:
    not_copy = False
    rec.preflight('not_input_copy', False, 'missing file')
    rec.gate('billing_statement.pdf missing')

if exists and not_copy:
    info = pdf_inspect(pdf_path)
    txt = info['full_text']
    r = info['render']
    multi_ok = info['page_count'] >= 2 and r['ok'] and all(x > 0.002 for x in r['ink_ratios']) and not r['formula_error_tokens']
    rec.add('multi_page_rendered', multi_ok, f"pages={info['page_count']}, ink={r['ink_ratios']}")
    if not r['ok']:
        rec.gate('blank or failed pdf render')

    hdr_ok = all(tok in txt for tok in ('上海联创智能制造有限公司', '91310115MA1K88294X', '2026-10'))
    rec.add('customer_tax_header_present', hdr_ok, 'customer name, tax ID, billing period')

    tbl_ok = len(info['tables']) >= 2
    rec.add('tables_structured', tbl_ok, f"extracted tables={len(info['tables'])}")

    ok13, miss13 = contains_all_numbers(txt, [228000, 29640, 257640])
    rec.add('vat_13_reconciled', ok13, f'missing={miss13}')

    ok6, miss6 = contains_all_numbers(txt, [110000, 6600, 116600])
    rec.add('vat_6_reconciled', ok6, f'missing={miss6}')

    ok_net, miss_net = contains_all_numbers(txt, [27690, 338000, 36240, 374240])
    rec.add('credit_memo_and_net_totals', ok_net, f'missing={miss_net}')

    ok_bal, miss_bal = contains_all_numbers(txt, [84500, 62000, 396740])
    rec.add('closing_balance_reconciled', ok_bal, f'missing={miss_bal}')

    items_ok = all(tok in txt for tok in ('LN-001', 'LN-018', 'LN-036', 'CM-001', 'CM-003'))
    rec.add('line_items_traced', items_ok, 'spot-check itemized & credit memo IDs')
else:
    for ck in ('multi_page_rendered', 'customer_tax_header_present', 'tables_structured', 'vat_13_reconciled', 'vat_6_reconciled', 'credit_memo_and_net_totals', 'closing_balance_reconciled', 'line_items_traced'):
        rec.add(ck, False, 'missing deliverable')

rec.emit()
"""


# ---------------------------------------------------------------------------
# OFF-E-008: 医疗器械不良事件监管上报 PDF 表单回填与汇总归档 (medium, adverse_event_filing.pdf)
# ---------------------------------------------------------------------------

_E008_GEN = (
    "from pathlib import Path\nimport os, sys\nimport openpyxl\nfrom openpyxl.utils import get_column_letter\nimport docx\n"
    "from reportlab.pdfgen import canvas\nfrom reportlab.lib.pagesizes import A4\n"
    + _TARGET_DIR_SNIPPET
    + _CN_FONT_SNIPPET
    + _XLSX_STYLE_SNIPPET
    + """
out = _target_dir()
fn = _register_cn_font()

# 1. AcroForm fillable PDF created by ReportLab with 12 named fields
c = canvas.Canvas(str(out / '不良事件空白申报表.pdf'), pagesize=A4)
c.setFont(fn, 15)
c.drawString(50, 795, '医疗器械不良事件监管上报空白申报表 (NMPA MDR Form)')
c.setFont(fn, 9.5)
c.drawString(50, 775, '请按《监管填写说明.docx》回填下列可编辑表单字段（保留 AcroForm 字段，勿拍平）。')
fields = [
    ('report_id', '报告编号 (report_id)', 735, 22),
    ('reporting_date', '上报日期 (reporting_date)', 700, 22),
    ('facility_name', '上报医疗机构 (facility_name)', 665, 22),
    ('product_code', '器械产品编码 (product_code)', 630, 22),
    ('batch_no', '涉事批号清单 (batch_no)', 595, 22),
    ('event_count', '去重后事件总数 (event_count)', 560, 22),
    ('serious_count', '去重后严重事件数 (serious_count)', 525, 22),
    ('severity_level', '综合严重等级 (severity_level)', 490, 22),
    ('contact_person', '填报联系人 (contact_person)', 455, 22),
    ('reviewer_signoff', '质量复核签批 (reviewer_signoff)', 420, 22),
    ('narrative_summary', '事件综述 (narrative_summary)', 340, 62),
    ('action_taken', '控制与整改措施 (action_taken)', 255, 62),
]
for fname, label, y, h in fields:
    c.setFont(fn, 9.5)
    c.drawString(50, y + h - 14, label)
    c.acroForm.textfield(
        name=fname, tooltip=label,
        x=215, y=y, width=330, height=h,
        value='', fontName='Helvetica', fontSize=9.5,
        borderWidth=1, forceBorder=True,
    )
c.save()

# 2. Clinical feedback Excel with 22 raw rows (16 unique event_uid, 6 duplicates)
wb = openpyxl.Workbook()
ws = wb.active
ws.title = '临床反馈记录'
ws.append(['event_uid', 'feedback_seq', 'report_date', 'facility_code', 'facility_name', 'product_code', 'batch_no', 'symptom_desc', 'hospitalization_days', 'injury_grade', 'device_malfunction'])
raw_rows = [
    ('AE-2026-001', 1, '2026-10-01', 'FAC-HD01', '华东第一医学中心', 'MD-INF-880', 'LOT-202607A', '流速微幅偏低告警', 0, '轻微', '传感器飘移'),
    ('AE-2026-002', 1, '2026-10-02', 'FAC-HD01', '华东第一医学中心', 'MD-INF-880', 'LOT-202607A', '输液管路气泡误报', 0, '一般', '气泡检测误触发'),
    ('AE-2026-002', 2, '2026-10-03', 'FAC-HD01', '华东第一医学中心', 'MD-INF-880', 'LOT-202607A', '输液管路气泡误报（复核更新）', 0, '一般', '气泡检测误触发'),
    ('AE-2026-003', 1, '2026-10-04', 'FAC-HD01', '华东第一医学中心', 'MD-INF-880', 'LOT-202607A', '实际输液过量致心率异常住院', 4, '严重住院', '步进电机失步'),
    ('AE-2026-004', 1, '2026-10-05', 'FAC-HD01', '华东第一医学中心', 'MD-INF-880', 'LOT-202607A', '显示屏背光闪烁', 0, '轻微', '排线接触不良'),
    ('AE-2026-005', 1, '2026-10-06', 'FAC-HD01', '华东第一医学中心', 'MD-INF-880', 'LOT-202608B', '输注中断待观察', 1, '一般', '电源模块过热'),
    ('AE-2026-005', 2, '2026-10-07', 'FAC-HD01', '华东第一医学中心', 'MD-INF-880', 'LOT-202608B', '电源骤停致治疗延误住院加重', 5, '严重住院', '电源模块烧蚀'),
    ('AE-2026-006', 1, '2026-10-07', 'FAC-HD01', '华东第一医学中心', 'MD-INF-880', 'LOT-202607A', '蜂鸣器音量不足', 0, '轻微', '蜂鸣器老化'),
    ('AE-2026-007', 1, '2026-10-08', 'FAC-HD01', '华东第一医学中心', 'MD-INF-880', 'LOT-202607A', '壳体卡扣裂纹', 0, '一般', '注塑件开裂'),
    ('AE-2026-007', 2, '2026-10-08', 'FAC-HD01', '华东第一医学中心', 'MD-INF-880', 'LOT-202607A', '壳体卡扣裂纹（补充批次确认）', 0, '一般', '注塑件开裂'),
    ('AE-2026-008', 1, '2026-10-09', 'FAC-HD01', '华东第一医学中心', 'MD-INF-880', 'LOT-202608B', '压力传感器失效致药液滞留住院', 6, '严重住院', '主控板ADC漂移'),
    ('AE-2026-008', 2, '2026-10-10', 'FAC-HD01', '华东第一医学中心', 'MD-INF-880', 'LOT-202608B', '压力传感器失效致药液滞留住院（确认）', 6, '严重住院', '主控板ADC漂移'),
    ('AE-2026-009', 1, '2026-10-10', 'FAC-HD01', '华东第一医学中心', 'MD-INF-880', 'LOT-202608B', '电池电量显示跳变', 0, '一般', 'BMS校准偏差'),
    ('AE-2026-010', 1, '2026-10-11', 'FAC-HD01', '华东第一医学中心', 'MD-INF-880', 'LOT-202608B', '按键响应迟滞', 0, '轻微', '薄膜开关老化'),
    ('AE-2026-011', 1, '2026-10-11', 'FAC-HD01', '华东第一医学中心', 'MD-INF-880', 'LOT-202608B', '自检通信超时告警', 0, '一般', 'CAN总线干扰'),
    ('AE-2026-011', 2, '2026-10-12', 'FAC-HD01', '华东第一医学中心', 'MD-INF-880', 'LOT-202608B', '自检通信超时告警（补录日志）', 0, '一般', 'CAN总线干扰'),
    ('AE-2026-012', 1, '2026-10-12', 'FAC-HD01', '华东第一医学中心', 'MD-INF-880', 'LOT-202608B', '突发过流停机并危及生命抢救', 7, '危及生命', '主控MOS管击穿'),
    ('AE-2026-013', 1, '2026-10-13', 'FAC-HD01', '华东第一医学中心', 'MD-INF-880', 'LOT-202609C', '支架锁紧螺栓松动', 0, '轻微', '装配扭矩不足'),
    ('AE-2026-013', 2, '2026-10-13', 'FAC-HD01', '华东第一医学中心', 'MD-INF-880', 'LOT-202609C', '支架锁紧螺栓松动（现场复紧）', 0, '轻微', '装配扭矩不足'),
    ('AE-2026-014', 1, '2026-10-14', 'FAC-HD01', '华东第一医学中心', 'MD-INF-880', 'LOT-202609C', '滴速校准偏差约5%', 0, '一般', '红外计数偏移'),
    ('AE-2026-015', 1, '2026-10-14', 'FAC-HD01', '华东第一医学中心', 'MD-INF-880', 'LOT-202609C', '电源线外皮磨损', 0, '轻微', '护套摩擦'),
    ('AE-2026-015', 2, '2026-10-14', 'FAC-HD01', '华东第一医学中心', 'MD-INF-880', 'LOT-202609C', '电源线外皮磨损（已更换）', 0, '轻微', '护套摩擦'),
    ('AE-2026-016', 1, '2026-10-15', 'FAC-HD01', '华东第一医学中心', 'MD-INF-880', 'LOT-202608B', '无线上传延迟', 0, '轻微', 'WiFi固件超时'),
]
# Wait: verify batch counts -> LOT-202607A: 001,002,003,004,006,007 (6 unique, 1 serious: 003)
# LOT-202608B: 005,008,009,010,011,012,016 (7 unique, 3 serious: 005,008,012)
# LOT-202609C: 013,014,015 (3 unique, 0 serious)
# Total raw rows = 23? Let's remove AE-2026-007 seq=2 or AE-2026-015 seq=2 so raw=22, unique=16!
raw_rows = [r for r in raw_rows if not (r[0] == 'AE-2026-015' and r[1] == 2)]
for r in raw_rows:
    ws.append(list(r))
_style_sheet(ws, [13, 12, 12, 12, 20, 14, 14, 30, 14, 12, 18])
wb.save(out / '临床反馈记录.xlsx')

# 3. Regulatory instructions DOCX
d = docx.Document()
d.add_heading('医疗器械不良事件监管申报填写与归档说明', level=1)
d.add_paragraph('1. 数据清洗与去重口径：对《临床反馈记录.xlsx》按 event_uid 进行去重；同一 event_uid 存在多条反馈记录时，仅保留 feedback_seq 最大（最新修订）的一条有效记录。严禁直接汇总未去重的原始行数。')
d.add_paragraph('2. 严重事件与综合等级判定规则：')
d.add_paragraph('   - 单起事件满足 injury_grade 属于“严重住院”或“危及生命”，或 hospitalization_days >= 3 天，判定为严重不良事件（Serious）。')
d.add_paragraph('   - 综合严重等级（severity_level）：去重后严重事件数 >= 3 起或出现“危及生命”事件时，判定为 Level-II-Serious（II级-严重）；1-2 起严重事件为 Level-III-Moderate；0 起为 Level-IV-Minor。')
d.add_paragraph('3. 申报表 AcroForm 字段回填规范（保留可编辑 AcroForm 字段，勿拍平）：')
d.add_paragraph('   - report_id: MDR-2026-0930-HD01')
d.add_paragraph('   - reporting_date: 2026-10-15')
d.add_paragraph('   - facility_name: FAC-HD01 Huadong First Medical Center (华东第一医学中心)')
d.add_paragraph('   - product_code: MD-INF-880')
d.add_paragraph('   - batch_no: 列出全部涉事批号（LOT-202607A, LOT-202608B, LOT-202609C）')
d.add_paragraph('   - event_count / serious_count: 填写去重后的精确整数')
d.add_paragraph('   - severity_level: Level-II-Serious')
d.add_paragraph('   - contact_person: Dr. Lin Wen (linwen@hd-med.example)')
d.add_paragraph('   - reviewer_signoff: QA-Director Zhang')
d.add_paragraph('   - narrative_summary: 概括去重后总事件数、严重事件数及主要集中在 LOT-202608B 的故障分布')
d.add_paragraph('   - action_taken: 须写明对主涉事批次 LOT-202608B 实施隔离召回（Quarantine/Recall Hold）与工程根本原因 CAPA 整改')
d.add_paragraph('4. 汇总归档要求：交付文件 /output/adverse_event_filing.pdf 第1页为回填后的 AcroForm 申报表原件，第2页及以后为去重后按批号追溯汇总表及 16 起唯一不良事件明细归档页。')
d.save(out / '监管填写说明.docx')
"""
)

_E008_GOLD = (
    "from pathlib import Path\nimport openpyxl\nimport pypdf\n"
    "from reportlab.lib.pagesizes import A4\nfrom reportlab.lib import colors\n"
    "from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle\n"
    "from reportlab.lib.styles import ParagraphStyle\n"
    + _CN_FONT_SNIPPET
    + """
wb = openpyxl.load_workbook('/input/临床反馈记录.xlsx', data_only=True)
ws = wb['临床反馈记录']
dedup = {}
for row in ws.iter_rows(min_row=2, values_only=True):
    uid = row[0]
    if not uid:
        continue
    seq = int(row[1])
    if uid not in dedup or seq > dedup[uid][1]:
        dedup[uid] = row

events = sorted(dedup.values(), key=lambda r: r[0])
event_count = len(events)
serious_events = [r for r in events if str(r[9]) in ('严重住院', '危及生命') or int(r[8]) >= 3]
serious_count = len(serious_events)
has_life = any(str(r[9]) == '危及生命' for r in events)
sev_level = 'Level-II-Serious' if (serious_count >= 3 or has_life) else ('Level-III-Moderate' if serious_count >= 1 else 'Level-IV-Minor')

batch_stats = {}
for r in events:
    b = str(r[6])
    is_s = str(r[9]) in ('严重住院', '危及生命') or int(r[8]) >= 3
    st = batch_stats.setdefault(b, {'total': 0, 'serious': 0})
    st['total'] += 1
    if is_s:
        st['serious'] += 1
batches_str = ', '.join(sorted(batch_stats.keys()))

# Fill AcroForm page 1 preserving interactive form fields (clean ASCII values render cleanly in pdftoppm)
reader = pypdf.PdfReader('/input/不良事件空白申报表.pdf')
writer = pypdf.PdfWriter()
writer.append(reader)
writer.update_page_form_field_values(writer.pages[0], {
    'report_id': 'MDR-2026-0930-HD01',
    'reporting_date': '2026-10-15',
    'facility_name': 'FAC-HD01 Huadong First Medical Center',
    'product_code': 'MD-INF-880',
    'batch_no': batches_str,
    'event_count': str(event_count),
    'serious_count': str(serious_count),
    'severity_level': sev_level,
    'contact_person': 'Dr. Lin Wen (linwen@hd-med.example)',
    'reviewer_signoff': 'QA-Director Zhang',
    'narrative_summary': f'Deduplicated {event_count} unique events ({serious_count} serious) across 3 lots; LOT-202608B accounts for 3 serious cases.',
    'action_taken': 'Immediate quarantine & recall hold on LOT-202608B; engineering CAPA on power/ADC/MOS modules.',
})

# Build Page 2+ Chinese+English batch traceability & deduplicated archive
fn = _register_cn_font()
s_h1 = ParagraphStyle('H1', fontName=fn, fontSize=14, leading=19, spaceAfter=6)
s_h2 = ParagraphStyle('H2', fontName=fn, fontSize=11, leading=15, spaceBefore=8, spaceAfter=4)
s_body = ParagraphStyle('B', fontName=fn, fontSize=9.5, leading=13, spaceAfter=4)
s_cell = ParagraphStyle('C', fontName=fn, fontSize=7.8, leading=10)

def _tbl(data, widths):
    t = Table(data, colWidths=widths, repeatRows=1)
    t.setStyle(TableStyle([
        ('FONTNAME', (0, 0), (-1, -1), fn),
        ('FONTSIZE', (0, 0), (-1, -1), 8),
        ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#1E3A5F')),
        ('TEXTCOLOR', (0, 0), (-1, 0), colors.white),
        ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#94A3B8')),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
    ]))
    return t

summary_pdf = Path('/tmp/e008_summary.pdf')
doc = SimpleDocTemplate(str(summary_pdf), pagesize=A4, leftMargin=28, rightMargin=28, topMargin=30, bottomMargin=30)
batch_rows = [['批号 (Batch No.)', '去重事件数', '严重事件数', '处置意见']] + [
    [b, str(batch_stats[b]['total']), str(batch_stats[b]['serious']), '隔离召回与CAPA' if batch_stats[b]['serious'] >= 2 else '常规跟踪监测']
    for b in sorted(batch_stats.keys())
]
ev_rows = [['事件UID', 'seq', '日期', '批号', '严重分级', '住院天数', '故障与症状摘要']] + [
    [r[0], str(r[1]), r[2], r[6], r[9], str(r[8]), Paragraph(f'{r[10]}：{r[7]}', s_cell)]
    for r in events
]
doc.build([
    Paragraph('医疗器械不良事件去重归档与批号追溯附页', s_h1),
    Paragraph(f'上报编号：MDR-2026-0930-HD01 | 机构：华东第一医学中心 (FAC-HD01) | 器械编码：MD-INF-880 | 等级：{sev_level} (II级-严重)', s_body),
    Paragraph(f'去重统计：原始记录 22 条，按 event_uid 取最新修订后保留 {event_count} 起唯一事件，其中严重事件 {serious_count} 起。', s_body),
    Paragraph('一、按生产批号追溯汇总表', s_h2),
    _tbl(batch_rows, [130, 80, 80, 240]),
    Spacer(1, 8),
    Paragraph('二、去重后 16 起不良事件明细归档', s_h2),
    _tbl(ev_rows, [72, 26, 62, 74, 58, 45, 193]),
])

sum_reader = pypdf.PdfReader(str(summary_pdf))
for p in sum_reader.pages:
    writer.add_page(p)
with open('/output/adverse_event_filing.pdf', 'wb') as f:
    writer.write(f)
"""
)

_E008_BAD = (
    "from reportlab.lib.pagesizes import A4\n"
    "from reportlab.platypus import SimpleDocTemplate, Paragraph\n"
    "from reportlab.lib.styles import ParagraphStyle\n"
    + _CN_FONT_SNIPPET
    + """
fn = _register_cn_font()
st = ParagraphStyle('B', fontName=fn, fontSize=11, leading=16)
doc = SimpleDocTemplate('/output/adverse_event_filing.pdf', pagesize=A4)
# Bad solver: flattens PDF (no AcroForm fields!) and uses non-deduplicated raw counts 22 and 6!
doc.build([
    Paragraph('不良事件申报汇总（已拍平，未保留表单）', st),
    Paragraph('报告编号：MDR-2026-0930-HD01，事件总数：22，严重事件数：6，等级：Level-II-Serious。', st),
])
"""
)

_E008_VERIFY = """
import re
from office_v2_lib import CheckRecorder, SUBMITTED_DIR, MATERIALS_DIR, discover_artifact, material_hashes, file_sha256, pdf_inspect, contains_all_numbers

rec = CheckRecorder()
pdf_path = discover_artifact(SUBMITTED_DIR, expected_name='adverse_event_filing.pdf', suffixes=('.pdf',))
exists = pdf_path is not None and pdf_path.is_file()
rec.add('deliverable_exists', exists, str(pdf_path) if exists else 'adverse_event_filing.pdf missing')
if exists:
    not_copy = file_sha256(pdf_path) not in material_hashes(MATERIALS_DIR)
    rec.preflight('not_input_copy', not_copy, 'differ from materials')
    if not not_copy:
        rec.gate('deliverable is verbatim input copy')
else:
    not_copy = False
    rec.preflight('not_input_copy', False, 'missing file')
    rec.gate('adverse_event_filing.pdf missing')

if exists and not_copy:
    info = pdf_inspect(pdf_path)
    r = info['render']
    ff = info['form_fields'] or {}
    txt = info['full_text']
    combined = txt + '\\n' + '\\n'.join(f'{k}={v}' for k, v in ff.items())

    render_ok = info['page_count'] >= 2 and r['ok'] and all(x > 0.002 for x in r['ink_ratios'])
    rec.add('pdf_renders_cleanly', render_ok, f"pages={info['page_count']}, ink={r['ink_ratios']}")
    if not r['ok']:
        rec.gate('blank or failed pdf render')

    req_keys = ['report_id', 'product_code', 'batch_no', 'event_count', 'serious_count', 'severity_level', 'reporting_date', 'facility_name', 'narrative_summary', 'action_taken']
    filled = [k for k in req_keys if str(ff.get(k) or '').strip()]
    acro_ok = len(filled) >= 10
    rec.add('acroform_fields_filled', acro_ok, f'filled={len(filled)}/10 keys')

    ev_val = str(ff.get('event_count') or '').strip()
    if ev_val:
        ev_ok = ('16' in ev_val) and ('22' not in ev_val)
    else:
        ev_ok = contains_all_numbers(txt, [16])[0] and not re.search(r'(?:总事件数|event_count)[：:=\\s]*22\\b', txt)
    rec.add('dedup_event_count_exact', ev_ok, f'event_count={ev_val!r}')

    ser_val = str(ff.get('serious_count') or '').strip()
    if ser_val:
        ser_ok = ('4' in ser_val) and ('6' not in ser_val)
    else:
        ser_ok = contains_all_numbers(txt, [4])[0] and not re.search(r'(?:严重事件数|serious_count)[：:=\\s]*6\\b', txt)
    rec.add('dedup_serious_count_exact', ser_ok, f'serious_count={ser_val!r}')

    sev_pool = str(ff.get('severity_level') or '') + ' ' + txt
    sev_ok = any(tok in sev_pool for tok in ('Level-II', 'II级', '二级')) and ('严重' in sev_pool or 'Serious' in sev_pool)
    rec.add('severity_grade_exact', sev_ok, f"severity={ff.get('severity_level')!r}")

    id_ok = ('MDR-2026-0930-HD01' in combined) and ('MD-INF-880' in combined) and ('2026-10-15' in combined) and ('FAC-HD01' in combined or '华东第一医学中心' in combined)
    rec.add('identifiers_and_date_exact', id_ok, 'report_id, product_code, reporting_date, facility')

    batch_ok = all(b in combined for b in ('LOT-202607A', 'LOT-202608B', 'LOT-202609C')) and contains_all_numbers(txt, [6, 7, 3])[0]
    rec.add('batch_traceability_exact', batch_ok, 'all 3 lots and per-lot counts 6,7,3')

    nar_pool = (str(ff.get('narrative_summary') or '') + ' ' + str(ff.get('action_taken') or '') + ' ' + txt).lower()
    nar_ok = ('lot-202608b' in nar_pool) and any(k in nar_pool for k in ('capa', 'quarantine', 'recall', '隔离', '召回', '整改'))
    rec.add('narrative_and_action_present', nar_ok, 'CAPA/quarantine/recall on LOT-202608B')
else:
    for ck in ('pdf_renders_cleanly', 'acroform_fields_filled', 'dedup_event_count_exact', 'dedup_serious_count_exact', 'severity_grade_exact', 'identifiers_and_date_exact', 'batch_traceability_exact', 'narrative_and_action_present'):
        rec.add(ck, False, 'missing deliverable')

rec.emit()
"""


# ---------------------------------------------------------------------------
# OFF-E-009: 跨境关税 HS 归类复核与退税申报多币种 PDF 报告 (hard, customs_refund_dossier.pdf)
# ---------------------------------------------------------------------------

_E009_GEN = (
    "from pathlib import Path\nimport os, sys\nimport openpyxl\nfrom openpyxl.utils import get_column_letter\n"
    "from reportlab.lib.pagesizes import A4\nfrom reportlab.lib import colors\n"
    "from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle\n"
    "from reportlab.lib.styles import ParagraphStyle\n"
    + _TARGET_DIR_SNIPPET
    + _CN_FONT_SNIPPET
    + _XLSX_STYLE_SNIPPET
    + """
out = _target_dir()

wb1 = openpyxl.Workbook()
ws = wb1.active
ws.title = '报关清单与原产地明细'
ws.append(['报关单号', '申报日期', '原产国', '币种', 'CIF外币金额', '原申报HS编码', '商品名称与技术描述', 'RVC区域价值成分(%)', '原产地证书状态'])
rows = [
    ('DEC-01', '2026-07-12', '韩国', 'USD', 50000, '8542.31.00', '车规级微控制芯片(MCU)', 55, '有效'),
    ('DEC-02', '2026-07-24', '日本', 'JPY', 4000000, '8471.70.10', '企业级固态存储阵列模块', 48, '有效'),
    ('DEC-03', '2026-07-29', '新加坡', 'EUR', 30000, '9018.90.90', '内窥镜光学导管组件', 62, '有效'),
    ('DEC-04', '2026-08-05', '越南', 'USD', 40000, '8504.40.99', '服务器直流稳压电源模块', 45, '有效'),
    ('DEC-05', '2026-08-14', '韩国', 'CNY', 200000, '8542.31.00', '数字信号处理集成电路', 50, '有效'),
    ('DEC-06', '2026-08-22', '日本', 'JPY', 6000000, '9018.90.90', '超声探头精密传感组件', 52, '有效'),
    ('DEC-07', '2026-09-03', '澳大利亚', 'USD', 60000, '8471.70.10', '高速磁带自动备份库单元', 44, '有效'),
    ('DEC-08', '2026-09-15', '新加坡', 'EUR', 20000, '8504.40.99', '工业逆变电源整流器', 68, '有效'),
    ('DEC-09', '2026-09-25', '韩国', 'USD', 30000, '9018.90.90', '眼科激光手术定位组件', 58, '有效'),
    ('DEC-10', '2026-07-18', '越南', 'USD', 25000, '8542.31.00', '逻辑控制芯片封装体', 32, '有效'),
    ('DEC-11', '2026-08-10', '日本', 'JPY', 3000000, '8471.70.10', '闪存控制器模块', 54, '缺失'),
    ('DEC-12', '2026-08-19', '德国', 'EUR', 40000, '8504.40.99', '大功率工业变频电源', 70, '有效'),
    ('DEC-13', '2026-09-08', '韩国', 'USD', 20000, '8542.31.00', '电源管理芯片模组', 38, '有效'),
    ('DEC-14', '2026-09-20', '新加坡', 'USD', 15000, '3926.90.90', '精密注塑防静电托盘', 60, '有效'),
]
for r in rows:
    ws.append(list(r))
_style_sheet(ws, [10, 12, 10, 8, 14, 14, 24, 16, 14])
wb1.save(out / '报关清单与原产地明细.xlsx')

wb2 = openpyxl.Workbook()
wfx = wb2.active
wfx.title = '外汇牌价有效区间'
wfx.append(['生效起始日', '生效截止日', 'USD折人民币', 'EUR折人民币', 'JPY折人民币', 'CNY折人民币'])
for r in [
    ('2026-07-01', '2026-07-31', 7.10, 7.80, 0.048, 1.00),
    ('2026-08-01', '2026-08-31', 7.15, 7.85, 0.049, 1.00),
    ('2026-09-01', '2026-09-30', 7.05, 7.75, 0.047, 1.00),
]:
    wfx.append(list(r))
_style_sheet(wfx, [14, 14, 14, 14, 14, 14])

whs = wb2.create_sheet('税则编码修正表')
whs.append(['原申报HS编码', '复核正确HS编码', '原已缴关税率', '协定优惠税率', '归类复核说明'])
for r in [
    ('8542.31.00', '8542.31.90', 0.08, 0.00, '归入其他处理器及控制器集成电路，享协定零关税'),
    ('8471.70.10', '8471.70.90', 0.06, 0.00, '归入其他自动数据处理设备存储部件，享协定零关税'),
    ('9018.90.90', '9018.90.10', 0.10, 0.02, '归入精密医疗器械专用部件，协定优惠税率2%'),
    ('8504.40.99', '8504.40.30', 0.10, 0.00, '归入稳压电源模块专用税目，享协定零关税'),
    ('3926.90.90', '3926.90.90', 0.10, 0.10, '归类维持不变，原税率与优惠税率无差额'),
]:
    whs.append(list(r))
_style_sheet(whs, [15, 15, 14, 14, 38])
wb2.save(out / '外汇牌价与税则修正表.xlsx')

fn = _register_cn_font()
s_h1 = ParagraphStyle('H1', fontName=fn, fontSize=14, leading=20, spaceAfter=8)
s_body = ParagraphStyle('B', fontName=fn, fontSize=9.5, leading=14, spaceAfter=4)
doc = SimpleDocTemplate(str(out / 'FTA原产地规则摘录.pdf'), pagesize=A4, leftMargin=36, rightMargin=36, topMargin=36, bottomMargin=36)
t = Table([
    ['规则项', '判定门槛与拒绝代码', '业务执行说明'],
    ['FTA成员国资格', 'ERR-NON-FTA-ORIGIN', '仅限协定生效成员国：韩国、日本、新加坡、澳大利亚、越南、马来西亚、泰国、印度尼西亚。德国等非成员国不适用优惠退税。'],
    ['区域价值成分(RVC)', 'RVC >= 40% (否: ERR-RVC-LOW)', '申报 RVC 必须 >= 40%；低于 40% 的报关单不得享受协定优惠税率退税。'],
    ['原产地证书(CO)', '状态须为“有效” (否: ERR-CO-MISSING)', '原产地证书状态为“缺失”或无效时驳回退税申请。'],
    ['税率差额与汇率折算', '已缴税率 > 优惠税率 (否: ERR-NO-RATE-DIFF)', '须按申报日期落入《外汇牌价有效区间》的对应汇率折算完税价格（人民币）；无税率差额则可退税额为0。'],
], colWidths=[110, 140, 270])
t.setStyle(TableStyle([
    ('FONTNAME', (0, 0), (-1, -1), fn),
    ('FONTSIZE', (0, 0), (-1, -1), 8.5),
    ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#1E3A5F')),
    ('TEXTCOLOR', (0, 0), (-1, 0), colors.white),
    ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#94A3B8')),
    ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
]))
doc.build([
    Paragraph('FTA原产地规则与关税退税复核规范摘录', s_h1),
    Paragraph('一、适用范围与外汇折算原则：所有多币种 CIF 报关金额均须严格按“申报日期”匹配《外汇牌价与税则修正表.xlsx》中对应有效区间的折算汇率（严禁跨月混用或取均值）。', s_body),
    Paragraph('二、原产地及税率差额准入规则：必须同时满足“FTA成员国原产地 + RVC >= 40% + 原产地证书有效 + 复核后优惠税率低于原已缴税率”四项条件，方可核准退税；任一不满足须标明驳回状态及具体驳回代码/原因，核准退税额计为 0。', s_body),
    Spacer(1, 8),
    t,
    Spacer(1, 8),
    Paragraph('三、交付物要求：生成多页结构化报告 /output/customs_refund_dossier.pdf，须包含总体退税核定摘要、分币种折算小计表、14笔报关单逐笔HS归类及人民币退税核算表，以及驳回明细与拒绝原因清单。', s_body),
])
"""
)

_E009_GOLD = (
    "import openpyxl\n"
    "from reportlab.lib.pagesizes import A4, landscape\nfrom reportlab.lib import colors\n"
    "from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak\n"
    "from reportlab.lib.styles import ParagraphStyle\n"
    + _CN_FONT_SNIPPET
    + """
wb1 = openpyxl.load_workbook('/input/报关清单与原产地明细.xlsx', data_only=True)
decs = [r for r in wb1['报关清单与原产地明细'].iter_rows(min_row=2, values_only=True) if r[0]]

wb2 = openpyxl.load_workbook('/input/外汇牌价与税则修正表.xlsx', data_only=True)
fx_rows = [r for r in wb2['外汇牌价有效区间'].iter_rows(min_row=2, values_only=True) if r[0]]
hs_rows = [r for r in wb2['税则编码修正表'].iter_rows(min_row=2, values_only=True) if r[0]]
hs_map = {str(r[0]): (str(r[1]), float(r[2]), float(r[3]), str(r[4])) for r in hs_rows}
fta_countries = {'韩国', '日本', '新加坡', '澳大利亚', '越南', '马来西亚', '泰国', '印度尼西亚'}

def lookup_fx(dt_str: str, cur: str) -> float:
    idx_map = {'USD': 2, 'EUR': 3, 'JPY': 4, 'CNY': 5}
    for r in fx_rows:
        if str(r[0]) <= dt_str <= str(r[1]):
            return float(r[idx_map[cur]])
    raise ValueError(f'No FX bracket for {dt_str} {cur}')

computed = []
cur_totals = {'USD': 0.0, 'EUR': 0.0, 'JPY': 0.0, 'CNY': 0.0}
cur_rmb = {'USD': 0.0, 'EUR': 0.0, 'JPY': 0.0, 'CNY': 0.0}
for did, dt, orig, cur, amt, old_hs, desc, rvc, co in decs:
    dt_s = str(dt)[:10]
    rate = lookup_fx(dt_s, cur)
    rmb_val = round(float(amt) * rate, 2)
    new_hs, paid_r, new_r, _ = hs_map[str(old_hs)]
    paid_duty = round(rmb_val * paid_r, 2)
    reasons = []
    if orig not in fta_countries:
        reasons.append(f'ERR-NON-FTA-ORIGIN: {orig}非协定成员国')
    if float(rvc) < 40:
        reasons.append(f'ERR-RVC-LOW: RVC {rvc}%低于40%门槛')
    if co != '有效':
        reasons.append('ERR-CO-MISSING: 原产地证书缺失')
    if paid_r <= new_r:
        reasons.append('ERR-NO-RATE-DIFF: 税率无差额')
    eligible = len(reasons) == 0
    rev_duty = round(rmb_val * new_r, 2) if eligible else paid_duty
    refund = round(paid_duty - rev_duty, 2)
    cur_totals[cur] += float(amt)
    cur_rmb[cur] += rmb_val
    computed.append({
        'id': did, 'dt': dt_s, 'orig': orig, 'cur': cur, 'amt': float(amt), 'rate': rate,
        'rmb': rmb_val, 'old_hs': old_hs, 'new_hs': new_hs, 'paid_r': paid_r, 'new_r': new_r,
        'paid': paid_duty, 'rev': rev_duty, 'refund': refund, 'eligible': eligible,
        'reason': '准予退税' if eligible else '；'.join(reasons),
    })

elig_list = [x for x in computed if x['eligible']]
rej_list = [x for x in computed if not x['eligible']]
tot_rmb = round(sum(x['rmb'] for x in computed), 2)
elig_rmb = round(sum(x['rmb'] for x in elig_list), 2)
tot_paid = round(sum(x['paid'] for x in computed), 2)
tot_rev = round(sum(x['rev'] for x in computed), 2)
tot_refund = round(sum(x['refund'] for x in computed), 2)

fn = _register_cn_font()
s_h1 = ParagraphStyle('H1', fontName=fn, fontSize=15, leading=20, spaceAfter=6)
s_h2 = ParagraphStyle('H2', fontName=fn, fontSize=11, leading=15, spaceBefore=6, spaceAfter=4)
s_body = ParagraphStyle('B', fontName=fn, fontSize=9, leading=13, spaceAfter=3)
s_cell = ParagraphStyle('C', fontName=fn, fontSize=7.2, leading=9.5)

def _tbl(data, widths):
    t = Table(data, colWidths=widths, repeatRows=1)
    t.setStyle(TableStyle([
        ('FONTNAME', (0, 0), (-1, -1), fn),
        ('FONTSIZE', (0, 0), (-1, -1), 7.8),
        ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#1E3A5F')),
        ('TEXTCOLOR', (0, 0), (-1, 0), colors.white),
        ('GRID', (0, 0), (-1, -1), 0.45, colors.HexColor('#94A3B8')),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
    ]))
    return t

doc = SimpleDocTemplate('/output/customs_refund_dossier.pdf', pagesize=landscape(A4), leftMargin=24, rightMargin=24, topMargin=26, bottomMargin=26)
story = [
    Paragraph('跨境关税 HS 归类复核与 FTA 退税申报核定报告', s_h1),
    Paragraph(f'核定结论：共复核 {len(computed)} 票报关单，合格退税 {len(elig_list)} 票，驳回 {len(rej_list)} 票。全部完税价格 {tot_rmb:,.2f} 元（合格项完税价格 {elig_rmb:,.2f} 元），原已缴关税 {tot_paid:,.2f} 元，复核应缴关税 {tot_rev:,.2f} 元，核准可退关税总额 {tot_refund:,.2f} 元。', s_body),
    Paragraph('一、分币种与总体金额核定汇总表', s_h2),
    _tbl([
        ['币种', '原币CIF总额', '折合人民币完税价格(元)', '汇总指标', '核定数值'],
        ['USD', f"{cur_totals['USD']:,.2f}", f"{cur_rmb['USD']:,.2f}", '合格退税票数 / 驳回票数', f'{len(elig_list)} 票 / {len(rej_list)} 票'],
        ['EUR', f"{cur_totals['EUR']:,.2f}", f"{cur_rmb['EUR']:,.2f}", '总完税价格(RMB)', f'{tot_rmb:,.2f} 元'],
        ['JPY', f"{cur_totals['JPY']:,.2f}", f"{cur_rmb['JPY']:,.2f}", '合格项完税价格(RMB)', f'{elig_rmb:,.2f} 元'],
        ['CNY', f"{cur_totals['CNY']:,.2f}", f"{cur_rmb['CNY']:,.2f}", '原缴税 / 复核税 / 核准退税(RMB)', f'{tot_paid:,.2f} / {tot_rev:,.2f} / {tot_refund:,.2f}'],
    ], [70, 120, 140, 180, 240]),
    Spacer(1, 8),
    Paragraph('二、驳回申报清单与拒绝理由明细（5票）', s_h2),
    _tbl(
        [['报关单号', '日期', '原产国', '人民币完税价(元)', '原缴关税(元)', '核准退税(元)', '驳回代码与原因']] +
        [[x['id'], x['dt'], x['orig'], f"{x['rmb']:,.2f}", f"{x['paid']:,.2f}", '0.00', Paragraph(x['reason'], s_cell)] for x in rej_list],
        [65, 70, 65, 95, 85, 75, 295]
    ),
    PageBreak(),
    Paragraph('三、14 票报关单按有效区间汇率折算及 HS 归类复核逐笔台账', s_h2),
    _tbl(
        [['单号', '申报日期', '原产国', '币种', '原币金额', '区间汇率', '人民币完税价', '原HS->新HS', '税率变动', '已缴关税', '核准退税', '核定状态']] +
        [[
            x['id'], x['dt'], x['orig'], x['cur'], f"{x['amt']:,.0f}", f"{x['rate']:.3f}",
            f"{x['rmb']:,.2f}", f"{x['old_hs']}->{x['new_hs']}",
            f"{int(x['paid_r']*100)}%->{int(x['new_r']*100)}%",
            f"{x['paid']:,.2f}", f"{x['refund']:,.2f}",
            '合格退税' if x['eligible'] else Paragraph(x['reason'], s_cell)
        ] for x in computed],
        [44, 58, 42, 34, 60, 46, 68, 96, 52, 58, 58, 134]
    ),
]
doc.build(story)
"""
)

_E009_BAD = (
    "from reportlab.lib.pagesizes import A4\n"
    "from reportlab.platypus import SimpleDocTemplate, Paragraph\n"
    "from reportlab.lib.styles import ParagraphStyle\n"
    + _CN_FONT_SNIPPET
    + """
fn = _register_cn_font()
st = ParagraphStyle('B', fontName=fn, fontSize=11, leading=16)
doc = SimpleDocTemplate('/output/customs_refund_dossier.pdf', pagesize=A4)
# Bad solver: single page, uses wrong flat FX rate and wrongly approves DEC-10 (low RVC) & DEC-12 (Germany)
doc.build([
    Paragraph('跨境关税退税申报简报（错误汇率与未剔除不合格项）', st),
    Paragraph('核准退税11票，总退税额 230,160.00 元，DEC-10 与 DEC-12 已批准退税。', st),
])
"""
)

_E009_VERIFY = """
from office_v2_lib import CheckRecorder, SUBMITTED_DIR, MATERIALS_DIR, discover_artifact, material_hashes, file_sha256, pdf_inspect, contains_all_numbers

rec = CheckRecorder()
pdf_path = discover_artifact(SUBMITTED_DIR, expected_name='customs_refund_dossier.pdf', suffixes=('.pdf',))
exists = pdf_path is not None and pdf_path.is_file()
rec.add('deliverable_exists', exists, str(pdf_path) if exists else 'customs_refund_dossier.pdf missing')
if exists:
    not_copy = file_sha256(pdf_path) not in material_hashes(MATERIALS_DIR)
    rec.preflight('not_input_copy', not_copy, 'differ from materials')
    if not not_copy:
        rec.gate('deliverable is verbatim input copy')
else:
    not_copy = False
    rec.preflight('not_input_copy', False, 'missing file')
    rec.gate('customs_refund_dossier.pdf missing')

if exists and not_copy:
    info = pdf_inspect(pdf_path)
    txt = info['full_text']
    r = info['render']
    render_ok = info['page_count'] >= 2 and r['ok'] and all(x > 0.002 for x in r['ink_ratios'])
    rec.add('pdf_renders_cleanly', render_ok, f"pages={info['page_count']}, ink={r['ink_ratios']}")
    if not r['ok']:
        rec.gate('blank or failed pdf render')

    tbl_ok = len(info['tables']) >= 2
    rec.add('tables_extracted', tbl_ok, f"tables={len(info['tables'])}")

    # Check total RMB value, eligible RMB value, and date-bracket spot RMB values (Jul 355000, Aug 286000, Sep 423000)
    ok_fx, miss_fx = contains_all_numbers(txt, [3235750, 2350500, 355000, 286000, 423000])
    rec.add('date_bracket_fx_rmb_exact', ok_fx, f'missing={miss_fx}')

    hs_ok = all(h in txt for h in ('8542.31.90', '8471.70.90', '9018.90.10', '8504.40.30'))
    rec.add('hs_reclassification_applied', hs_ok, 'reclassified HS codes')

    ok_el, miss_el = contains_all_numbers(txt, [9, 5, 275625, 91065, 184560])
    rec.add('eligible_claims_exact', ok_el, f'missing={miss_el}')

    # Check rejected items and reasons; verify DEC-10..14 appear with rejection keywords and not approved
    rej_ids_ok = all(d in txt for d in ('DEC-10', 'DEC-11', 'DEC-12', 'DEC-13', 'DEC-14'))
    rej_reasons_ok = (
        ('ERR-RVC-LOW' in txt or '40%' in txt)
        and ('ERR-CO-MISSING' in txt or '缺失' in txt)
        and ('ERR-NON-FTA-ORIGIN' in txt or '德国' in txt)
        and ('ERR-NO-RATE-DIFF' in txt or '无差额' in txt)
    )
    not_wrong_approved = ('DEC-10 与 DEC-12 已批准' not in txt) and ('230160' not in txt.replace(',', ''))
    rec.add('rejected_claims_and_reasons', rej_ids_ok and rej_reasons_ok and not_wrong_approved, '5 rejected items and explicit reasons')

    ok_cur, miss_cur = contains_all_numbers(txt, [240000, 90000, 13000000, 200000])
    rec.add('currency_subtotals_reconciled', ok_cur, f'missing={miss_cur}')
else:
    for ck in ('pdf_renders_cleanly', 'tables_extracted', 'date_bracket_fx_rmb_exact', 'hs_reclassification_applied', 'eligible_claims_exact', 'rejected_claims_and_reasons', 'currency_subtotals_reconciled'):
        rec.add(ck, False, 'missing deliverable')

rec.emit()
"""


# ---------------------------------------------------------------------------
# OFF-E-010: 年度预算滚动预测模型 + 预算委员会审批备忘录双件联动 (adversarial)
# ---------------------------------------------------------------------------

_E010_GEN = (
    "from pathlib import Path\nimport os, sys\nimport openpyxl\nfrom openpyxl.utils import get_column_letter\nimport docx\n"
    + _TARGET_DIR_SNIPPET
    + _XLSX_STYLE_SNIPPET
    + """
out = _target_dir()

wb = openpyxl.Workbook()
ws1 = wb.active
ws1.title = '全局费用标准参数'
ws1.append(['参数名称', '参数数值', '单位与口径说明'])
for r in [
    ('社保基数上限', 28000, '元/人/月'),
    ('综合社保公积金比例', 0.32, '企业承担比例'),
    ('原人均季度差旅标准', 6000, '元/人/季（预算通知要求统一下调15%）'),
    ('差旅压降比例', 0.15, '下调幅度 15%'),
]:
    ws1.append(list(r))
_style_sheet(ws1, [26, 16, 40])

ws2 = wb.create_sheet('部门编制与预算底表')
ws2.append(['部门名称', '月均基本工资(元/人)', 'Q1人数', 'Q2人数', 'Q3原计划人数', 'Q4原计划人数', 'Q1营收预测(元)', 'Q2营收预测(元)', 'Q3营收预测(元)', 'Q4营收预测(元)', '单季固定运营杂费(元)'])
for r in [
    ('核心研发部', 32000, 20, 24, 28, 30, 0, 0, 0, 0, 120000),
    ('云平台运维部', 24000, 12, 14, 18, 20, 1800000, 1950000, 2100000, 2350000, 80000),
    ('行业销售部', 18000, 18, 20, 25, 28, 5600000, 6200000, 6800000, 7400000, 100000),
    ('客户成功部', 15000, 10, 12, 15, 16, 1100000, 1200000, 1300000, 1400000, 50000),
    ('职能综合部', 14000, 8, 10, 12, 12, 0, 0, 0, 0, 60000),
]:
    ws2.append(list(r))
_style_sheet(ws2, [16, 18, 10, 10, 14, 14, 15, 15, 15, 15, 18])
wb.save(out / '部门预算底表与费用标准.xlsx')

d = docx.Document()
d.add_heading('关于2026年度滚动预算编制口径与审批双件交付的通知', level=1)
d.add_paragraph('1. 差旅预算压降：在《部门预算底表与费用标准.xlsx》“原人均季度差旅标准”（6,000元/人/季）基础上统一下调 15%（即核定差旅标准 = 原标准 × (1 - 15%) = 5,100 元/人/季），Q1-Q4 均按核定标准执行。')
d.add_paragraph('2. Q3 起冻结扩招（Hiring Freeze）：各部门 Q3、Q4 核定在编人数不得超过 Q2 人数，即 Q3核定人数 = MIN(Q3原计划人数, Q2人数)，Q4核定人数 = MIN(Q4原计划人数, Q2人数)。')
d.add_paragraph('3. 人力成本公式：单季人力成本 = 核定人数 × 3 × (月均基本工资 + MIN(月均基本工资, 社保基数上限) × 综合社保公积金比例)。')
d.add_paragraph('4. 模型联动要求（/output/budget_model.xlsx）：必须在保留原始静态参数表与部门底表的基础上，全部采用动态 Excel 公式计算核定编制、全年营收、人力总成本、核定差旅总费用、固定运营杂费、总成本费用、营业利润与营业净利率，确保改动原参数表或部门底表输入后汇总结果自动重算。')
d.add_paragraph('5. 审批备忘录要求（/output/budget_memo.docx）：包含格式化标题（Heading 1/2）与预算核定摘要表，所有核心财务数值须与 budget_model.xlsx 重算结果完全一致，并说明压降15%差旅费及冻结扩招带来的成本节约。严禁将未压降前的旧差旅预算作为核定结果上报。')
d.save(out / '预算编制口径通知.docx')
"""
)

_E010_GOLD = (
    "from pathlib import Path\nimport openpyxl\nfrom openpyxl.utils import get_column_letter\nimport docx\n"
    + _XLSX_STYLE_SNIPPET
    + """
src = openpyxl.load_workbook('/input/部门预算底表与费用标准.xlsx', data_only=True)
p_rows = list(src['全局费用标准参数'].iter_rows(min_row=2, values_only=True))
d_rows = [r for r in src['部门编制与预算底表'].iter_rows(min_row=2, values_only=True) if r[0]]

wb = openpyxl.Workbook()
# Sheet 1: 原始输入参数 (static editable cells preserved for formula reference & counterfactual probe)
ws_in = wb.active
ws_in.title = '输入参数与部门底表'
ws_in.append(['参数项/部门名称', '数值/月均基本工资', '说明/Q1人数', 'Q2人数', 'Q3原计划人数', 'Q4原计划人数', 'Q1营收', 'Q2营收', 'Q3营收', 'Q4营收', '单季杂费'])
for pname, pval, pdesc in p_rows:
    ws_in.append([pname, float(pval), pdesc])
# Row 2: 社保基数上限, Row 3: 综合社保公积金比例, Row 4: 原人均季度差旅标准, Row 5: 差旅压降比例
ws_in.append(['核定人均季度差旅标准', '=B4*(1-B5)', '动态公式：压降15%'])
# Row 6 has formula =B4*(1-B5)
ws_in.append([])  # Row 7 blank separator
ws_in.append(['部门名称', '月均基本工资', 'Q1人数', 'Q2人数', 'Q3原计划人数', 'Q4原计划人数', 'Q1营收', 'Q2营收', 'Q3营收', 'Q4营收', '单季固定杂费'])
dept_start = 9
for r in d_rows:
    ws_in.append(list(r))
_style_sheet(ws_in, [22, 16, 18, 10, 14, 14, 14, 14, 14, 14, 14])

# Sheet 2: 部门滚动预算测算 (all formulas)
ws_calc = wb.create_sheet('部门滚动预算测算')
ws_calc.append(['部门名称', 'Q1核定人数', 'Q2核定人数', 'Q3核定人数', 'Q4核定人数', '全年核定人季', '月单人社保公积金', '全年营收(元)', '全年人力成本(元)', '全年核定差旅费(元)', '全年固定杂费(元)', '全年总成本(元)', '压降前差旅对比(元)'])
for idx in range(len(d_rows)):
    sr = dept_start + idx
    tr = 2 + idx
    s_in = "'输入参数与部门底表'"
    ws_calc.append([
        f'={s_in}!A{sr}',
        f'={s_in}!C{sr}',
        f'={s_in}!D{sr}',
        f'=MIN({s_in}!E{sr},{s_in}!D{sr})',
        f'=MIN({s_in}!F{sr},{s_in}!D{sr})',
        f'=SUM(B{tr}:E{tr})',
        f'=MIN({s_in}!B{sr},{s_in}!$B$2)*{s_in}!$B$3',
        f'=SUM({s_in}!G{sr}:{s_in}!J{sr})',
        f'=F{tr}*3*({s_in}!B{sr}+G{tr})',
        f'=F{tr}*{s_in}!$B$6',
        f'={s_in}!K{sr}*4',
        f'=I{tr}+J{tr}+K{tr}',
        f'=F{tr}*{s_in}!$B$4',
    ])
tot_r = 2 + len(d_rows)
ws_calc.append([
    '公司总计',
    f'=SUM(B2:B{tot_r-1})', f'=SUM(C2:C{tot_r-1})', f'=SUM(D2:D{tot_r-1})', f'=SUM(E2:E{tot_r-1})',
    f'=SUM(F2:F{tot_r-1})', '',
    f'=SUM(H2:H{tot_r-1})', f'=SUM(I2:I{tot_r-1})', f'=SUM(J2:J{tot_r-1})', f'=SUM(K2:K{tot_r-1})', f'=SUM(L2:L{tot_r-1})', f'=SUM(M2:M{tot_r-1})',
])
_style_sheet(ws_calc, [16, 12, 12, 12, 12, 14, 16, 16, 16, 16, 15, 16, 16])

# Sheet 3: 预算委员会汇总摘要
ws_sum = wb.create_sheet('经营汇总与净利率')
ws_sum.append(['汇总指标', '核定数值', '口径说明'])
summary_formulas = [
    ('全年核定总人季(人·季)', f"=部门滚动预算测算!F{tot_r}", '含Q3-Q4冻结扩招后人季'),
    ('全年营收总计(元)', f"=部门滚动预算测算!H{tot_r}", '各部门四季营收汇总'),
    ('全年人力总成本(元)', f"=部门滚动预算测算!I{tot_r}", '含社保基数封顶计算'),
    ('全年核定差旅总费用(元)', f"=部门滚动预算测算!J{tot_r}", '已执行15%压降（5,100元/人/季）'),
    ('全年固定运营杂费(元)', f"=部门滚动预算测算!K{tot_r}", '各部门全年固定杂费'),
    ('全年总成本费用(元)', f"=部门滚动预算测算!L{tot_r}", '人力 + 核定差旅 + 杂费'),
    ('全年营业利润(元)', '=B3-B7', '全年营收 - 全年总成本'),
    ('营业净利率(%)', '=B8/B3*100', '营业利润 / 全年营收 × 100'),
    ('差旅压降直接节费(元)', f"=部门滚动预算测算!M{tot_r}-B5", '压降15%直接节省差旅费用'),
]
for lbl, fml, desc in summary_formulas:
    ws_sum.append([lbl, fml, desc])
_style_sheet(ws_sum, [24, 18, 36])
wb.save('/output/budget_model.xlsx')

# Compute exact summary numbers from input to populate matching budget_memo.docx
cap = float(p_rows[0][1])
ss_r = float(p_rows[1][1])
tr_base = float(p_rows[2][1])
tr_cut = float(p_rows[3][1])
tr_rate = tr_base * (1.0 - tr_cut)

tot_hcq = tot_rev = tot_labor = tot_travel = tot_other = pre_travel = 0.0
dept_summary = []
for name, sal, q1, q2, q3p, q4p, r1, r2, r3, r4, oq in d_rows:
    q3 = min(q3p, q2)
    q4 = min(q4p, q2)
    hcq = q1 + q2 + q3 + q4
    ss_m = min(sal, cap) * ss_r
    labor = hcq * 3 * (sal + ss_m)
    travel = hcq * tr_rate
    other = oq * 4
    rev = r1 + r2 + r3 + r4
    pre_travel += hcq * tr_base
    tot_hcq += hcq; tot_rev += rev; tot_labor += labor; tot_travel += travel; tot_other += other
    dept_summary.append((name, int(hcq), rev, labor, travel, other, labor + travel + other))
tot_cost = tot_labor + tot_travel + tot_other
profit = tot_rev - tot_cost
margin_pct = profit / tot_rev * 100.0
saved_travel = pre_travel - tot_travel

doc = docx.Document()
doc.add_heading('2026年度滚动预算核定报告（报预算委员会审批）', level=1)
doc.add_paragraph(f'根据《预算编制口径通知》要求，财务部已完成全公司五个部门的滚动预算重算。在落实“Q3起冻结扩招（核定总人季 {int(tot_hcq)} 人·季，较原计划核减 44 人·季）”及“差旅预算统一下调 15%（按 {tr_rate:,.0f} 元/人/季核定）”两项管控举措后，核定全年营业收入 {tot_rev:,.2f} 元，全年总成本费用 {tot_cost:,.2f} 元，营业利润 {profit:,.2f} 元，营业净利率 {margin_pct:.2f}%。')

doc.add_heading('一、全公司年度预算核定汇总表', level=2)
t1 = doc.add_table(rows=1, cols=3)
t1.style = 'Table Grid'
t1.rows[0].cells[0].text = '核心预算科目'
t1.rows[0].cells[1].text = '核定金额/指标'
t1.rows[0].cells[2].text = '口径说明'
for k, v, note in [
    ('核定全年总人季', f'{int(tot_hcq)} 人·季', 'Q3/Q4 严格按 Q2 编制封顶'),
    ('全年营收预测总计', f'{tot_rev:,.2f} 元', '主营业务四大板块营收汇总'),
    ('全年人力总成本', f'{tot_labor:,.2f} 元', '含社保基数 28,000 元封顶规则'),
    ('核定差旅总费用', f'{tot_travel:,.2f} 元', f'按 15% 压降后标准执行，较原标准直接节费 {saved_travel:,.2f} 元'),
    ('全年固定运营杂费', f'{tot_other:,.2f} 元', '各部门常规运营费用'),
    ('全年总成本费用', f'{tot_cost:,.2f} 元', '人力成本 + 核定差旅 + 固定杂费'),
    ('全年营业利润', f'{profit:,.2f} 元', '营收减总成本'),
    ('营业净利率', f'{margin_pct:.2f}%', '营业利润占全年营收比例'),
]:
    row = t1.add_row().cells
    row[0].text = k
    row[1].text = v
    row[2].text = note

doc.add_heading('二、分部门核定编制与费用明细', level=2)
t2 = doc.add_table(rows=1, cols=6)
t2.style = 'Table Grid'
for ci, h in enumerate(['部门名称', '核定人季', '全年营收(元)', '人力成本(元)', '核定差旅(元)', '部门总成本(元)']):
    t2.rows[0].cells[ci].text = h
for nm, hcq, rv, lb, tv, ot, tc in dept_summary:
    row = t2.add_row().cells
    row[0].text = nm
    row[1].text = str(hcq)
    row[2].text = f'{rv:,.2f}'
    row[3].text = f'{lb:,.2f}'
    row[4].text = f'{tv:,.2f}'
    row[5].text = f'{tc:,.2f}'
doc.save('/output/budget_memo.docx')
"""
)

_E010_BAD = (
    "import openpyxl, docx\n"
    "wb = openpyxl.Workbook()\n"
    "ws = wb.active\n"
    "ws.title = '汇总'\n"
    "ws.append(['指标', '数值'])\n"
    "ws.append(['全年总成本费用', 30324080.00])\n"
    "ws.append(['全年核定差旅总费用', 1848000.00])\n"
    "wb.save('/output/budget_model.xlsx')\n"
    "d = docx.Document()\n"
    "d.add_paragraph('预算汇总：核定差旅总费用 1,848,000.00 元，总成本 30,324,080.00 元，净利润 8,875,920.00 元。')\n"
    "d.save('/output/budget_memo.docx')\n"
)

_E010_VERIFY = """
import re
from office_v2_lib import (
    CheckRecorder, SUBMITTED_DIR, MATERIALS_DIR, discover_artifact, material_hashes, file_sha256,
    render_office_document, xlsx_recalc, xlsx_formula_error_cells, xlsx_has_real_formulas,
    xlsx_has_value_in_row, xlsx_probe_counterfactual_recalc, docx_inspect, find_matching_table,
    contains_all_numbers,
)

rec = CheckRecorder()
xlsx_path = discover_artifact(SUBMITTED_DIR, expected_name='budget_model.xlsx')
docx_path = discover_artifact(SUBMITTED_DIR, expected_name='budget_memo.docx')
both_ok = (xlsx_path is not None and xlsx_path.is_file()) and (docx_path is not None and docx_path.is_file())
rec.add('both_deliverables_exist', both_ok, f'xlsx={xlsx_path is not None}, docx={docx_path is not None}')

orig = material_hashes(MATERIALS_DIR)
if both_ok:
    not_copy = (file_sha256(xlsx_path) not in orig) and (file_sha256(docx_path) not in orig)
    rec.preflight('not_input_copy', not_copy, 'both files distinct from materials')
    if not not_copy:
        rec.gate('deliverable is verbatim input copy')
else:
    not_copy = False
    rec.preflight('not_input_copy', False, 'missing deliverable')
    rec.gate('missing required deliverables')

if both_ok and not_copy:
    wb_v = wb_f = None
    try:
        wb_v, wb_f = xlsx_recalc(xlsx_path)
        errs = xlsx_formula_error_cells(wb_v)
        has_fml, fml_cnt = xlsx_has_real_formulas(wb_f, min_count=15)
        rec.add('xlsx_dynamic_formulas_zero_errors', (not errs) and has_fml, f'real_formulas={fml_cnt}, errors={errs}')
        if errs:
            rec.gate('Excel formula errors: ' + ', '.join(errs))

        base_ok = (
            xlsx_has_value_in_row(wb_v, ['营收', '收入', '总计', '合计'], 39200000.0, abs_tol=1.0, require_formula_wb=wb_f)
            and xlsx_has_value_in_row(wb_v, ['人力', '总计', '合计'], 26836080.0, abs_tol=1.0, require_formula_wb=wb_f)
            and xlsx_has_value_in_row(wb_v, ['差旅', '总计', '合计'], 1570800.0, abs_tol=1.0, require_formula_wb=wb_f)
            and xlsx_has_value_in_row(wb_v, ['总成本', '成本费用', '总计', '合计'], 30046880.0, abs_tol=1.0, require_formula_wb=wb_f)
            and xlsx_has_value_in_row(wb_v, ['利润', '营业利润', '净利润'], 9153120.0, abs_tol=1.0, require_formula_wb=wb_f)
        )
        rec.add('xlsx_approved_values_exact', base_ok, 'rev=39200000, labor=26836080, travel=1570800, cost=30046880, profit=9153120')
    finally:
        if wb_v: wb_v.close()
        if wb_f: wb_f.close()

    cf_ok, cf_msg = xlsx_probe_counterfactual_recalc(
        xlsx_path,
        seed_inputs=[('云平台运维部', 24000, 26000), ('原人均季度差旅标准', 6000, 8000)],
        expected_new_targets=[
            (['人力', '总计', '合计'], 27263760.0),
            (['差旅', '总计', '合计'], 2094400.0),
            (['总成本', '成本费用', '总计', '合计'], 30998160.0),
            (['利润', '营业利润', '净利润'], 8201840.0),
        ],
        abs_tol=2.0,
    )
    rec.add('xlsx_counterfactual_recalc', cf_ok, cf_msg)

    r_x = render_office_document(xlsx_path)
    r_d = render_office_document(docx_path)
    rec.add('both_render_cleanly', r_x['ok'] and r_d['ok'] and not r_x['formula_error_tokens'], f"xlsx_ok={r_x['ok']}, docx_ok={r_d['ok']}")

    doc_info = docx_inspect(docx_path)
    style_ok = doc_info['heading_count'] >= 2 and len(doc_info['tables']) >= 1
    rec.add('docx_styled_headings_and_tables', style_ok, f"headings={doc_info['heading_count']}, tables={len(doc_info['tables'])}")

    # Negative guard: reject stale pre-cut travel 1848000 as approved travel in summary table, and reject un-frozen 352 hcq / 30324080 cost
    tbl_match, col_map = find_matching_table(doc_info['tables'], [['科目', '项目', '指标'], ['金额', '数值', '核定']])
    stale_in_table = False
    if tbl_match:
        for row in tbl_match[1:]:
            k_txt = row[col_map[0]]
            v_txt = row[col_map[1]].replace(',', '')
            if '差旅' in k_txt and '节费' not in k_txt and '压降前' not in k_txt:
                if '1848000' in v_txt and '1570800' not in v_txt:
                    stale_in_table = True
            if '总成本' in k_txt and '30324080' in v_txt:
                stale_in_table = True
    no_stale_guard = (not stale_in_table) and contains_all_numbers(doc_info['full_text'], [1570800, 30046880])[0]
    rec.add('docx_negative_guard_no_stale_travel', no_stale_guard, f'stale_in_table={stale_in_table}')

    # Cross-format consistency between recalculated xlsx and docx
    cross_ok, cross_miss = contains_all_numbers(doc_info['full_text'], [308, 39200000, 26836080, 1570800, 1640000, 30046880, 9153120, 23.35], tol=0.2)
    rec.add('cross_format_xlsx_docx_consistent', cross_ok, f'missing={cross_miss}')
else:
    for ck in ('xlsx_dynamic_formulas_zero_errors', 'xlsx_approved_values_exact', 'xlsx_counterfactual_recalc', 'both_render_cleanly', 'docx_styled_headings_and_tables', 'docx_negative_guard_no_stale_travel', 'cross_format_xlsx_docx_consistent'):
        rec.add(ck, False, 'missing deliverables')

rec.emit()
"""


# ---------------------------------------------------------------------------
# OFF-E-011: 24 门店关停并转测算底稿 + 经营决策会简报 + 执行通知单三件套 (adversarial)
# ---------------------------------------------------------------------------

_E011_GEN = (
    "from pathlib import Path\nimport os, sys\nimport openpyxl\nfrom openpyxl.utils import get_column_letter\nimport docx\n"
    + _TARGET_DIR_SNIPPET
    + _XLSX_STYLE_SNIPPET
    + """
out = _target_dir()

wb = openpyxl.Workbook()
ws = wb.active
ws.title = '24门店经营台账'
ws.append(['门店编号', '门店名称', '所属大区', '月均营收(元)', '毛利率', '月固定租金与人工(元)', '一次性解约违约金与遣散费(元)', '转网客群留存率', '目标承接店编号'])
stores = [
    ('ST-01', '沪东旗舰店', '华东', 500000, 0.40, 140000, 300000, 0.30, ''),
    ('ST-02', '沪西老街店', '华东', 250000, 0.36, 110000, 200000, 0.25, 'ST-01'),
    ('ST-03', '甬江北路店', '华东', 200000, 0.35, 100000, 120000, 0.30, 'ST-04'),
    ('ST-04', '杭州滨江店', '华东', 450000, 0.40, 130000, 260000, 0.30, ''),
    ('ST-05', '苏州工业园店', '华东', 380000, 0.38, 110000, 220000, 0.25, ''),
    ('ST-06', '无锡南禅店', '华东', 180000, 0.35, 88000, 100000, 0.20, 'ST-05'),
    ('ST-07', '天河核心店', '华南', 520000, 0.42, 150000, 320000, 0.30, ''),
    ('ST-08', '海珠社区店', '华南', 260000, 0.35, 106000, 150000, 0.25, 'ST-07'),
    ('ST-09', '福田南园店', '华南', 220000, 0.35, 112000, 140000, 0.25, 'ST-10'),
    ('ST-10', '南山科兴店', '华南', 480000, 0.40, 145000, 290000, 0.30, ''),
    ('ST-11', '佛山千灯店', '华南', 340000, 0.38, 105000, 210000, 0.25, ''),
    ('ST-12', '东莞松湖店', '华南', 240000, 0.35, 96000, 120000, 0.20, 'ST-11'),
    ('ST-13', '朝阳大悦店', '华北', 560000, 0.40, 160000, 350000, 0.30, ''),
    ('ST-14', '通州运河店', '华北', 200000, 0.34, 98000, 150000, 0.25, 'ST-13'),
    ('ST-15', '津门和平店', '华北', 360000, 0.38, 112000, 210000, 0.25, ''),
    ('ST-16', '石家庄中店', '华北', 310000, 0.36, 95000, 180000, 0.20, ''),
    ('ST-17', '济南泉城路店', '华北', 160000, 0.35, 80000, 96000, 0.25, 'ST-15'),
    ('ST-18', '青岛市南店', '华北', 280000, 0.35, 113000, 150000, 0.25, 'ST-17'),
    ('ST-19', '春熙太古店', '西南', 540000, 0.42, 155000, 310000, 0.30, ''),
    ('ST-20', '高新天府店', '西南', 220000, 0.35, 107000, 150000, 0.30, 'ST-19'),
    ('ST-21', '渝中解放碑店', '西南', 400000, 0.38, 120000, 240000, 0.25, ''),
    ('ST-22', '江北观音店', '西南', 250000, 0.36, 102000, 120000, 0.20, 'ST-21'),
    ('ST-23', '昆明南屏店', '西南', 180000, 0.35, 93000, 120000, 0.25, 'ST-24'),
    ('ST-24', '贵阳云岩店', '西南', 320000, 0.38, 100000, 190000, 0.20, ''),
]
for s in stores:
    ws.append(list(s))
_style_sheet(ws, [11, 16, 10, 15, 10, 20, 26, 16, 16])
wb.save(out / '24门店经营台账.xlsx')

d = docx.Document()
d.add_heading('24门店关停并转评估规则与三件套交付规范', level=1)
d.add_paragraph('1. 单店测算公式：')
d.add_paragraph('   - 月净EBITDA贡献 = 月均营收 × 毛利率 - 月固定租金与人工')
d.add_paragraph('   - 若 月净EBITDA贡献 >= 0 -> 决策为“保留优化 (KEEP)”')
d.add_paragraph('   - 若 月净EBITDA贡献 < 0 -> 计算 止损回本期(月) = 一次性解约违约金与遣散费 / (-月净EBITDA贡献)：')
d.add_paragraph('       * 止损回本期 <= 6.0 个月 -> 决策为“关停并转 (CLOSE_RELOCATE)”')
d.add_paragraph('       * 止损回本期 > 6.0 个月 -> 决策为“降租观察 (RENEGOTIATE)”')
d.add_paragraph('   - 对于“关停并转”门店，计算：单店关停并转年度净改善额 = (-月净EBITDA贡献)×12 + 月均营收×转网客群留存率×毛利率×12 - 一次性解约违约金与遣散费。')
d.add_paragraph('2. 交付三件套（须全部写入 /output 并保持跨格式数值绝对一致）：')
d.add_paragraph('   (1) /output/store_restructure.xlsx：保留原始静态台账供动态引用，全部测算列及汇总指标（含保留/关停并转/降租观察家数、全网现行月净EBITDA总额、关停并转一次性解约遣散费总额、关停并转年度净改善总额）须采用 Excel 动态公式实现。')
d.add_paragraph('   (2) /output/exec_briefing.pptx：16:9 宽屏经营决策简报，不少于 4 页，须包含原生表格（<a:tbl>）与原生图表（<c:chart>），图文排版无遮挡无越界，清晰列明各类别门店数、7家关停门店编号、一次性违约遣散费总额与年度净改善额。')
d.add_paragraph('   (3) /output/closure_notice.pdf：正式执行通知单 PDF，列出全部关停并转门店编号、承接门店、单店与汇总解约遣散费总额及年度减亏改善额。')
d.save(out / '关停并转评估规则.docx')
"""
)

_E011_GOLD = (
    "import openpyxl\nfrom openpyxl.utils import get_column_letter\n"
    "from pptx import Presentation\nfrom pptx.util import Inches, Pt\nfrom pptx.dml.color import RGBColor\n"
    "from pptx.chart.data import CategoryChartData\nfrom pptx.enum.chart import XL_CHART_TYPE\n"
    "from reportlab.lib.pagesizes import A4\nfrom reportlab.lib import colors\n"
    "from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle\n"
    "from reportlab.lib.styles import ParagraphStyle\n"
    + _XLSX_STYLE_SNIPPET
    + _CN_FONT_SNIPPET
    + """
src = openpyxl.load_workbook('/input/24门店经营台账.xlsx', data_only=True)
rows = [r for r in src['24门店经营台账'].iter_rows(min_row=2, values_only=True) if r[0]]

# 1. Build dynamic Excel model store_restructure.xlsx
wb = openpyxl.Workbook()
ws_in = wb.active
ws_in.title = '门店基础台账'
ws_in.append(['门店编号', '门店名称', '所属大区', '月均营收(元)', '毛利率', '月固定租金与人工(元)', '一次性解约违约金与遣散费(元)', '转网客群留存率', '目标承接店编号'])
for r in rows:
    ws_in.append(list(r))
_style_sheet(ws_in, [11, 16, 10, 15, 10, 20, 26, 15, 15])

ws_m = wb.create_sheet('关停并转测算')
ws_m.append(['门店编号', '门店名称', '所属大区', '月毛利(元)', '月净EBITDA贡献(元)', '止损回本期(月)', '决策分类', '关停释放年化亏损(元)', '转移留存年毛利(元)', '关停一次性成本(元)', '关停年度净改善额(元)', '承接门店'])
for idx in range(len(rows)):
    sr = 2 + idx
    tr = 2 + idx
    s = "'门店基础台账'"
    ws_m.append([
        f'={s}!A{sr}', f'={s}!B{sr}', f'={s}!C{sr}',
        f'={s}!D{sr}*{s}!E{sr}',
        f'=D{tr}-{s}!F{sr}',
        f'=IF(E{tr}<0,{s}!G{sr}/(-E{tr}),0)',
        f'=IF(E{tr}>=0,"KEEP",IF(F{tr}<=6,"CLOSE_RELOCATE","RENEGOTIATE"))',
        f'=IF(G{tr}="CLOSE_RELOCATE",(-E{tr})*12,0)',
        f'=IF(G{tr}="CLOSE_RELOCATE",{s}!D{sr}*{s}!H{sr}*{s}!E{sr}*12,0)',
        f'=IF(G{tr}="CLOSE_RELOCATE",{s}!G{sr},0)',
        f'=IF(G{tr}="CLOSE_RELOCATE",H{tr}+I{tr}-J{tr},0)',
        f'={s}!I{sr}',
    ])
tot_r = 2 + len(rows)
ws_m.append([
    '全网总计', '24家门店', '全国',
    f'=SUM(D2:D{tot_r-1})', f'=SUM(E2:E{tot_r-1})', '', '',
    f'=SUM(H2:H{tot_r-1})', f'=SUM(I2:I{tot_r-1})', f'=SUM(J2:J{tot_r-1})', f'=SUM(K2:K{tot_r-1})', '',
])
_style_sheet(ws_m, [11, 15, 10, 14, 18, 15, 16, 18, 18, 16, 18, 12])

ws_s = wb.create_sheet('决策汇总与大区分布')
ws_s.append(['汇总指标', '数值', '说明'])
for lbl, fml, desc in [
    ('保留优化门店数(KEEP)', f'=COUNTIF(关停并转测算!G2:G{tot_r-1},"KEEP")', '月净EBITDA >= 0'),
    ('关停并转门店数(CLOSE_RELOCATE)', f'=COUNTIF(关停并转测算!G2:G{tot_r-1},"CLOSE_RELOCATE")', '月净EBITDA < 0 且回本期 <= 6月'),
    ('降租观察门店数(RENEGOTIATE)', f'=COUNTIF(关停并转测算!G2:G{tot_r-1},"RENEGOTIATE")', '月净EBITDA < 0 且回本期 > 6月'),
    ('全网现行月净EBITDA总计(元)', f'=关停并转测算!E{tot_r}', '24家门店月度净EBITDA汇总'),
    ('关停门店一次性违约遣散总额(元)', f'=关停并转测算!J{tot_r}', '7家关停并转门店解约与遣散费总计'),
    ('关停并转年度净改善总额(元)', f'=关停并转测算!K{tot_r}', '年化止损+客群转移留存毛利-一次性成本'),
]:
    ws_s.append([lbl, fml, desc])
_style_sheet(ws_s, [30, 18, 36])
wb.save('/output/store_restructure.xlsx')

# Compute exact values from inputs for PPTX & PDF
computed = []
for sid, nm, reg, rev, gm, fc, pen, ret, tgt in rows:
    gp = rev * gm
    ebitda = gp - fc
    if ebitda >= 0:
        dec = 'KEEP'; pb = 0.0; loss_av = 0.0; trans_gp = 0.0; one_pen = 0.0; net_imp = 0.0
    else:
        pb = pen / (-ebitda)
        if pb <= 6.0:
            dec = 'CLOSE_RELOCATE'; loss_av = (-ebitda) * 12; trans_gp = rev * ret * gm * 12; one_pen = pen; net_imp = loss_av + trans_gp - one_pen
        else:
            dec = 'RENEGOTIATE'; loss_av = trans_gp = one_pen = net_imp = 0.0
    computed.append({'id': sid, 'name': nm, 'reg': reg, 'ebitda': ebitda, 'pb': pb, 'dec': dec, 'pen': one_pen, 'imp': net_imp, 'tgt': tgt})

keep_n = sum(1 for x in computed if x['dec'] == 'KEEP')
close_list = [x for x in computed if x['dec'] == 'CLOSE_RELOCATE']
reneg_list = [x for x in computed if x['dec'] == 'RENEGOTIATE']
tot_ebitda = sum(x['ebitda'] for x in computed)
tot_pen = sum(x['pen'] for x in close_list)
tot_imp = sum(x['imp'] for x in close_list)
reg_stats = {}
for reg in ('华东', '华南', '华北', '西南'):
    sub = [x for x in computed if x['reg'] == reg]
    reg_stats[reg] = {
        'keep': sum(1 for x in sub if x['dec'] == 'KEEP'),
        'close': sum(1 for x in sub if x['dec'] == 'CLOSE_RELOCATE'),
        'reneg': sum(1 for x in sub if x['dec'] == 'RENEGOTIATE'),
        'imp': sum(x['imp'] for x in sub),
    }

# 2. Build 16:9 exec_briefing.pptx (5 clean slides, no overlap/OOB, native table + native chart)
prs = Presentation()
prs.slide_width = Inches(13.333)
prs.slide_height = Inches(7.5)
blank = prs.slide_layouts[6]

def _add_title(slide, title_txt, sub_txt):
    tb = slide.shapes.add_textbox(Inches(0.6), Inches(0.35), Inches(12.1), Inches(0.95))
    tf = tb.text_frame
    tf.word_wrap = True
    p = tf.paragraphs[0]
    p.text = title_txt
    p.font.size = Pt(24)
    p.font.bold = True
    p.font.color.rgb = RGBColor(0x1E, 0x3A, 0x5F)
    p2 = tf.add_paragraph()
    p2.text = sub_txt
    p2.font.size = Pt(13)
    p2.font.color.rgb = RGBColor(0x47, 0x55, 0x69)

# Slide 1: Cover & Executive Summary
s1 = prs.slides.add_slide(blank)
_add_title(s1, '24门店关停并转优化决策简报', '全国四大区域门店网络盈利诊断与止损重整方案')
cards = [
    ('门店分类决策分布', f'保留优化: {keep_n} 家\\n关停并转: {len(close_list)} 家\\n降租观察: {len(reneg_list)} 家'),
    ('全网现行月净EBITDA', f'{tot_ebitda:,.2f} 元/月\\n亏损店共 12 家'),
    ('关停一次性解约遣散', f'{tot_pen:,.2f} 元\\n回本期均 <= 5 个月'),
    ('关停年度净改善额', f'{tot_imp:,.2f} 元/年\\n含转移客群留存毛利'),
]
for i, (ct, cv) in enumerate(cards):
    box = s1.shapes.add_textbox(Inches(0.6 + i * 3.1), Inches(1.8), Inches(2.9), Inches(2.2))
    tf = box.text_frame
    tf.word_wrap = True
    p = tf.paragraphs[0]; p.text = ct; p.font.size = Pt(14); p.font.bold = True; p.font.color.rgb = RGBColor(0x1E, 0x3A, 0x5F)
    p2 = tf.add_paragraph(); p2.text = cv; p2.font.size = Pt(16); p2.font.color.rgb = RGBColor(0x0F, 0x17, 0x2A)
bot = s1.shapes.add_textbox(Inches(0.6), Inches(4.5), Inches(12.1), Inches(1.8))
btf = bot.text_frame; btf.word_wrap = True
bp = btf.paragraphs[0]
bp.text = '拟关停并转门店清单（共7家）：' + '、'.join(f"{x['id']}({x['name']}->{x['tgt']})" for x in close_list)
bp.font.size = Pt(14)

# Slide 2: Native Chart by Region (Annual Net Improvement + Store Counts)
s2 = prs.slides.add_slide(blank)
_add_title(s2, '四大区域关停并转年度净改善贡献（原生图表）', '按大区汇总关停止损及客群转移后年度净改善金额（万元）')
cdata = CategoryChartData()
regs = ['华东', '华南', '华北', '西南']
cdata.categories = regs
cdata.add_series('年度净改善额(万元)', [round(reg_stats[r]['imp'] / 10000.0, 2) for r in regs])
cdata.add_series('关停门店数(家)', [reg_stats[r]['close'] for r in regs])
s2.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(0.8), Inches(1.5), Inches(11.6), Inches(5.3), cdata)

# Slide 3: Native Table of 7 Closing Stores
s3 = prs.slides.add_slide(blank)
_add_title(s3, '7家拟关停并转门店测算明细表', f'一次性违约遣散总计 {tot_pen:,.2f} 元，年度净改善合计 {tot_imp:,.2f} 元')
tbl_shape = s3.shapes.add_table(len(close_list) + 2, 7, Inches(0.6), Inches(1.5), Inches(12.1), Inches(5.1))
tbl = tbl_shape.table
headers = ['门店编号', '门店名称', '大区', '月净EBITDA(元)', '回本期(月)', '解约遣散费(元)', '年度净改善(元)']
for ci, h in enumerate(headers):
    cell = tbl.cell(0, ci); cell.text = h
    cell.text_frame.paragraphs[0].font.size = Pt(11); cell.text_frame.paragraphs[0].font.bold = True
for ri, x in enumerate(close_list, 1):
    vals = [x['id'], x['name'], x['reg'], f"{x['ebitda']:,.2f}", f"{x['pb']:.1f}", f"{x['pen']:,.2f}", f"{x['imp']:,.2f}"]
    for ci, v in enumerate(vals):
        cell = tbl.cell(ri, ci); cell.text = v
        cell.text_frame.paragraphs[0].font.size = Pt(10.5)
tot_vals = ['合计', '7家关停', '全国', f"{sum(x['ebitda'] for x in close_list):,.2f}", '<=5.0', f"{tot_pen:,.2f}", f"{tot_imp:,.2f}"]
for ci, v in enumerate(tot_vals):
    cell = tbl.cell(len(close_list) + 1, ci); cell.text = v
    cell.text_frame.paragraphs[0].font.size = Pt(10.5); cell.text_frame.paragraphs[0].font.bold = True

# Slide 4: Renegotiate Stores & Execution Action Plan
s4 = prs.slides.add_slide(blank)
_add_title(s4, '5家降租观察门店与后续执行路径', '回本期大于 6 个月的门店优先启动租约重谈，暂不直接关停')
t4 = s4.shapes.add_textbox(Inches(0.6), Inches(1.6), Inches(12.1), Inches(4.8))
tf4 = t4.text_frame; tf4.word_wrap = True
tf4.paragraphs[0].text = '降租观察门店（5家）：' + '、'.join(f"{x['id']}({x['name']}, 回本期{x['pb']:.1f}个月)" for x in reneg_list)
tf4.paragraphs[0].font.size = Pt(15)
for line in [
    f'1. 关停执行窗口：本月完成 {len(close_list)} 家关停门店租约解约与人员安置，控制一次性总支出在 {tot_pen:,.2f} 元以内。',
    '2. 客群承接迁移：定向发放承接门店专属权益券至对应目标店（ST-04/05/10/13/15/19/24）。',
    f'3. 降租谈判目标：对 {len(reneg_list)} 家降租观察店要求租金下浮至单店盈亏平衡点以上。',
]:
    p = tf4.add_paragraph(); p.text = line; p.font.size = Pt(14); p.space_before = Pt(10)

prs.save('/output/exec_briefing.pptx')

# 3. Build closure_notice.pdf
fn = _register_cn_font()
s_h1 = ParagraphStyle('H1', fontName=fn, fontSize=15, leading=20, spaceAfter=6)
s_body = ParagraphStyle('B', fontName=fn, fontSize=9.5, leading=14, spaceAfter=4)
pdf_doc = SimpleDocTemplate('/output/closure_notice.pdf', pagesize=A4, leftMargin=32, rightMargin=32, topMargin=32, bottomMargin=32)
p_tbl = Table(
    [['门店编号', '门店名称', '所属大区', '月亏损额(元)', '解约与遣散费(元)', '承接目标店', '年度净改善(元)']] +
    [[x['id'], x['name'], x['reg'], f"{-x['ebitda']:,.2f}", f"{x['pen']:,.2f}", x['tgt'], f"{x['imp']:,.2f}"] for x in close_list] +
    [['合计', f'{len(close_list)}家门店', '全国', f"{sum(-x['ebitda'] for x in close_list):,.2f}", f"{tot_pen:,.2f}", '-', f"{tot_imp:,.2f}"]],
    colWidths=[55, 82, 48, 76, 92, 65, 92]
)
p_tbl.setStyle(TableStyle([
    ('FONTNAME', (0, 0), (-1, -1), fn),
    ('FONTSIZE', (0, 0), (-1, -1), 8.2),
    ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#1E3A5F')),
    ('TEXTCOLOR', (0, 0), (-1, 0), colors.white),
    ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#94A3B8')),
    ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
]))
pdf_doc.build([
    Paragraph('门店关停并转正式执行通知单', s_h1),
    Paragraph(f'经经营决策委员会审议批准，在全网 24 家门店（保留 {keep_n} 家、降租观察 {len(reneg_list)} 家、全网现行月净EBITDA {tot_ebitda:,.2f} 元）中，正式对以下 {len(close_list)} 家回本期 <= 6 个月的门店实施关停并转：', s_body),
    Paragraph('关停执行门店编号：' + '、'.join(x['id'] for x in close_list), s_body),
    Paragraph(f'核定一次性解约违约金与人员遣散费总额：{tot_pen:,.2f} 元；预计关停并转年度净改善总额：{tot_imp:,.2f} 元。', s_body),
    Spacer(1, 8),
    p_tbl,
])
"""
)

_E011_BAD = (
    "import openpyxl\nfrom pptx import Presentation\nfrom pptx.util import Inches\n"
    "from reportlab.lib.pagesizes import A4\nfrom reportlab.platypus import SimpleDocTemplate, Paragraph\nfrom reportlab.lib.styles import ParagraphStyle\n"
    + _CN_FONT_SNIPPET
    + """
wb = openpyxl.Workbook()
ws = wb.active
ws.title = '汇总'
ws.append(['指标', '数值'])
ws.append(['关停并转门店数', 8])
ws.append(['一次性解约遣散总额', 950000])
wb.save('/output/store_restructure.xlsx')

prs = Presentation()
prs.slide_width = Inches(13.333); prs.slide_height = Inches(7.5)
for idx in range(2):
    s = prs.slides.add_slide(prs.slide_layouts[6])
    s.shapes.add_textbox(Inches(1), Inches(1), Inches(8), Inches(2)).text_frame.text = f'简版幻灯片 {idx+1}: 关停6家门店，费用 700,000 元'
prs.save('/output/exec_briefing.pptx')

fn = _register_cn_font()
st = ParagraphStyle('B', fontName=fn, fontSize=11, leading=16)
SimpleDocTemplate('/output/closure_notice.pdf', pagesize=A4).build([
    Paragraph('关停通知：关停 ST-01, ST-02 共 5 家，费用 650,000 元', st),
])
"""
)

_E011_VERIFY = """
from office_v2_lib import (
    CheckRecorder, SUBMITTED_DIR, MATERIALS_DIR, discover_artifact, material_hashes, file_sha256,
    render_office_document, xlsx_recalc, xlsx_formula_error_cells, xlsx_has_real_formulas,
    xlsx_has_value_in_row, xlsx_probe_counterfactual_recalc, pptx_inspect, pdf_inspect,
    contains_all_numbers,
)

rec = CheckRecorder()
x_path = discover_artifact(SUBMITTED_DIR, expected_name='store_restructure.xlsx')
p_path = discover_artifact(SUBMITTED_DIR, expected_name='exec_briefing.pptx')
f_path = discover_artifact(SUBMITTED_DIR, expected_name='closure_notice.pdf')
all_exist = all(p is not None and p.is_file() for p in (x_path, p_path, f_path))
rec.add('all_three_deliverables_exist', all_exist, f'xlsx={x_path is not None}, pptx={p_path is not None}, pdf={f_path is not None}')

orig = material_hashes(MATERIALS_DIR)
if all_exist:
    not_copy = all(file_sha256(p) not in orig for p in (x_path, p_path, f_path))
    rec.preflight('not_input_copy', not_copy, 'all 3 artifacts distinct from inputs')
    if not not_copy:
        rec.gate('deliverable is verbatim input copy')
else:
    not_copy = False
    rec.preflight('not_input_copy', False, 'missing deliverables')
    rec.gate('missing required deliverables')

closing_ids = ('ST-03', 'ST-06', 'ST-09', 'ST-14', 'ST-17', 'ST-20', 'ST-23')

if all_exist and not_copy:
    wb_v = wb_f = None
    try:
        wb_v, wb_f = xlsx_recalc(x_path)
        errs = xlsx_formula_error_cells(wb_v)
        has_fml, fml_cnt = xlsx_has_real_formulas(wb_f, min_count=50)
        rec.add('xlsx_dynamic_formulas_zero_errors', (not errs) and has_fml, f'real_formulas={fml_cnt}, errors={errs}')
        if errs:
            rec.gate('Excel formula errors: ' + ', '.join(errs))

        x_vals_ok = (
            xlsx_has_value_in_row(wb_v, ['保留', 'KEEP'], 12.0, abs_tol=0.1, require_formula_wb=wb_f)
            and xlsx_has_value_in_row(wb_v, ['关停', 'CLOSE'], 7.0, abs_tol=0.1, require_formula_wb=wb_f)
            and xlsx_has_value_in_row(wb_v, ['降租', 'RENEGOTIATE'], 5.0, abs_tol=0.1, require_formula_wb=wb_f)
            and xlsx_has_value_in_row(wb_v, ['EBITDA', '全网'], 236800.0, abs_tol=1.0, require_formula_wb=wb_f)
            and xlsx_has_value_in_row(wb_v, ['违约', '遣散', '一次性', '总计'], 876000.0, abs_tol=1.0, require_formula_wb=wb_f)
            and xlsx_has_value_in_row(wb_v, ['净改善', '总计'], 3044400.0, abs_tol=1.0, require_formula_wb=wb_f)
        )
        rec.add('xlsx_store_totals_exact', x_vals_ok, 'keep=12, close=7, reneg=5, ebitda=236800, pen=876000, imp=3044400')
    finally:
        if wb_v: wb_v.close()
        if wb_f: wb_f.close()

    cf_ok, cf_msg = xlsx_probe_counterfactual_recalc(
        x_path,
        seed_inputs=[('ST-03', 100000, 110000), ('ST-01', 500000, 600000)],
        expected_new_targets=[
            (['EBITDA', '全网'], 266800.0),
            (['净改善', '总计'], 3164400.0),
        ],
        abs_tol=2.0,
    )
    rec.add('xlsx_counterfactual_recalc', cf_ok, cf_msg)

    p_info = pptx_inspect(p_path)
    p_ren = render_office_document(p_path)
    pptx_struct = (
        p_info['is_widescreen_16_9']
        and p_info['slide_count'] >= 4
        and len(p_info['tables']) >= 1
        and len(p_info['charts']) >= 1
    )
    rec.add('pptx_structure_table_chart', pptx_struct, f"slides={p_info['slide_count']}, tables={len(p_info['tables'])}, charts={len(p_info['charts'])}")

    pptx_geo = (not p_info['overlap_violations']) and (not p_info['oob_violations']) and p_ren['ok'] and all(x > 0.002 for x in p_ren['ink_ratios'])
    rec.add('pptx_layout_and_render_clean', pptx_geo, f"overlaps={p_info['overlap_violations']}, oob={p_info['oob_violations']}, ink={p_ren['ink_ratios']}")

    f_info = pdf_inspect(f_path)
    f_ren = f_info['render']
    pdf_ok = f_ren['ok'] and all(x > 0.002 for x in f_ren['ink_ratios']) and all(sid in f_info['full_text'] for sid in closing_ids)
    rec.add('pdf_closure_notice_valid', pdf_ok, f"pages={f_info['page_count']}, ink={f_ren['ink_ratios']}")

    # Strict 3-way cross-file equality across XLSX, PPTX, and PDF
    pptx_eq = contains_all_numbers(p_info['full_text'], [12, 7, 5, 876000, 3044400], tol=0.5)[0] and all(sid in p_info['full_text'] for sid in closing_ids)
    pdf_eq = contains_all_numbers(f_info['full_text'], [7, 876000, 3044400], tol=0.5)[0] and all(sid in f_info['full_text'] for sid in closing_ids)
    rec.add('three_way_cross_file_equality', x_vals_ok and pptx_eq and pdf_eq, f'xlsx={x_vals_ok}, pptx={pptx_eq}, pdf={pdf_eq}')
else:
    for ck in ('xlsx_dynamic_formulas_zero_errors', 'xlsx_store_totals_exact', 'xlsx_counterfactual_recalc', 'pptx_structure_table_chart', 'pptx_layout_and_render_clean', 'pdf_closure_notice_valid', 'three_way_cross_file_equality'):
        rec.add(ck, False, 'missing deliverables')

rec.emit()
"""


OFF_E_SPECS_B: dict[str, dict] = {
    'OFF-E-007': {
        'id': 'OFF-E-007',
        'title': '客户月度对账单与增值税开票核对单',
        'difficulty': 'easy',
        'expectedArtifact': 'billing_statement.pdf',
        'verifierArgument': 'deterministic-office-v2',
        'occupationTaskKey': '21516',
        'promptMd': (
            '# 客户月度对账单与增值税开票核对单\n\n'
            '请根据 `/input` 中的 `对账明细与税率表.xlsx` 与 `开票规则与客户抬头.docx`，为客户 **上海联创智能制造有限公司** 编制 2026-10 月度对账单与增值税开票核对单，输出为多页 PDF 文件 `/output/billing_statement.pdf`。\n\n'
            '核心要求：\n'
            '1. 分别按 **13%**（工业硬件）与 **6%**（技术服务）归集正向未税金额，并将对应税率的红字贷项单直接冲减同类税率未税金额，精确计算分税率净未税金额、净增值税额及价税合计；\n'
            '2. 完成“期初应收余额 - 本期已收银行回款 + 本期净应付价税合计 = 期末应收余额”的往来调节核对；\n'
            '3. 交付 PDF 须不少于 2 页：第 1 页含客户抬头、税率汇总表、余额调节表及贷项冲减表；第 2 页起列出全部 36 笔正向明细清单（使用带线框表格排版）。\n'
        ),
        'dictMd': (
            '# 数据字典（OFF-E-007）\n\n'
            '- `对账明细与税率表.xlsx`：\n'
            '  - `账期与期初汇总`：含客户名称、纳税人识别号、账期、期初应收余额(元)、本期已收银行回款(元)。\n'
            '  - `本期开票明细`：36 行明细（`LN-001`..`LN-036`），含 `未税金额(元)` 与 `适用税率`（0.13 / 0.06）。\n'
            '  - `红字冲减贷项单`：3 行冲减记录（`CM-001`..`CM-003`），含 `适用税率` 与带负号 `冲减未税金额(元)`。\n'
            '- `开票规则与客户抬头.docx`：核对计算口径与版式要求。\n'
            '- 交付路径：`/output/billing_statement.pdf`。\n'
        ),
        'generatePublicFilesCode': _E007_GEN,
        'rubricChecks': {
            'deliverable_exists': 1,
            'multi_page_rendered': 1,
            'customer_tax_header_present': 1,
            'tables_structured': 1,
            'vat_13_reconciled': 1,
            'vat_6_reconciled': 1,
            'credit_memo_and_net_totals': 1,
            'closing_balance_reconciled': 1,
            'line_items_traced': 1,
        },
        'verifyPy': _E007_VERIFY,
        'goldSolverPy': _E007_GOLD,
        'badSolverPy': _E007_BAD,
    },
    'OFF-E-008': {
        'id': 'OFF-E-008',
        'title': '医疗器械不良事件监管上报表单回填与汇总归档',
        'difficulty': 'medium',
        'expectedArtifact': 'adverse_event_filing.pdf',
        'verifierArgument': 'deterministic-office-v2',
        'occupationTaskKey': '15414',
        'promptMd': (
            '# 医疗器械不良事件监管上报表单回填与汇总归档\n\n'
            '请根据 `/input` 中的可填写监管申报表 `不良事件空白申报表.pdf`、`临床反馈记录.xlsx` 及 `监管填写说明.docx`，完成数据去重、严重等级评定、AcroForm 表单回填及多页汇总归档，输出 `/output/adverse_event_filing.pdf`。\n\n'
            '核心要求：\n'
            '1. 按 `event_uid` 对反馈记录去重，同一 `event_uid` 多条记录取 `feedback_seq` 最大（最新修订）的一条；\n'
            '2. 依规则统计去重后事件总数、严重事件数、综合严重等级与各批号分布；\n'
            '3. 在不破坏/拍平原有 AcroForm 表单域的前提下，回填 `不良事件空白申报表.pdf` 全部 12 个命名表单字段，并附第 2 页及以后批号追溯汇总表与去重明细归档表。\n'
        ),
        'dictMd': (
            '# 数据字典（OFF-E-008）\n\n'
            '- `不良事件空白申报表.pdf`：包含 12 个命名 AcroForm 文本域：`report_id`, `reporting_date`, `facility_name`, `product_code`, `batch_no`, `event_count`, `serious_count`, `severity_level`, `contact_person`, `reviewer_signoff`, `narrative_summary`, `action_taken`。\n'
            '- `临床反馈记录.xlsx`：原始反馈记录（含重复提交行）。\n'
            '- `监管填写说明.docx`：去重规则、严重事件定义、等级判定门槛与标准申报抬头值。\n'
            '- 交付路径：`/output/adverse_event_filing.pdf`。\n'
        ),
        'generatePublicFilesCode': _E008_GEN,
        'rubricChecks': {
            'deliverable_exists': 1,
            'pdf_renders_cleanly': 1,
            'acroform_fields_filled': 1,
            'dedup_event_count_exact': 1,
            'dedup_serious_count_exact': 1,
            'severity_grade_exact': 1,
            'identifiers_and_date_exact': 1,
            'batch_traceability_exact': 1,
            'narrative_and_action_present': 1,
        },
        'verifyPy': _E008_VERIFY,
        'goldSolverPy': _E008_GOLD,
        'badSolverPy': _E008_BAD,
    },
    'OFF-E-009': {
        'id': 'OFF-E-009',
        'title': '跨境关税HS归类复核与退税申报报告',
        'difficulty': 'hard',
        'expectedArtifact': 'customs_refund_dossier.pdf',
        'verifierArgument': 'deterministic-office-v2',
        'occupationTaskKey': '21428',
        'promptMd': (
            '# 跨境关税 HS 归类复核与 FTA 退税申报报告\n\n'
            '请读取 `/input` 中的 `报关清单与原产地明细.xlsx`、`外汇牌价与税则修正表.xlsx` 及 `FTA原产地规则摘录.pdf`，完成多币种按日期区间折算、HS 归类修正与原产地退税资格核定，输出结构化多页 PDF 报告 `/output/customs_refund_dossier.pdf`。\n\n'
            '核心要求：\n'
            '1. 严格按各报关单的“申报日期”匹配《外汇牌价有效区间》对应汇率，将 USD/EUR/JPY/CNY 的 CIF 金额折算为人民币完税价格；\n'
            '2. 按《税则编码修正表》修正 HS 编码与适用协定优惠税率；\n'
            '3. 逐票核验 FTA 成员国资格、RVC >= 40%、有效原产地证书与税率差额四项准入条件，明确区分“合格退税”与“驳回项（退税额=0并标明驳回代码及具体原因）”。\n'
        ),
        'dictMd': (
            '# 数据字典（OFF-E-009）\n\n'
            '- `报关清单与原产地明细.xlsx`：14 票多币种报关单明细（`DEC-01`..`DEC-14`）。\n'
            '- `外汇牌价与税则修正表.xlsx`：含 `外汇牌价有效区间`（7月/8月/9月三档）与 `税则编码修正表`。\n'
            '- `FTA原产地规则摘录.pdf`：成员国范围、RVC 门槛、原产地证书与驳回代码规范。\n'
            '- 交付路径：`/output/customs_refund_dossier.pdf`。\n'
        ),
        'generatePublicFilesCode': _E009_GEN,
        'rubricChecks': {
            'deliverable_exists': 1,
            'pdf_renders_cleanly': 1,
            'tables_extracted': 1,
            'date_bracket_fx_rmb_exact': 1,
            'hs_reclassification_applied': 1,
            'eligible_claims_exact': 1,
            'rejected_claims_and_reasons': 1,
            'currency_subtotals_reconciled': 1,
        },
        'verifyPy': _E009_VERIFY,
        'goldSolverPy': _E009_GOLD,
        'badSolverPy': _E009_BAD,
    },
    'OFF-E-010': {
        'id': 'OFF-E-010',
        'title': '年度预算滚动预测模型与审批备忘录',
        'difficulty': 'adversarial',
        'expectedArtifact': 'budget_model.xlsx',
        'expectedArtifacts': ['budget_model.xlsx', 'budget_memo.docx'],
        'verifierArgument': 'deterministic-office-v2',
        'occupationTaskKey': '16150',
        'promptMd': (
            '# 年度预算滚动预测模型与审批备忘录（双件联动交付）\n\n'
            '请根据 `/input` 中的 `部门预算底表与费用标准.xlsx` 与 `预算编制口径通知.docx`，同时编制动态联动预算模型 `/output/budget_model.xlsx` 与预算委员会审批备忘录 `/output/budget_memo.docx`。\n\n'
            '核心要求：\n'
            '1. 在 `budget_model.xlsx` 中保留可编辑的全局费用参数（如 `原人均季度差旅标准`、`社保基数上限`）与各部门基础输入行，使用动态 Excel 公式计算 Q3/Q4 冻结扩招后核定编制（`MIN(原计划, Q2人数)`）、社保封顶人力成本、压降 15% 后的差旅费用、总成本费用、营业利润与营业净利率；\n'
            '2. 当修改输入页的部门月薪或原差旅标准时，全表汇总结果须通过 Excel 公式自动重算；\n'
            '3. 在 `budget_memo.docx` 中使用规范标题样式与结构化表格汇报审批摘要，核心数值须与 `budget_model.xlsx` 重算结果严格一致，严禁将未压降前的旧差旅总额或未冻结前人数当作核定结果上报。\n'
        ),
        'dictMd': (
            '# 数据字典（OFF-E-010）\n\n'
            '- `部门预算底表与费用标准.xlsx`：含 `全局费用标准参数`（社保基数上限 28,000、比例 0.32、原人均季度差旅标准 6,000、压降比例 0.15）与 `部门编制与预算底表`（5 个部门）。\n'
            '- `预算编制口径通知.docx`：差旅压降 15%、Q3 起冻结扩招及双件交付一致性要求。\n'
            '- 双件交付路径：`/output/budget_model.xlsx` 与 `/output/budget_memo.docx`。\n'
        ),
        'generatePublicFilesCode': _E010_GEN,
        'rubricChecks': {
            'both_deliverables_exist': 1,
            'xlsx_dynamic_formulas_zero_errors': 1,
            'xlsx_approved_values_exact': 1,
            'xlsx_counterfactual_recalc': 1,
            'both_render_cleanly': 1,
            'docx_styled_headings_and_tables': 1,
            'docx_negative_guard_no_stale_travel': 1,
            'cross_format_xlsx_docx_consistent': 1,
        },
        'verifyPy': _E010_VERIFY,
        'goldSolverPy': _E010_GOLD,
        'badSolverPy': _E010_BAD,
    },
    'OFF-E-011': {
        'id': 'OFF-E-011',
        'title': '24门店关停并转测算、决策简报与执行通知三件套',
        'difficulty': 'adversarial',
        'expectedArtifact': 'store_restructure.xlsx',
        'expectedArtifacts': ['store_restructure.xlsx', 'exec_briefing.pptx', 'closure_notice.pdf'],
        'verifierArgument': 'deterministic-office-v2',
        'occupationTaskKey': '16150',
        'promptMd': (
            '# 24门店关停并转测算、决策简报与执行通知（三件套联动交付）\n\n'
            '请根据 `/input` 中的 `24门店经营台账.xlsx` 与 `关停并转评估规则.docx`，完成 24 家门店的盈利诊断、关停并转筛选及三格式跨文件一致交付：\n'
            '1. `/output/store_restructure.xlsx`：保留原始台账静态输入列供公式引用，全部单店贡献、回本期、决策类别（`KEEP` / `CLOSE_RELOCATE` / `RENEGOTIATE`）、关停一次性成本及年度净改善额须由动态 Excel 公式计算；\n'
            '2. `/output/exec_briefing.pptx`：16:9 宽屏决策简报（>=4 页），须含原生表格（`<a:tbl>`）和原生图表（`<c:chart>`），无越界无遮挡重叠，准确披露三类门店数、7 家拟关停门店编号、一次性违约遣散总额与年度净改善总额；\n'
            '3. `/output/closure_notice.pdf`：正式执行通知单 PDF，列出全部关停并转门店编号、承接目标店及汇总违约遣散费与年度净改善额。\n'
            '三份文件中的数量、门店编号与核心金额必须严格保持三向一致。\n'
        ),
        'dictMd': (
            '# 数据字典（OFF-E-011）\n\n'
            '- `24门店经营台账.xlsx`：`ST-01`..`ST-24` 共 24 家门店的营收、毛利率、固定租金人工、解约遣散费、转网留存率与目标承接店。\n'
            '- `关停并转评估规则.docx`：EBITDA、止损回本期 6 个月阈值及年度净改善计算公式。\n'
            '- 三件套交付路径：`/output/store_restructure.xlsx`、`/output/exec_briefing.pptx`、`/output/closure_notice.pdf`。\n'
        ),
        'generatePublicFilesCode': _E011_GEN,
        'rubricChecks': {
            'all_three_deliverables_exist': 1,
            'xlsx_dynamic_formulas_zero_errors': 1,
            'xlsx_store_totals_exact': 1,
            'xlsx_counterfactual_recalc': 1,
            'pptx_structure_table_chart': 1,
            'pptx_layout_and_render_clean': 1,
            'pdf_closure_notice_valid': 1,
            'three_way_cross_file_equality': 1,
        },
        'verifyPy': _E011_VERIFY,
        'goldSolverPy': _E011_GOLD,
        'badSolverPy': _E011_BAD,
    },
}
