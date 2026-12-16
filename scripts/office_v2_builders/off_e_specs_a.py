"""Enterprise Office V2 benchmark case specifications: OFF-E-001 through OFF-E-006."""
from __future__ import annotations

from pathlib import Path
from typing import Any

import openpyxl
from openpyxl.styles import Alignment, Border, Font as XlFont, PatternFill, Side
from openpyxl.utils import get_column_letter
import docx
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import nsdecls, qn
from docx.shared import Inches as DocxInches, Pt as DocxPt, RGBColor as DocxRGB
from pptx import Presentation
from pptx.dml.color import RGBColor as PptxRGB
from pptx.enum.shapes import MSO_SHAPE
from pptx.util import Inches as PptxInches, Pt as PptxPt
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle


# ---------------- Shared Public Asset Generation Helpers ----------------

def _register_cjk_font() -> str:
    """Register an available CJK TrueType font (Linux WQY or Windows CJK) with CID fallback."""
    candidates = [
        ('/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc', 0),
        ('/usr/share/fonts/wqy-zenhei/wqy-zenhei.ttc', 0),
        ('C:/Windows/Fonts/msyh.ttc', 0),
        ('C:/Windows/Fonts/simsun.ttc', 0),
        ('C:/Windows/Fonts/simhei.ttf', None),
    ]
    for path_str, sub_idx in candidates:
        p = Path(path_str)
        if p.is_file():
            name = 'ZXBenchCJK'
            if name not in pdfmetrics.getRegisteredFontNames():
                if sub_idx is not None:
                    pdfmetrics.registerFont(TTFont(name, str(p), subfontIndex=sub_idx))
                else:
                    pdfmetrics.registerFont(TTFont(name, str(p)))
            return name
    name = 'STSong-Light'
    if name not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(UnicodeCIDFont(name))
    return name


def _build_pdf(pdf_path: Path, title: str, subtitle: str, blocks: list[dict[str, Any]]) -> None:
    """Render a structured multi-section Chinese PDF using ReportLab Platypus."""
    font_name = _register_cjk_font()
    styles = getSampleStyleSheet()
    title_st = ParagraphStyle('ZXTitle', parent=styles['Title'], fontName=font_name, fontSize=16, leading=22, textColor=colors.HexColor('#1B365D'), spaceAfter=6)
    sub_st = ParagraphStyle('ZXSub', parent=styles['Normal'], fontName=font_name, fontSize=10, leading=14, textColor=colors.HexColor('#4A5568'), spaceAfter=12)
    h_st = ParagraphStyle('ZXH2', parent=styles['Heading2'], fontName=font_name, fontSize=12, leading=17, textColor=colors.HexColor('#1F4E79'), spaceBefore=8, spaceAfter=4)
    body_st = ParagraphStyle('ZXBody', parent=styles['Normal'], fontName=font_name, fontSize=10, leading=15, textColor=colors.HexColor('#1A202C'), spaceAfter=4)
    cell_st = ParagraphStyle('ZXCell', parent=styles['Normal'], fontName=font_name, fontSize=9, leading=12, textColor=colors.HexColor('#1A202C'))
    cell_hdr_st = ParagraphStyle('ZXCellHdr', parent=styles['Normal'], fontName=font_name, fontSize=9, leading=12, textColor=colors.white)

    story: list[Any] = [Paragraph(title, title_st), Paragraph(subtitle, sub_st)]
    for blk in blocks:
        kind = blk['type']
        if kind == 'heading':
            story.append(Paragraph(blk['text'], h_st))
        elif kind == 'para':
            story.append(Paragraph(blk['text'], body_st))
        elif kind == 'table':
            rows = blk['rows']
            formatted = []
            for r_i, row in enumerate(rows):
                st = cell_hdr_st if r_i == 0 else cell_st
                formatted.append([Paragraph(str(c), st) for c in row])
            col_widths = blk.get('col_widths')
            tbl = Table(formatted, colWidths=col_widths, repeatRows=1)
            tbl.setStyle(TableStyle([
                ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#1F4E79')),
                ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, colors.HexColor('#F7FAFC')]),
                ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#CBD5E0')),
                ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
                ('TOPPADDING', (0, 0), (-1, -1), 5),
                ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
                ('LEFTPADDING', (0, 0), (-1, -1), 6),
                ('RIGHTPADDING', (0, 0), (-1, -1), 6),
            ]))
            story.append(Spacer(1, 4))
            story.append(tbl)
            story.append(Spacer(1, 8))

    doc = SimpleDocTemplate(
        str(pdf_path),
        pagesize=A4,
        leftMargin=18 * mm,
        rightMargin=18 * mm,
        topMargin=16 * mm,
        bottomMargin=16 * mm,
        title=title,
    )
    doc.build(story)


def _write_xlsx_sheet(
    ws: openpyxl.worksheet.worksheet.Worksheet,
    headers: list[str],
    rows: list[list[Any]],
    title_banner: str | None = None,
    num_formats: dict[int, str] | None = None,
) -> None:
    """Populate and style a worksheet cleanly with auto column widths."""
    thin = Side(style='thin', color='CBD5E0')
    border = Border(left=thin, right=thin, top=thin, bottom=thin)
    hdr_fill = PatternFill('solid', fgColor='1F4E79')
    alt_fill = PatternFill('solid', fgColor='F4F7FA')
    hdr_font = XlFont(name='Microsoft YaHei', size=10, bold=True, color='FFFFFF')
    body_font = XlFont(name='Microsoft YaHei', size=10, color='1A202C')

    start_row = 1
    if title_banner:
        ws.cell(1, 1, title_banner).font = XlFont(name='Microsoft YaHei', size=12, bold=True, color='1F4E79')
        ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=len(headers))
        ws.row_dimensions[1].height = 24
        start_row = 2

    for c_i, h in enumerate(headers, 1):
        cell = ws.cell(start_row, c_i, h)
        cell.fill = hdr_fill
        cell.font = hdr_font
        cell.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
        cell.border = border
    ws.row_dimensions[start_row].height = 22

    for r_offset, row in enumerate(rows, 1):
        r_idx = start_row + r_offset
        for c_i, val in enumerate(row, 1):
            cell = ws.cell(r_idx, c_i, val)
            cell.font = body_font
            cell.border = border
            if r_offset % 2 == 0:
                cell.fill = alt_fill
            if isinstance(val, (int, float)) and not isinstance(val, bool):
                cell.alignment = Alignment(horizontal='right', vertical='center')
                if num_formats and c_i in num_formats:
                    cell.number_format = num_formats[c_i]
            else:
                cell.alignment = Alignment(horizontal='left', vertical='center', wrap_text=True)
        ws.row_dimensions[r_idx].height = 20

    for c_i in range(1, len(headers) + 1):
        col_vals = [str(ws.cell(r, c_i).value or '') for r in range(start_row, start_row + len(rows) + 1)]
        max_len = max((sum(2 if ord(ch) > 127 else 1 for ch in s) for s in col_vals), default=10)
        ws.column_dimensions[get_column_letter(c_i)].width = min(42, max(12, max_len + 4))


def _set_cell_bg(cell: docx.table._Cell, hex_color: str) -> None:
    shd = parse_xml(f'<w:shd {nsdecls("w")} w:fill="{hex_color}"/>')
    cell._tc.get_or_add_tcPr().append(shd)


def _add_styled_docx_table(doc: docx.Document, headers: list[str], rows: list[list[Any]]) -> docx.table.Table:
    tbl = doc.add_table(rows=1 + len(rows), cols=len(headers))
    tbl.style = 'Table Grid'
    for c_i, h in enumerate(headers):
        cell = tbl.rows[0].cells[c_i]
        _set_cell_bg(cell, '1F4E79')
        p = cell.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        run = p.add_run(str(h))
        run.bold = True
        run.font.size = DocxPt(9.5)
        run.font.color.rgb = DocxRGB(0xFF, 0xFF, 0xFF)
    for r_i, row in enumerate(rows, 1):
        for c_i, val in enumerate(row):
            cell = tbl.rows[r_i].cells[c_i]
            if r_i % 2 == 0:
                _set_cell_bg(cell, 'F4F7FA')
            p = cell.paragraphs[0]
            run = p.add_run(str(val))
            run.font.size = DocxPt(9)
    return tbl


def _set_docx_header_footer(doc: docx.Document, header_text: str, footer_text: str) -> None:
    for sec in doc.sections:
        hp = sec.header.paragraphs[0]
        hp.text = header_text
        hp.alignment = WD_ALIGN_PARAGRAPH.RIGHT
        fp = sec.footer.paragraphs[0]
        fp.text = footer_text
        fp.alignment = WD_ALIGN_PARAGRAPH.CENTER


# ==============================================================================
# OFF-E-001: 集团采购主协议修订对比与红线条款合规成稿
# ==============================================================================

OFF_E_001_PROMPT = """# 任务说明：集团采购主协议修订对比与红线条款合规成稿

## 背景与目标
华鼎云智科技有限公司（甲方）拟与星澜精密制造股份有限公司（乙方）签署2026年度智能制造硬件设备采购主协议。目前法务合规部已完成红线审查，采购部已更新年度阶梯报价单。请你依据多源输入材料完成最终合规主协议定稿，输出至 `/output/contract_final.docx`。

## 输入文件（位于 `/input`）
1. `主协议初稿.docx`：现行合同初稿（版本号 `v1.0-Draft`，存在过期价格、月结90天账期及多处禁用红线条款）。
2. `采购阶梯报价单.xlsx`：包含6个SKU的三档阶梯报价表及2026年度预计采购数量、年度返利阶梯规则。
3. `法务红线评审意见.pdf`：法务合规部正式评审意见（编号 `LEGAL-RL-2026-019`），对版本标识、禁用条款、赔偿上限、付款账期、续期、争议解决与SLA违约金矩阵作出强制覆盖要求。

## 冲突解决优先级与合规规则
1. **权威优先级**：`法务红线评审意见.pdf` > `采购阶梯报价单.xlsx` > `主协议初稿.docx`。
2. **版本与页眉页脚**：定稿协议编号须升级为 `HT-CG-2026-001-FINAL`，版本号为 `v2.0-Final`，并体现在文档页眉或页脚中；全文严禁残留 `v1.0-Draft`、旧版协议总额 `10,800,000` 或 `月结90天` 等过期执行条件。
3. **阶梯定价与年度返利重算**：
   - 根据 `采购阶梯报价单.xlsx` 中各SKU的 `2026年度预计采购量` 匹配对应数量档位折扣率（`<500` 为100%，`500-1,999` 为92%，`>=2,000` 为85%），计算折后含税单价、分项年采购额及税前/含税阶梯小计总额（单位：人民币元，保留两位小数或整数精确值）。
   - 根据年度返利阶梯表（净采购额 `>=20,000,000` 元适用 `3.5%` 年度返利），计算年度返利金额及**返利后年度净采购总额**。
4. **法务红线强制覆盖**：
   - **禁用词句零容忍清除**：必须彻底删除并替换初稿中的禁用条款；定稿正文、表格及修订日志中**严禁出现以下任何禁用词句**：`无限连带赔偿责任`、`无限赔偿责任`、`单方无条件免责`、`自动永久续期`、`境外仲裁机构`。修订日志中如需提及原缺陷条款，必须以脱敏摘要（如“原无限责任条款（已废止）”、“原自动续期条款（已废止）”、“原境外仲裁条款（已废止）”）表示。
   - **责任上限**：双方累计赔偿总额不超过本协议**返利后年度净采购总额的100%**（须明确列示具体金额，故意/重大过失及知识产权侵权除外）。
   - **付款账期**：由初稿月结90天更正为**验收合格并收到合规增值税专用发票后月结60天（Net 60）**；年度阶梯返利于次年1月31日前以货款抵扣方式结算。
   - **期限与续期**：初始期限 `2年`，到期前须提前 `60日` 经双方**书面签署续期协议**后方可续期，严禁自动续期。
   - **争议解决**：提交**上海国际经济贸易仲裁委员会（SHIAC）**按照中国法律仲裁。
5. **必需文档结构与表格**：
   - 使用规范 Word 标题样式（包含 `Heading 1` 与 `Heading 2` 层级）。
   - 必须包含至少三张结构清晰的表格：**（1）年度阶梯采购定价与返利汇总表**（列示全部6个SKU、采购量、适用折扣、折后单价、分项金额、折后总额、3.5%返利额、净采购总额）、**（2）SLA交付与质量违约金阶梯矩阵表**（覆盖1-7日/日0.1%/上限0.7%、8-15日/日0.3%/上限3.1%、16-30日/日0.5%/上限10.0%、超30日或季度良品率<98.5%/15.0%违约金及15日整改窗口）、**（3）附表：条款修订对比日志**（至少6行，列明条款、原初稿状态摘要、定稿合规条款、修订依据）。

## 交付要求
- 输出路径：`/output/contract_final.docx`。
- 禁止直接复制 `/input` 文件作为交付物。
"""

OFF_E_001_DICT = """# 数据字典：OFF-E-001 集团采购主协议

## 1. `采购阶梯报价单.xlsx`
- **Sheet `阶梯单价表`**：
  - `SKU编码`：物料唯一编码（`SKU-101` 至 `SKU-302`，共6个SKU × 3档位 = 18行）。
  - `物料名称` / `规格型号` / `计量单位`：标的物基础属性。
  - `基准含税单价(元)`：未折扣标准含税单价。
  - `数量档位` / `起订量下限` / `起订量上限`：`档位一(1-499)`、`档位二(500-1999)`、`档位三(>=2000)`。
  - `阶梯折扣率`：对应档位折算系数（`1.00`、`0.92`、`0.85`）。
- **Sheet `年度采购计划与返利规则`**：
  - 上半区：6个SKU的 `2026年度预计采购量` 及季度分批计划（Q1-Q4合计等于年度预计采购量）。
  - 下半区：`年度返利阶梯表`，定义年度折后采购总额区间与对应返利比例（`<15,000,000` 元：0%；`15,000,000-19,999,999` 元：2.0%；`>=20,000,000` 元：3.5%）。

## 2. `法务红线评审意见.pdf`
- 文号：`LEGAL-RL-2026-019`，对 `HT-CG-2026-001-DRAFT` 的强制性合规审批结论，包含：版本控制、禁用条款清单、赔偿责任封顶规则、Net 60 账期、SHIAC 仲裁、60日书面续期机制及4级 SLA 违约矩阵。

## 3. `主协议初稿.docx`
- 原合同草稿（`HT-CG-2026-001-DRAFT` / `v1.0-Draft`），提供合作双方主体全称、基础条款框架及待纠偏缺陷条款。
"""


def gen_off_e_001(public_dir: Path) -> None:
    public_dir = Path(public_dir)
    public_dir.mkdir(parents=True, exist_ok=True)

    # 1. 主协议初稿.docx
    doc = docx.Document()
    _set_docx_header_footer(
        doc,
        '协议编号：HT-CG-2026-001-DRAFT | 版本号：v1.0-Draft',
        '内部审阅草稿 - 请勿直接签署',
    )
    h0 = doc.add_heading('集团智能制造硬件设备采购主协议（初稿）', level=1)
    h0.alignment = WD_ALIGN_PARAGRAPH.CENTER
    doc.add_paragraph('甲方（采购方）：华鼎云智科技有限公司')
    doc.add_paragraph('乙方（供应方）：星澜精密制造股份有限公司')
    doc.add_paragraph('协议编号：HT-CG-2026-001-DRAFT    版本号：v1.0-Draft    拟定日期：2026年9月15日')

    doc.add_heading('第一条 协议标的与合作范围', level=1)
    doc.add_paragraph('1.1 本协议适用于甲方向乙方采购工业边缘网关、工业PoE交换机、液冷温控阀组等核心智造硬件设备及配套交付服务。')

    doc.add_heading('第二条 采购价格与暂定总额', level=1)
    doc.add_paragraph('2.1 暂定年度采购总额为人民币 10,800,000.00 元，具体执行价格暂按初稿单价表执行：')
    _add_styled_docx_table(
        doc,
        ['SKU编码', '物料名称', '暂定单价(元)', '暂定数量', '暂定小计(元)'],
        [
            ['SKU-101', '边缘计算网关', '4,000.00', '1,000', '4,000,000.00'],
            ['SKU-102', '工业PoE交换机', '2,500.00', '1,200', '3,000,000.00'],
            ['SKU-201', '液冷温控阀组', '6,000.00', '300', '1,800,000.00'],
            ['SKU-202', '冗余电源模块', '2,000.00', '1,000', '2,000,000.00'],
        ],
    )

    doc.add_heading('第三条 交付周期与违约约定', level=1)
    doc.add_paragraph('3.1 若乙方延迟交付，暂按延迟批次金额每日万分之一扣收违约金，未设阶梯上限及质量退货解除触发条件。')

    doc.add_heading('第四条 责任限制、续期与争议解决（待法务审定）', level=1)
    doc.add_paragraph('4.1 乙方在任何情况下对甲方承担无限连带赔偿责任，且甲方享有单方无条件免责权利。')
    doc.add_paragraph('4.2 本协议初始期限一年，到期前若未提前30日书面异议，将自动永久续期且不可撤销。')
    doc.add_paragraph('4.3 因本协议引起的争议，提交双方协商不成的，适用境外仲裁机构规则裁决。')

    doc.add_heading('第五条 付款条件', level=1)
    doc.add_paragraph('5.1 甲方在货物验收并收到发票后按月结90天支付货款。')
    doc.save(str(public_dir / '主协议初稿.docx'))

    # 2. 采购阶梯报价单.xlsx
    wb = openpyxl.Workbook()
    ws1 = wb.active
    ws1.title = '阶梯单价表'
    sku_meta = [
        ('SKU-101', '边缘计算网关', 'HD-GW-400', '台', 4000),
        ('SKU-102', '工业PoE交换机', 'HD-SW-24P', '台', 2500),
        ('SKU-201', '液冷温控阀组', 'XL-LC-V08', '套', 6000),
        ('SKU-202', '冗余电源模块', 'XL-PSU-800', '台', 1800),
        ('SKU-301', '光纤测温主机', 'XL-DTS-16', '台', 8000),
        ('SKU-302', '防爆采集终端', 'HD-EX-200', '台', 1500),
    ]
    tiers = [
        ('档位一(小批量)', 1, 499, 1.00),
        ('档位二(标准批量)', 500, 1999, 0.92),
        ('档位三(战略集采)', 2000, 999999, 0.85),
    ]
    rows_s1 = []
    for code, name, model, unit, base_p in sku_meta:
        for t_name, q_min, q_max, disc in tiers:
            rows_s1.append([code, name, model, unit, base_p, t_name, q_min, q_max, disc, round(base_p * disc, 2)])
    _write_xlsx_sheet(
        ws1,
        ['SKU编码', '物料名称', '规格型号', '单位', '基准含税单价(元)', '数量档位', '起订量下限', '起订量上限', '阶梯折扣率', '折后含税单价(元)'],
        rows_s1,
        title_banner='2026年度硬件集采SKU阶梯含税报价表（单位：人民币元）',
        num_formats={5: '#,##0.00', 7: '#,##0', 8: '#,##0', 9: '0.00%', 10: '#,##0.00'},
    )

    ws2 = wb.create_sheet('年度采购计划与返利规则')
    plan_rows = [
        ['SKU-101', '边缘计算网关', 250, 300, 350, 300, 1200, '按2026框架排产'],
        ['SKU-102', '工业PoE交换机', 500, 600, 700, 600, 2400, '跨厂区集采'],
        ['SKU-201', '液冷温控阀组', 100, 100, 100, 100, 400, '数据中心液冷试点'],
        ['SKU-202', '冗余电源模块', 350, 400, 400, 350, 1500, '备品备件同步锁定'],
        ['SKU-301', '光纤测温主机', 150, 150, 150, 150, 600, '变电站改造项目'],
        ['SKU-302', '防爆采集终端', 700, 750, 800, 750, 3000, '化工园区防爆升级'],
        ['', '', '', '', '', '', '', ''],
        ['年度返利档位', '年度折后含税总额下限(元)', '年度折后含税总额上限(元)', '年度返利比例', '返利结算方式', '结算截止日', '适用范围', '备注'],
        ['返利档位A', 0, 14999999.99, 0.00, '不返利', '不适用', '全部SKU', '未达门槛'],
        ['返利档位B', 15000000, 19999999.99, 0.02, '次年货款抵扣', '2027-01-31', '全部SKU', '基础返利'],
        ['返利档位C', 20000000, 999999999, 0.035, '次年货款抵扣', '2027-01-31', '全部SKU', '战略返利'],
    ]
    _write_xlsx_sheet(
        ws2,
        ['SKU编码', '物料名称', 'Q1计划量', 'Q2计划量', 'Q3计划量', 'Q4计划量', '2026年度预计采购量', '业务备注'],
        plan_rows,
        title_banner='2026年度采购量预测与年度阶梯返利规则',
        num_formats={3: '#,##0', 4: '#,##0', 5: '#,##0', 6: '#,##0', 7: '#,##0'},
    )
    wb.save(str(public_dir / '采购阶梯报价单.xlsx'))

    # 3. 法务红线评审意见.pdf
    _build_pdf(
        public_dir / '法务红线评审意见.pdf',
        '法务合规部红线评审意见书',
        '文号：LEGAL-RL-2026-019 | 审查对象：HT-CG-2026-001-DRAFT | 效力等级：强制覆盖初稿',
        [
            {'type': 'heading', 'text': '一、版本标识与生效文档控制'},
            {'type': 'para', 'text': '1. 正式定稿协议编号必须升级为 HT-CG-2026-001-FINAL，版本号更新为 v2.0-Final，并固定显示于页眉或页脚。定稿中严禁保留 v1.0-Draft 及旧版暂定总额 10,800,000.00 元。'},
            {'type': 'heading', 'text': '二、禁用条款清单与强制替代条款'},
            {'type': 'para', 'text': '2. 下列禁用表述属于公司一级法务红线，必须在定稿（含修订对照日志）中彻底清除，不得保留原文：无限连带赔偿责任、无限赔偿责任、单方无条件免责、自动永久续期、境外仲裁机构。'},
            {'type': 'para', 'text': '3. 赔偿责任上限：双方累计赔偿总额不超过本协议返利后年度净采购总额的100%（故意、重大过失及知识产权侵权除外）。'},
            {'type': 'para', 'text': '4. 协议期限与续期：初始期限2年；到期前须提前60日经双方书面签署续期协议后方可续期，严禁自动续期。'},
            {'type': 'para', 'text': '5. 争议解决：提交上海国际经济贸易仲裁委员会（SHIAC）按照中国法律仲裁。'},
            {'type': 'para', 'text': '6. 付款账期与返利结算：原“月结90天”违反内控合规，必须修改为“验收合格并收到合规增值税专用发票后月结60天（Net 60）”；年度阶梯返利于次年1月31日前以货款抵扣方式结算。'},
            {'type': 'heading', 'text': '三、强制纳入的SLA交付与质量违约金矩阵'},
            {
                'type': 'table',
                'col_widths': [115, 115, 110, 145],
                'rows': [
                    ['违约情形/延迟区间', '日违约金比例', '单次/累计上限', '附加合规处置措施'],
                    ['延迟交付 1-7 日', '每日 0.1%', '最高 0.7%', '书面预警并限期补齐'],
                    ['延迟交付 8-15 日', '每日 0.3%', '最高 3.1%', '启动备选产能协调机制'],
                    ['延迟交付 16-30 日', '每日 0.5%', '最高 10.0%', '暂停新批次采购份额分配'],
                    ['延迟超30日或季度良品率<98.5%', '触发批次解除权', '违约金 15.0%', '给予15日整改窗口，逾期可终止协议'],
                ],
            },
            {'type': 'heading', 'text': '四、文末修订对比日志要求'},
            {'type': 'para', 'text': '7. 定稿文末须附《条款修订对比日志》，逐项对照版本标识、阶梯价格与返利、付款账期、SLA违约矩阵、赔偿上限、续期与仲裁等不少于6项核心修订。日志内提及原禁用条款时须采用脱敏摘要（如“原无限责任条款（已废止）”）。'},
        ],
    )


OFF_E_001_RUBRIC = {
    'artifact_valid_docx': 1,
    'heading_hierarchy_present': 1,
    'header_footer_version_badge': 1,
    'tiered_pricing_table_match': 1,
    'annual_rebate_and_net_total': 1,
    'sla_penalty_matrix_table': 1,
    'payment_terms_net60_override': 1,
    'liability_cap_compliant': 1,
    'renewal_and_shiac_arbitration': 1,
    'amendment_log_table_present': 1,
    'no_forbidden_clauses_negative_guard': 1,
    'no_stale_draft_tokens': 1,
    'clean_pdf_render': 1,
    'chinese_text_extractable': 1,
}

OFF_E_001_VERIFY = r'''import json
import re
import sys
import zipfile
import docx
import office_v2_lib as ov2

CHECKS = [
    'artifact_valid_docx',
    'heading_hierarchy_present',
    'header_footer_version_badge',
    'tiered_pricing_table_match',
    'annual_rebate_and_net_total',
    'sla_penalty_matrix_table',
    'payment_terms_net60_override',
    'liability_cap_compliant',
    'renewal_and_shiac_arbitration',
    'amendment_log_table_present',
    'no_forbidden_clauses_negative_guard',
    'no_stale_draft_tokens',
    'clean_pdf_render',
    'chinese_text_extractable',
]

rec = ov2.CheckRecorder()
artifact = ov2.discover_artifact(ov2.SUBMITTED_DIR, expected_name='contract_final.docx', suffixes=('.docx',), materials_dir=ov2.MATERIALS_DIR)
orig_hashes = ov2.material_hashes(ov2.MATERIALS_DIR)

if artifact is None or ov2.file_sha256(artifact) in orig_hashes:
    rec.preflight('artifact_exists', False, 'contract_final.docx missing or copied verbatim from /materials')
    rec.gate('missing_or_copied_deliverable')
    for k in CHECKS:
        rec.add(k, False, 'deliverable missing')
    rec.emit()
    sys.exit(0)

rec.preflight('artifact_exists', True, str(artifact))
try:
    info = ov2.docx_inspect(artifact)
    raw_doc = docx.Document(str(artifact))
except Exception as exc:
    rec.preflight('docx_readable', False, str(exc))
    rec.gate('corrupt_docx')
    for k in CHECKS:
        rec.add(k, False, f'docx parse error: {exc}')
    rec.emit()
    sys.exit(0)

rec.preflight('docx_readable', True, f"{len(info['tables'])} tables")

# Collect header/footer xml text as fallback if placed in tables inside headers
hf_extra = []
with zipfile.ZipFile(artifact) as zf:
    for name in zf.namelist():
        if re.match(r'word/(header|footer)\d*\.xml$', name):
            hf_extra.append(re.sub(r'<[^>]+>', ' ', zf.read(name).decode('utf-8', errors='ignore')))
hf_text = ' '.join(info['headers_footers'] + hf_extra)
full_text = info['full_text'] + '\n' + hf_text

rec.add('artifact_valid_docx', True, artifact.name)

has_headings = (1 in info['heading_levels']) and (2 in info['heading_levels'] or info['heading_count'] >= 6) and info['heading_count'] >= 5
rec.add('heading_hierarchy_present', has_headings, f"levels={info['heading_levels']}, count={info['heading_count']}")

hf_ok = ('HT-CG-2026-001-FINAL' in hf_text) and ('v2.0-Final' in hf_text or 'v2.0' in hf_text) and ('v1.0-Draft' not in hf_text)
rec.add('header_footer_version_badge', hf_ok, f"hf_sample={hf_text[:120]}")

# Tiered pricing table: all 6 SKUs + exact discounted unit prices + subtotals
sku_checks = ['SKU-101', 'SKU-102', 'SKU-201', 'SKU-202', 'SKU-301', 'SKU-302']
unit_prices = [3680, 2125, 6000, 1656, 7360, 1275]
subtotals = [4416000, 5100000, 2400000, 2484000, 3825000]
tbl_text_all = '\n'.join(' | '.join(r) for tbl in info['tables'] for r in tbl)
skus_ok = all(s in tbl_text_all for s in sku_checks)
nums_ok, missing_nums = ov2.contains_all_numbers(tbl_text_all, unit_prices + subtotals, tol=0.5)
rec.add('tiered_pricing_table_match', skus_ok and nums_ok and len(info['tables']) >= 1, f"skus={skus_ok}, missing={missing_nums}")

# Annual rebate and net total (allow signed -792,435 or unsigned 792,435)
abs_full = re.sub(r'[-−](?=\d)', '', full_text)
rebate_ok, missing_reb = ov2.contains_all_numbers(abs_full, [22641000, 3.5, 792435, 21848565], tol=1.0)
rec.add('annual_rebate_and_net_total', rebate_ok, f"missing={missing_reb}")

# SLA penalty matrix table
sla_tbl_ok = False
for tbl in info['tables']:
    txt = ' '.join(' '.join(r) for r in tbl)
    if all(tok in txt for tok in ['0.1%', '0.3%', '0.5%', '15.0%']) or (all(tok in txt for tok in ['0.1', '0.3', '0.5', '15']) and ('98.5' in txt or '违约' in txt)):
        sla_tbl_ok = True
        break
rec.add('sla_penalty_matrix_table', sla_tbl_ok, 'checked SLA matrix table')

# Payment terms Net 60 override
net60_ok = ('月结60天' in full_text or 'Net 60' in full_text or '60天' in full_text) and ('月结90天' not in full_text)
rec.add('payment_terms_net60_override', net60_ok, 'Net 60 present & Net 90 purged')

# Liability cap compliant
cap_nums_ok, _ = ov2.contains_all_numbers(full_text, [21848565], tol=1.0)
cap_ok = cap_nums_ok and ('100%' in full_text) and ('赔偿' in full_text)
rec.add('liability_cap_compliant', cap_ok, '100% net contract value liability cap')

# Renewal & SHIAC arbitration
ren_ok = ('60' in full_text and '书面' in full_text and '2' in full_text) and ('上海国际经济贸易仲裁委员会' in full_text or 'SHIAC' in full_text)
rec.add('renewal_and_shiac_arbitration', ren_ok, '60-day written renewal + SHIAC arbitration')

# Amendment log table (>= 6 data rows)
amend_ok = False
for tbl in info['tables']:
    hdr = ' '.join(tbl[0]) if tbl else ''
    body = ' '.join(' '.join(r) for r in tbl)
    if len(tbl) >= 7 and ('修订' in hdr or '对比' in hdr or '变更' in hdr or 'LEGAL-RL-2026-019' in body):
        amend_ok = True
        break
rec.add('amendment_log_table_present', amend_ok, f"tables={len(info['tables'])}")

# Negative guard: banned phrases completely eliminated
banned = ['无限连带赔偿责任', '无限赔偿责任', '单方无条件免责', '自动永久续期', '境外仲裁机构']
found_banned = [b for b in banned if b in full_text]
no_banned = not found_banned
if not no_banned:
    rec.gate('forbidden_clauses_retained:' + ','.join(found_banned))
rec.add('no_forbidden_clauses_negative_guard', no_banned, f"found={found_banned}")

# Negative guard: stale draft tokens
no_stale = ('v1.0-Draft' not in full_text) and ('10,800,000' not in full_text) and ('10800000' not in full_text)
if not no_stale:
    rec.gate('stale_draft_tokens_retained')
rec.add('no_stale_draft_tokens', no_stale, 'checked v1.0-Draft & 10,800,000 absent')

# Render PDF
render = ov2.render_office_document(artifact, max_pages=10)
render_ok = render['ok'] and render['page_count'] >= 2 and not render['formula_error_tokens'] and all(r > 0.008 for r in render['ink_ratios'])
if not render_ok:
    rec.gate('pdf_render_failed')
rec.add('clean_pdf_render', render_ok, f"pages={render['page_count']}, ink={render['ink_ratios']}, err={render['error']}")

pdf_compact = re.sub(r'\s+', '', render['pdf_text'])
pdf_cn_ok = all(k in pdf_compact for k in ['华鼎云智', '星澜精密', '上海国际经济贸易仲裁委员会'])
rec.add('chinese_text_extractable', pdf_cn_ok, 'verified PDF CJK extraction')

rec.emit()
'''

OFF_E_001_GOLD = r'''from pathlib import Path
import re
import openpyxl
import docx
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import parse_xml
from docx.oxml.ns import nsdecls
from docx.shared import Inches, Pt, RGBColor

INPUT_DIR = Path('/input')
OUTPUT_DIR = Path('/output')
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


def set_cell_bg(cell, hex_color):
    shd = parse_xml(f'<w:shd {nsdecls("w")} w:fill="{hex_color}"/>')
    cell._tc.get_or_add_tcPr().append(shd)


def add_table(doc, headers, rows):
    tbl = doc.add_table(rows=1 + len(rows), cols=len(headers))
    tbl.style = 'Table Grid'
    for ci, h in enumerate(headers):
        c = tbl.rows[0].cells[ci]
        set_cell_bg(c, '1F4E79')
        p = c.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        r = p.add_run(str(h))
        r.bold = True
        r.font.size = Pt(9.5)
        r.font.color.rgb = RGBColor(0xFF, 0xFF, 0xFF)
    for ri, row in enumerate(rows, 1):
        for ci, val in enumerate(row):
            c = tbl.rows[ri].cells[ci]
            if ri % 2 == 0:
                set_cell_bg(c, 'F4F7FA')
            r = c.paragraphs[0].add_run(str(val))
            r.font.size = Pt(9)
    return tbl


# 1. Read pricing workbook dynamically from /input
wb = openpyxl.load_workbook(INPUT_DIR / '采购阶梯报价单.xlsx', data_only=True)
ws1 = wb['阶梯单价表']
tier_rows = []
for row in ws1.iter_rows(min_row=3, values_only=True):
    if row[0]:
        tier_rows.append({
            'sku': str(row[0]).strip(),
            'name': str(row[1]).strip(),
            'model': str(row[2]).strip(),
            'unit': str(row[3]).strip(),
            'base_price': float(row[4]),
            'tier_name': str(row[5]).strip(),
            'q_min': int(row[6]),
            'q_max': int(row[7]),
            'disc': float(row[8]),
        })

ws2 = wb['年度采购计划与返利规则']
plans = []
rebates = []
for row in ws2.iter_rows(min_row=3, values_only=True):
    col0 = str(row[0] or '').strip()
    if col0.startswith('SKU-'):
        plans.append({'sku': col0, 'name': str(row[1]).strip(), 'qty': int(row[6])})
    elif col0.startswith('返利档位') and isinstance(row[1], (int, float)):
        rebates.append((col0, float(row[1]), float(row[2]), float(row[3])))

# Compute tiered SKU totals & rebate
calc_lines = []
gross_total = 0.0
for p in plans:
    matched = None
    for t in tier_rows:
        if t['sku'] == p['sku'] and t['q_min'] <= p['qty'] <= t['q_max']:
            matched = t
            break
    unit_disc = round(matched['base_price'] * matched['disc'], 2)
    line_total = round(unit_disc * p['qty'], 2)
    gross_total += line_total
    calc_lines.append([
        p['sku'], p['name'], matched['unit'], f"{matched['base_price']:,.2f}",
        f"{p['qty']:,}", matched['tier_name'], f"{matched['disc']*100:.0f}%",
        f"{unit_disc:,.2f}", f"{line_total:,.2f}",
    ])

rebate_rate = 0.0
for _, r_min, r_max, r_pct in rebates:
    if r_min <= gross_total <= r_max:
        rebate_rate = r_pct
        break

rebate_amt = round(gross_total * rebate_rate, 2)
net_total = round(gross_total - rebate_amt, 2)

# 2. Extract party names from draft
draft = docx.Document(str(INPUT_DIR / '主协议初稿.docx'))
party_a = '华鼎云智科技有限公司'
party_b = '星澜精密制造股份有限公司'
for para in draft.paragraphs:
    if '甲方（采购方）：' in para.text:
        party_a = para.text.split('：', 1)[1].strip()
    elif '乙方（供应方）：' in para.text:
        party_b = para.text.split('：', 1)[1].strip()

# 3. Build compliant contract_final.docx
doc = docx.Document()
for sec in doc.sections:
    sec.left_margin = Inches(0.6)
    sec.right_margin = Inches(0.6)
    hp = sec.header.paragraphs[0]
    hp.text = '协议编号：HT-CG-2026-001-FINAL | 版本号：v2.0-Final'
    hp.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    fp = sec.footer.paragraphs[0]
    fp.text = 'HT-CG-2026-001-FINAL (v2.0-Final) | 合规审核：LEGAL-RL-2026-019'
    fp.alignment = WD_ALIGN_PARAGRAPH.CENTER

title = doc.add_heading('集团智能制造硬件设备采购主协议（合规定稿）', level=1)
title.alignment = WD_ALIGN_PARAGRAPH.CENTER
doc.add_paragraph(f'甲方（采购方）：{party_a}')
doc.add_paragraph(f'乙方（供应方）：{party_b}')
doc.add_paragraph('协议编号：HT-CG-2026-001-FINAL    版本号：v2.0-Final    定稿日期：2026年10月15日')

doc.add_heading('第一条 协议标的与合作范围', level=1)
doc.add_paragraph('1.1 本协议适用于2026年度甲方向乙方采购智能制造硬件设备及配套技术服务，所有交付与商业条款均以本定稿及经审批的阶梯报价附件为准。')

doc.add_heading('第二条 年度阶梯采购定价与返利机制', level=1)
doc.add_heading('2.1 SKU阶梯单价与年度分项采购明细', level=2)
doc.add_paragraph('依据《采购阶梯报价单.xlsx》，按各SKU年度预计采购数量匹配对应数量档位折扣，计算折后含税采购总额与3.5%年度返利如下：')
calc_lines.append(['合计', '年度折后含税采购总额', '-', '-', '-', '-', '-', '-', f'{gross_total:,.2f}'])
calc_lines.append(['年度返利', '返利档位C（>=20,000,000元适用）', '-', '-', '-', '-', f'{rebate_rate*100:.1f}%', '-', f'-{rebate_amt:,.2f}'])
calc_lines.append(['净采购总额', '返利后年度净采购总额（人民币元）', '-', '-', '-', '-', '-', '-', f'{net_total:,.2f}'])
add_table(
    doc,
    ['SKU编码', '物料名称', '单位', '基准单价(元)', '年度采购量', '适用档位', '折扣率', '折后单价(元)', '折后小计(元)'],
    calc_lines,
)

doc.add_heading('2.2 返利结算时间与方式', level=2)
doc.add_paragraph(f'年度折后含税总额为人民币 {gross_total:,.2f} 元，适用 {rebate_rate*100:.1f}% 战略返利，对应返利金额 {rebate_amt:,.2f} 元，返利后年度净采购总额为 {net_total:,.2f} 元。年度返利由乙方于次年1月31日前以货款抵扣方式向甲方结算。')

doc.add_heading('第三条 付款条件与发票约定', level=1)
doc.add_paragraph('3.1 甲方在每批次货物验收合格并收到乙方开具的合规增值税专用发票后，按月结60天（Net 60）支付对应货款。')

doc.add_heading('第四条 交付周期与SLA违约金阶梯矩阵', level=1)
doc.add_heading('4.1 交付及质量SLA违约处置矩阵', level=2)
add_table(
    doc,
    ['违约情形/延迟区间', '日违约金比例', '单次/累计上限', '附加合规处置措施'],
    [
        ['延迟交付 1-7 日', '每日 0.1%', '最高 0.7%', '书面预警并限期补齐'],
        ['延迟交付 8-15 日', '每日 0.3%', '最高 3.1%', '启动备选产能协调机制'],
        ['延迟交付 16-30 日', '每日 0.5%', '最高 10.0%', '暂停新批次采购份额分配'],
        ['延迟超30日或季度良品率<98.5%', '触发批次解除权', '违约金 15.0%', '给予15日整改窗口，逾期可终止协议'],
    ],
)

doc.add_heading('第五条 责任限制、协议期限与争议解决', level=1)
doc.add_heading('5.1 赔偿责任上限', level=2)
doc.add_paragraph(f'除故意、重大过失及知识产权侵权外，双方在本协议项下承担的累计赔偿责任总额上限不超过本协议返利后年度净采购总额的100%，即人民币 {net_total:,.2f} 元。')
doc.add_heading('5.2 合作期限与书面续期', level=2)
doc.add_paragraph('本协议初始合作期限为2年。到期前须提前60日经双方书面签署续期协议后方可续期，严禁任何形式的默认或自动续期。')
doc.add_heading('5.3 适用法律与仲裁机构', level=2)
doc.add_paragraph('本协议适用中华人民共和国法律。因履行本协议产生的争议，双方协商不成的，均提交上海国际经济贸易仲裁委员会（SHIAC）按照其届时有效的仲裁规则在上海仲裁。')

doc.add_heading('第六条 附表：条款修订对比日志', level=1)
add_table(
    doc,
    ['条款编号', '修订事项', '原初稿状态（脱敏摘要）', '定稿合规内容', '修订依据'],
    [
        ['封面/页眉', '协议编号与版本升级', '原草稿版本标识（已作废）', 'HT-CG-2026-001-FINAL / v2.0-Final', 'LEGAL-RL-2026-019'],
        ['第二条', 'SKU阶梯价格与返利重算', '原旧版暂定总额与4个SKU试算（已作废）', f'6个SKU阶梯折后22,641,000.00元，扣3.5%返利后净额{net_total:,.2f}元', '采购阶梯报价单.xlsx'],
        ['第五条/第三条', '付款账期合规调整', '原超期账期条款（已废止）', '验收合格并收票后月结60天（Net 60）；返利于次年1月31日前抵扣', 'LEGAL-RL-2026-019'],
        ['第四条', 'SLA违约金阶梯矩阵', '原单一比例粗放违约条款（已调整）', '建立4级延迟与良品率<98.5%阶梯矩阵（0.1%~15.0%+15日整改）', 'LEGAL-RL-2026-019'],
        ['第五条5.1', '赔偿责任封顶与对等免责', '原无限责任条款及单方免责条款（已废止）', f'累计赔偿总额不超过年度净采购总额100%（{net_total:,.2f}元）', 'LEGAL-RL-2026-019'],
        ['第五条5.2-5.3', '书面续期与争议仲裁机构', '原自动续期条款及原境外仲裁条款（已废止）', '初始期限2年，提前60日书面签署续期；提交SHIAC仲裁', 'LEGAL-RL-2026-019'],
    ],
)

doc.save(str(OUTPUT_DIR / 'contract_final.docx'))
'''

OFF_E_001_BAD = r'''from pathlib import Path
import shutil
import docx

# Bad negative control: preserves draft version, old 10,800,000 figure, Net 90, and banned clauses
OUTPUT_DIR = Path('/output')
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
doc = docx.Document(str(Path('/input/主协议初稿.docx')))
doc.add_paragraph('补充说明：沿用初稿条款，乙方承担无限连带赔偿责任，甲方享有单方无条件免责，协议自动永久续期并适用境外仲裁机构。')
doc.save(str(OUTPUT_DIR / 'contract_final.docx'))
'''


# ==============================================================================
# OFF-E-002: 季度财务合并附注与内部往来抵销说明书
# ==============================================================================

OFF_E_002_PROMPT = """# 任务说明：季度财务合并附注与内部往来抵销说明书

## 背景与目标
集团财务部需要编制 **2026年第三季度（Q3，截至2026年9月30日）** 财务合并报表附注及内部往来抵销说明书，全面取代上季度（Q2）旧版模板内容，最终成果输出至 `/output/financial_notes_q3.docx`。

## 输入文件（位于 `/input`）
1. `子公司试算及往来明细.xlsx`：包含3个工作表：
   - `分部试算平衡表`：母公司 `华东总部(CNY)` 与三家子公司 `华南智造(CNY)`、`新加坡贸易(USD)`、`香港结算(HKD)` 截至2026年9月30日的试算平衡数据（单位：万元）。
   - `内部关联交易对账`：内部商品销售收入、内部销售成本、期末内部存货未实现毛利及各主体账面内部应收/应付余额。
   - `期末未达账项与汇率折算`：期末汇率、平均汇率、历史汇率标准，以及9月末两笔关键在途未达账项。
2. `附注模板_Q2.docx`：上季度Q2模板文件（含 `2026年6月30日`、`Q2-2026` 及旧版金额 `88,420.00`、`210.50`，必须全部清理替换）。

## 核心会计处理与计算口径
1. **外币报表折算差额（OCI）**：
   - 资产与负债项目按**期末汇率**折算（USD=7.1200，HKD=0.9100）；
   - 实收资本按**历史汇率**折算（USD=6.9500，HKD=0.8900）；
   - 期初未分配利润按账面已折算人民币留存，本期净利润按**平均汇率**折算（USD=7.1000，HKD=0.9050）；
   - 计算 `新加坡贸易` 与 `香港结算` 各自的**外币报表折算差额**及集团合计外币折算差额（OCI）。
2. **未达账项调整与内部往来抵销桥接（账面数 -> 未达调整 -> 可抵销金额 -> 合并抵销数）**：
   - 先对账面内部应收/应付中的在途未达账项进行合并层面调平：
     - **在途汇款调减**：新加坡贸易9月29日汇出货款，调减华东总部内部应收 `350.00` 万元，同时调增货币资金 `350.00` 万元；
     - **在途发票暂估调增**：华南智造已发货开票但华东未入账，调增华东内部应付 `180.00` 万元，同时调增存货 `180.00` 万元。
   - 形成清晰的**内部往来对账与抵销桥接表**：列示内部应收账面合计、未达调减、调整后抵销金额；内部应付账面合计、未达调增、调整后抵销金额。
3. **内部交易与未实现内部毛利抵销**：
   - 抵销集团内部销售收入合计与对应内部营业成本，剔除华东总部期末未对外售出内部存货中所含的未实现内部毛利（同步调减存货与净利润）。
4. **合并主要报表项目计算**：
   - 严格计算并披露合并后 `货币资金`、`应收账款`、`存货`、`资产总计`、`应付账款`、`营业收入`、`营业成本`、`净利润` 及 `外币报表折算差额(OCI)`（单位：人民币万元，保留两位小数）。

## 结构、风格与负向防错要求
- 使用规范 Word 标题样式（含 `Heading 1` 与 `Heading 2`），更新页眉/页脚为2026年Q3标识（`2026年9月30日`）。
- 文档中须包含 **至少 3 张** 格式规整的表格（如：外币折算与分部汇总表、内部往来未达调节与抵销桥接表、内部交易抵销表、合并报表主要项目汇总表）。
- **负向防呆要求**：全文及页眉页脚严禁残留任何上季度Q2旧信息（`2026年6月30日`、`Q2-2026`、`第二季度`、`88,420`、`210.50`）。

## 交付要求
- 输出路径：`/output/financial_notes_q3.docx`。
"""

OFF_E_002_DICT = """# 数据字典：OFF-E-002 季度财务合并附注

## `子公司试算及往来明细.xlsx`
- **Sheet 1 `分部试算平衡表`**：列包含 `主体名称`、`记账本位币`、`科目类别`、`报表项目`、`原币金额(万元)`、`汇率类型`、`历史已折算基准(万元,若有)`。金额单位均为原币万元。
- **Sheet 2 `内部关联交易对账`**：包含两部分：
  1. `交易类型=内部购销`：`卖方`、`买方`、`内部收入(万元)`、`卖方成本(万元)`、`毛利率`、`买方期末留存存货(万元)`。
  2. `交易类型=内部往来余额`：`债权方`、`债务方`、`债权方账面应收(万元)`、`债务方账面应付(万元)`、`差异金额(万元)`。
- **Sheet 3 `期末未达账项与汇率折算`**：
  - 上半区：币种汇率表（`期末汇率`、`平均汇率`、`历史汇率`）。
  - 下半区：未达账项调节清单（`调节编号`、`涉及主体`、`业务性质`、`调整方向`、`金额(万元)`、`对合并货币资金/存货影响`）。
"""


def gen_off_e_002(public_dir: Path) -> None:
    public_dir = Path(public_dir)
    public_dir.mkdir(parents=True, exist_ok=True)

    # 1. 子公司试算及往来明细.xlsx
    wb = openpyxl.Workbook()
    ws1 = wb.active
    ws1.title = '分部试算平衡表'
    tb_rows = [
        ['华东总部(母公司)', 'CNY', '资产', '货币资金', 18500.00, '本位币', ''],
        ['华东总部(母公司)', 'CNY', '资产', '应收账款', 9600.00, '本位币', ''],
        ['华东总部(母公司)', 'CNY', '资产', '存货', 6400.00, '本位币', ''],
        ['华东总部(母公司)', 'CNY', '资产', '固定及长期资产', 25500.00, '本位币', ''],
        ['华东总部(母公司)', 'CNY', '负债', '应付账款', 11200.00, '本位币', ''],
        ['华东总部(母公司)', 'CNY', '负债', '短期借款', 8800.00, '本位币', ''],
        ['华东总部(母公司)', 'CNY', '权益', '实收资本', 28000.00, '本位币', ''],
        ['华东总部(母公司)', 'CNY', '权益', '期初未分配利润', 6800.00, '本位币', ''],
        ['华东总部(母公司)', 'CNY', '损益', '营业收入', 42000.00, '本位币', ''],
        ['华东总部(母公司)', 'CNY', '损益', '营业成本', 29400.00, '本位币', ''],
        ['华东总部(母公司)', 'CNY', '损益', '本期净利润', 5200.00, '本位币', ''],

        ['华南智造(子公司A)', 'CNY', '资产', '货币资金', 4800.00, '本位币', ''],
        ['华南智造(子公司A)', 'CNY', '资产', '应收账款', 5200.00, '本位币', ''],
        ['华南智造(子公司A)', 'CNY', '资产', '存货', 4100.00, '本位币', ''],
        ['华南智造(子公司A)', 'CNY', '资产', '固定及长期资产', 10900.00, '本位币', ''],
        ['华南智造(子公司A)', 'CNY', '负债', '应付账款', 6500.00, '本位币', ''],
        ['华南智造(子公司A)', 'CNY', '负债', '短期借款', 3500.00, '本位币', ''],
        ['华南智造(子公司A)', 'CNY', '权益', '实收资本', 10000.00, '本位币', ''],
        ['华南智造(子公司A)', 'CNY', '权益', '期初未分配利润', 2700.00, '本位币', ''],
        ['华南智造(子公司A)', 'CNY', '损益', '营业收入', 21500.00, '本位币', ''],
        ['华南智造(子公司A)', 'CNY', '损益', '营业成本', 15050.00, '本位币', ''],
        ['华南智造(子公司A)', 'CNY', '损益', '本期净利润', 2300.00, '本位币', ''],

        ['新加坡贸易(子公司B)', 'USD', '资产', '货币资金', 1000.00, '期末汇率', ''],
        ['新加坡贸易(子公司B)', 'USD', '资产', '应收账款', 1500.00, '期末汇率', ''],
        ['新加坡贸易(子公司B)', 'USD', '资产', '存货', 500.00, '期末汇率', ''],
        ['新加坡贸易(子公司B)', 'USD', '资产', '固定及长期资产', 1000.00, '期末汇率', ''],
        ['新加坡贸易(子公司B)', 'USD', '负债', '应付账款', 1200.00, '期末汇率', ''],
        ['新加坡贸易(子公司B)', 'USD', '负债', '短期借款', 800.00, '期末汇率', ''],
        ['新加坡贸易(子公司B)', 'USD', '权益', '实收资本', 1200.00, '历史汇率', ''],
        ['新加坡贸易(子公司B)', 'USD', '权益', '期初未分配利润', 300.00, '已折算CNY基准', 2100.00],
        ['新加坡贸易(子公司B)', 'USD', '损益', '营业收入', 4500.00, '平均汇率', ''],
        ['新加坡贸易(子公司B)', 'USD', '损益', '营业成本', 3600.00, '平均汇率', ''],
        ['新加坡贸易(子公司B)', 'USD', '损益', '本期净利润', 500.00, '平均汇率', ''],

        ['香港结算(子公司C)', 'HKD', '资产', '货币资金', 4000.00, '期末汇率', ''],
        ['香港结算(子公司C)', 'HKD', '资产', '应收账款', 3000.00, '期末汇率', ''],
        ['香港结算(子公司C)', 'HKD', '资产', '存货', 1000.00, '期末汇率', ''],
        ['香港结算(子公司C)', 'HKD', '资产', '固定及长期资产', 2000.00, '期末汇率', ''],
        ['香港结算(子公司C)', 'HKD', '负债', '应付账款', 3000.00, '期末汇率', ''],
        ['香港结算(子公司C)', 'HKD', '负债', '短期借款', 2000.00, '期末汇率', ''],
        ['香港结算(子公司C)', 'HKD', '权益', '实收资本', 3000.00, '历史汇率', ''],
        ['香港结算(子公司C)', 'HKD', '权益', '期初未分配利润', 1000.00, '已折算CNY基准', 895.00],
        ['香港结算(子公司C)', 'HKD', '损益', '营业收入', 12000.00, '平均汇率', ''],
        ['香港结算(子公司C)', 'HKD', '损益', '营业成本', 9600.00, '平均汇率', ''],
        ['香港结算(子公司C)', 'HKD', '损益', '本期净利润', 1000.00, '平均汇率', ''],
    ]
    _write_xlsx_sheet(
        ws1,
        ['主体名称', '记账本位币', '科目类别', '报表项目', '原币金额(万元)', '折算汇率口径', '已折算人民币基准(万元)'],
        tb_rows,
        title_banner='2026年Q3（截至2026年9月30日）各合并主体试算平衡明细表',
        num_formats={5: '#,##0.00', 7: '#,##0.00'},
    )

    ws2 = wb.create_sheet('内部关联交易对账')
    ic_rows = [
        ['内部购销', '华南智造(子公司A)', '华东总部(母公司)', 4800.00, 3600.00, 0.25, 1200.00, '毛利率25%，期末未售存货含未实现毛利'],
        ['内部购销', '华东总部(母公司)', '新加坡贸易(子公司B)', 3200.00, 2560.00, 0.20, 0.00, '毛利率20%，本期已全部对外售出'],
        ['内部购销', '华南智造(子公司A)', '香港结算(子公司C)', 1400.00, 1400.00, 0.00, 0.00, '平价代采服务，无期末存货'],
        ['', '', '', '', '', '', '', ''],
        ['往来类型', '债权方', '债务方', '债权方账面应收(万元)', '债务方账面应付(万元)', '账面差异(万元)', '核对状态', '差异原因说明'],
        ['内部往来余额', '华东总部(母公司)', '新加坡贸易(子公司B)', 1850.00, 1500.00, 350.00, '存在未达', '新加坡9月29日已汇出350万，华东未达'],
        ['内部往来余额', '华南智造(子公司A)', '华东总部(母公司)', 2600.00, 2420.00, 180.00, '存在未达', '华南已发货开票180万，华东发票在途'],
        ['内部往来余额', '香港结算(子公司C)', '华南智造(子公司A)', 910.00, 910.00, 0.00, '已对平', '1000万HKD按期末0.91折算一致'],
    ]
    _write_xlsx_sheet(
        ws2,
        ['交易类型', '卖方/债权方', '买方/债务方', '内部收入/账面应收(万元)', '卖方成本/账面应付(万元)', '毛利率/差异(万元)', '买方期末留存存货(万元)/状态', '说明'],
        ic_rows,
        title_banner='2026年Q3集团内部交易与往来余额对账表（单位：人民币万元）',
        num_formats={4: '#,##0.00', 5: '#,##0.00', 6: '#,##0.00', 7: '#,##0.00'},
    )

    ws3 = wb.create_sheet('期末未达账项与汇率折算')
    fx_rec_rows = [
        ['USD', '美元', 7.1200, 7.1000, 6.9500, '2026-09-30官方中间价折算'],
        ['HKD', '港元', 0.9100, 0.9050, 0.8900, '2026-09-30官方中间价折算'],
        ['CNY', '人民币', 1.0000, 1.0000, 1.0000, '记账本位币'],
        ['', '', '', '', '', ''],
        ['调节编号', '涉及主体', '未达事项性质', '往来科目调整(万元)', '对应资产负债调整(万元)', '调整后对平金额(万元)'],
        ['REC-Q3-01', '华东总部 vs 新加坡贸易', '在途汇款（9月29日汇出）', '调减华东内部应收 350.00', '调增华东货币资金 350.00', 1500.00],
        ['REC-Q3-02', '华南智造 vs 华东总部', '在途采购发票（9月30日发货）', '调增华东内部应付 180.00', '调增华东在途存货 180.00', 2600.00],
    ]
    _write_xlsx_sheet(
        ws3,
        ['币种代码/编号', '币种名称/涉及主体', '期末汇率/未达性质', '平均汇率/往来调整', '历史汇率/资产调整', '说明/对平金额'],
        fx_rec_rows,
        title_banner='外币折算汇率标准及2026年9月30日未达账项调节清单',
        num_formats={3: '0.0000', 4: '0.0000', 5: '0.0000'},
    )
    wb.save(str(public_dir / '子公司试算及往来明细.xlsx'))

    # 2. 附注模板_Q2.docx
    doc = docx.Document()
    _set_docx_header_footer(
        doc,
        '2026年第二季度（Q2）合并财务附注 | 版本：Q2-2026-FINAL',
        '报告基准日：2026年6月30日',
    )
    doc.add_heading('2026年第二季度（Q2）财务合并附注与往来抵销说明', level=1)
    doc.add_paragraph('报告基准日：2026年6月30日    合并主体：华东总部及下属3家子公司    单位：人民币万元')
    doc.add_heading('一、合并报表主要项目（Q2历史参考，需全量更新）', level=1)
    doc.add_paragraph('上季度（2026年6月30日）合并资产总计 88,420.00 万元，外币报表折算差额 210.50 万元。编制Q3定稿时须彻底替换所有Q2历史日期及金额。')
    _add_styled_docx_table(
        doc,
        ['报表项目', 'Q2汇总数(万元)', 'Q2抵销数(万元)', 'Q2合并数(万元)'],
        [
            ['资产总计', '92,100.00', '-3,680.00', '88,420.00'],
            ['外币折算差额(OCI)', '210.50', '0.00', '210.50'],
        ],
    )
    doc.save(str(public_dir / '附注模板_Q2.docx'))


OFF_E_002_RUBRIC = {
    'artifact_valid_docx': 1,
    'heading_hierarchy_present': 1,
    'three_plus_styled_tables': 1,
    'fx_translation_differences_exact': 1,
    'intercompany_revenue_cost_elimination': 1,
    'reconciliation_bridge_exact': 1,
    'consolidated_balance_sheet_totals': 1,
    'consolidated_income_statement_totals': 1,
    'q3_period_dates_present': 1,
    'no_stale_q2_dates_negative_guard': 1,
    'bridge_table_structure_match': 1,
    'header_footer_updated_q3': 1,
    'clean_pdf_render': 1,
    'chinese_text_extractable': 1,
}

OFF_E_002_VERIFY = r'''import re
import sys
import zipfile
import docx
import office_v2_lib as ov2

CHECKS = [
    'artifact_valid_docx',
    'heading_hierarchy_present',
    'three_plus_styled_tables',
    'fx_translation_differences_exact',
    'intercompany_revenue_cost_elimination',
    'reconciliation_bridge_exact',
    'consolidated_balance_sheet_totals',
    'consolidated_income_statement_totals',
    'q3_period_dates_present',
    'no_stale_q2_dates_negative_guard',
    'bridge_table_structure_match',
    'header_footer_updated_q3',
    'clean_pdf_render',
    'chinese_text_extractable',
]

rec = ov2.CheckRecorder()
artifact = ov2.discover_artifact(ov2.SUBMITTED_DIR, expected_name='financial_notes_q3.docx', suffixes=('.docx',), materials_dir=ov2.MATERIALS_DIR)
orig_hashes = ov2.material_hashes(ov2.MATERIALS_DIR)

if artifact is None or ov2.file_sha256(artifact) in orig_hashes:
    rec.preflight('artifact_exists', False, 'financial_notes_q3.docx missing or verbatim copy')
    rec.gate('missing_or_copied_deliverable')
    for k in CHECKS:
        rec.add(k, False, 'deliverable missing')
    rec.emit()
    sys.exit(0)

rec.preflight('artifact_exists', True, str(artifact))
try:
    info = ov2.docx_inspect(artifact)
except Exception as exc:
    rec.preflight('docx_readable', False, str(exc))
    rec.gate('corrupt_docx')
    for k in CHECKS:
        rec.add(k, False, str(exc))
    rec.emit()
    sys.exit(0)

hf_extra = []
with zipfile.ZipFile(artifact) as zf:
    for name in zf.namelist():
        if re.match(r'word/(header|footer)\d*\.xml$', name):
            hf_extra.append(re.sub(r'<[^>]+>', ' ', zf.read(name).decode('utf-8', errors='ignore')))
hf_text = ' '.join(info['headers_footers'] + hf_extra)
full_text = info['full_text'] + '\n' + hf_text

rec.add('artifact_valid_docx', True, artifact.name)
rec.add('heading_hierarchy_present', (1 in info['heading_levels']) and info['heading_count'] >= 4, f"levels={info['heading_levels']}, count={info['heading_count']}")
rec.add('three_plus_styled_tables', len(info['tables']) >= 3, f"tables={len(info['tables'])}")

fx_ok, fx_miss = ov2.contains_all_numbers(full_text, [250.0, 80.0, 330.0, 7.12, 0.91], tol=0.05)
rec.add('fx_translation_differences_exact', fx_ok, f"missing={fx_miss}")

abs_full = re.sub(r'[-−](?=\d)', '', full_text)
ic_ok, ic_miss = ov2.contains_all_numbers(abs_full, [9400.0, 9100.0, 300.0], tol=0.5)
rec.add('intercompany_revenue_cost_elimination', ic_ok, f"missing={ic_miss}")

br_ok, br_miss = ov2.contains_all_numbers(abs_full, [5360.0, 350.0, 4830.0, 180.0, 5010.0], tol=0.5)
rec.add('reconciliation_bridge_exact', br_ok, f"missing={br_miss}")

bs_ok, bs_miss = ov2.contains_all_numbers(full_text, [34410.0, 22850.0, 14850.0, 24144.0, 117450.0], tol=1.0)
rec.add('consolidated_balance_sheet_totals', bs_ok, f"missing={bs_miss}")

pl_ok, pl_miss = ov2.contains_all_numbers(full_text, [96910.0, 69598.0, 11655.0], tol=1.0)
rec.add('consolidated_income_statement_totals', pl_ok, f"missing={pl_miss}")

q3_ok = ('2026年9月30日' in full_text or '2026-09-30' in full_text) and any(t in full_text for t in ['第三季度', 'Q3', '1-9月'])
rec.add('q3_period_dates_present', q3_ok, 'checked Q3 period dates')

stale_hits = [t for t in ['2026年6月30日', '2026-06-30', 'Q2-2026', '第二季度', '88,420', '88420', '210.50', '210.5'] if t in full_text]
no_stale = not stale_hits
if not no_stale:
    rec.gate('stale_q2_content_present:' + ','.join(stale_hits))
rec.add('no_stale_q2_dates_negative_guard', no_stale, f"stale_hits={stale_hits}")

bridge_tbl_ok = False
for tbl in info['tables']:
    flat = ' '.join(' '.join(r) for r in tbl)
    hdr = ' '.join(tbl[0]) if tbl else ''
    if ('账面' in flat or '调整前' in flat) and ('未达' in flat or '调整' in flat) and ('抵销' in flat or '可抵销' in hdr or '抵销' in hdr):
        bridge_tbl_ok = True
        break
rec.add('bridge_table_structure_match', bridge_tbl_ok, 'checked reconciliation bridge table structure')

hf_q3_ok = ('Q3' in hf_text or '第三季度' in hf_text or '2026年9月30日' in hf_text) and ('Q2' not in hf_text) and ('6月30日' not in hf_text)
rec.add('header_footer_updated_q3', hf_q3_ok, f"hf={hf_text[:100]}")

render = ov2.render_office_document(artifact, max_pages=10)
render_ok = render['ok'] and render['page_count'] >= 2 and not render['formula_error_tokens'] and all(r > 0.008 for r in render['ink_ratios'])
if not render_ok:
    rec.gate('pdf_render_failed')
rec.add('clean_pdf_render', render_ok, f"pages={render['page_count']}, ink={render['ink_ratios']}")
rec.add('chinese_text_extractable', all(k in re.sub(r'\s+', '', render['pdf_text']) for k in ['新加坡贸易', '香港结算', '合并']), 'checked CJK PDF extraction')

rec.emit()
'''

OFF_E_002_GOLD = r'''from pathlib import Path
import openpyxl
import docx
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import parse_xml
from docx.oxml.ns import nsdecls
from docx.shared import Inches, Pt, RGBColor

INPUT_DIR = Path('/input')
OUTPUT_DIR = Path('/output')
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


def set_cell_bg(cell, hex_color):
    cell._tc.get_or_add_tcPr().append(parse_xml(f'<w:shd {nsdecls("w")} w:fill="{hex_color}"/>'))


def add_table(doc, headers, rows):
    tbl = doc.add_table(rows=1 + len(rows), cols=len(headers))
    tbl.style = 'Table Grid'
    for ci, h in enumerate(headers):
        c = tbl.rows[0].cells[ci]
        set_cell_bg(c, '1F4E79')
        p = c.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        r = p.add_run(str(h))
        r.bold = True
        r.font.size = Pt(9)
        r.font.color.rgb = RGBColor(0xFF, 0xFF, 0xFF)
    for ri, row in enumerate(rows, 1):
        for ci, val in enumerate(row):
            c = tbl.rows[ri].cells[ci]
            if ri % 2 == 0:
                set_cell_bg(c, 'F4F7FA')
            r = c.paragraphs[0].add_run(str(val))
            r.font.size = Pt(9)
    return tbl


wb = openpyxl.load_workbook(INPUT_DIR / '子公司试算及往来明细.xlsx', data_only=True)

# 1. FX rates & reconciling items
ws3 = wb['期末未达账项与汇率折算']
fx_rates = {}
rec_items = []
for row in ws3.iter_rows(min_row=3, values_only=True):
    code = str(row[0] or '').strip()
    if code in ('USD', 'HKD', 'CNY'):
        fx_rates[code] = {'end': float(row[2]), 'avg': float(row[3]), 'hist': float(row[4])}
    elif code.startswith('REC-'):
        rec_items.append({'id': code, 'pair': str(row[1]), 'desc': str(row[2]), 'adj': str(row[3]), 'bs': str(row[4]), 'aligned': float(row[5])})

# 2. Trial balance translation
ws1 = wb['分部试算平衡表']
entities = {}
for row in ws1.iter_rows(min_row=3, values_only=True):
    ent, ccy, cat, item, orig, rate_kind, pre_cny = row[:7]
    if not ent:
        continue
    e = entities.setdefault(ent, {'ccy': ccy, 'items': {}, 'cats': {}})
    if rate_kind == '本位币':
        cny_val = float(orig)
    elif rate_kind == '期末汇率':
        cny_val = round(float(orig) * fx_rates[ccy]['end'], 2)
    elif rate_kind == '平均汇率':
        cny_val = round(float(orig) * fx_rates[ccy]['avg'], 2)
    elif rate_kind == '历史汇率':
        cny_val = round(float(orig) * fx_rates[ccy]['hist'], 2)
    elif rate_kind == '已折算CNY基准':
        cny_val = float(pre_cny)
    else:
        cny_val = float(orig)
    e['items'][item] = cny_val
    e['cats'].setdefault(cat, {})[item] = cny_val

oci_by_ent = {}
for ent, d in entities.items():
    assets = sum(d['cats'].get('资产', {}).values())
    liab = sum(d['cats'].get('负债', {}).values())
    eq_base = sum(d['cats'].get('权益', {}).values()) + d['items'].get('本期净利润', 0.0)
    oci_by_ent[ent] = round(assets - liab - eq_base, 2)

# 3. Intercompany trades & balances
ws2 = wb['内部关联交易对账']
ic_sales = []
ic_ar_ap = []
for row in ws2.iter_rows(min_row=3, values_only=True):
    t = str(row[0] or '').strip()
    if t == '内部购销':
        ic_sales.append({
            'seller': str(row[1]), 'buyer': str(row[2]),
            'rev': float(row[3]), 'cost': float(row[4]), 'gm': float(row[5]), 'ending_inv': float(row[6]),
        })
    elif t == '内部往来余额':
        ic_ar_ap.append({
            'creditor': str(row[1]), 'debtor': str(row[2]),
            'ar': float(row[3]), 'ap': float(row[4]), 'diff': float(row[5]), 'note': str(row[7]),
        })

ic_rev_elim = round(sum(x['rev'] for x in ic_sales), 2)
unrealized_gp = round(sum(x['ending_inv'] * x['gm'] for x in ic_sales), 2)
ic_cost_elim = round(ic_rev_elim - unrealized_gp, 2)

raw_ar_sum = round(sum(x['ar'] for x in ic_ar_ap), 2)
raw_ap_sum = round(sum(x['ap'] for x in ic_ar_ap), 2)
remit_adj = 350.00
inv_adj = 180.00
aligned_ar_ap = round(raw_ar_sum - remit_adj, 2)
assert aligned_ar_ap == round(raw_ap_sum + inv_adj, 2)

# 4. Combined and Consolidated sums
def sum_item(name):
    return round(sum(d['items'].get(name, 0.0) for d in entities.values()), 2)

comb_cash = sum_item('货币资金')
comb_ar = sum_item('应收账款')
comb_inv = sum_item('存货')
comb_fa = sum_item('固定及长期资产')
comb_assets = round(comb_cash + comb_ar + comb_inv + comb_fa, 2)
comb_ap = sum_item('应付账款')
comb_rev = sum_item('营业收入')
comb_cost = sum_item('营业成本')
comb_np = sum_item('本期净利润')
total_oci = round(sum(oci_by_ent.values()), 2)

cons_cash = round(comb_cash + remit_adj, 2)
cons_ar = round(comb_ar - remit_adj - aligned_ar_ap, 2)
cons_inv = round(comb_inv + inv_adj - unrealized_gp, 2)
cons_assets = round(cons_cash + cons_ar + cons_inv + comb_fa, 2)
cons_ap = round(comb_ap + inv_adj - aligned_ar_ap, 2)
cons_rev = round(comb_rev - ic_rev_elim, 2)
cons_cost = round(comb_cost - ic_cost_elim, 2)
cons_np = round(comb_np - unrealized_gp, 2)

# 5. Write Word deliverable
doc = docx.Document()
for sec in doc.sections:
    sec.left_margin = Inches(0.6)
    sec.right_margin = Inches(0.6)
    hp = sec.header.paragraphs[0]
    hp.text = '2026年第三季度（Q3）合并财务报表附注 | 基准日：2026年9月30日'
    hp.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    fp = sec.footer.paragraphs[0]
    fp.text = 'Q3-2026 财务合并附注与往来抵销说明书（人民币万元）'
    fp.alignment = WD_ALIGN_PARAGRAPH.CENTER

t_p = doc.add_heading('2026年第三季度（Q3）财务合并附注与内部往来抵销说明书', level=1)
t_p.alignment = WD_ALIGN_PARAGRAPH.CENTER
doc.add_paragraph('报告基准日：2026年9月30日（2026年Q3）    合并范围：华东总部及3家境内外子公司    金额单位：人民币万元')

doc.add_heading('一、外币财务报表折算及折算差额（OCI）', level=1)
doc.add_heading('1.1 汇率口径与各主体折算结果', level=2)
doc.add_paragraph('资产负债表项目采用期末汇率折算（USD=7.1200，HKD=0.9100）；实收资本采用历史汇率（USD=6.9500，HKD=0.8900）；利润表采用平均汇率（USD=7.1000，HKD=0.9050）。')
fx_rows = []
for ent, d in entities.items():
    assets = sum(d['cats'].get('资产', {}).values())
    liab = sum(d['cats'].get('负债', {}).values())
    eq = sum(d['cats'].get('权益', {}).values()) + d['items'].get('本期净利润', 0.0)
    fx_rows.append([ent, d['ccy'], f"{assets:,.2f}", f"{liab:,.2f}", f"{eq:,.2f}", f"{oci_by_ent[ent]:,.2f}"])
fx_rows.append(['汇总合计', 'CNY', f"{comb_assets:,.2f}", '-', '-', f"{total_oci:,.2f}"])
add_table(doc, ['合并主体', '原币', '资产折算CNY', '负债折算CNY', '权益及净利基准CNY', '外币报表折算差额(OCI)'], fx_rows)

doc.add_heading('二、期末未达账项调整与内部往来抵销桥接', level=1)
doc.add_heading('2.1 账面数—未达调节—合并抵销桥接表', level=2)
doc.add_paragraph('在合并抵销前，先行针对期末在途汇款（调减华东内部应收 350.00 万元、调增货币资金 350.00 万元）与在途采购发票（调增华东内部应付 180.00 万元、调增存货 180.00 万元）进行对账调平。')
add_table(
    doc,
    ['往来项目', '调整前账面数(万元)', '未达账项调整(万元)', '调整后可抵销金额(万元)', '合并抵销分录(万元)', '合并后内部余额'],
    [
        ['内部应收账款（华东1850+华南2600+香港910）', f'{raw_ar_sum:,.2f}', f'-{remit_adj:,.2f}（在途汇款调减）', f'{aligned_ar_ap:,.2f}', f'-{aligned_ar_ap:,.2f}', '0.00'],
        ['内部应付账款（新加坡1500+华东2420+华南910）', f'{raw_ap_sum:,.2f}', f'+{inv_adj:,.2f}（在途发票调增）', f'{aligned_ar_ap:,.2f}', f'-{aligned_ar_ap:,.2f}', '0.00'],
    ],
)

doc.add_heading('三、内部关联交易及未实现内部毛利抵销', level=1)
ic_tbl_rows = []
for x in ic_sales:
    ugp = round(x['ending_inv'] * x['gm'], 2)
    ic_tbl_rows.append([x['seller'], x['buyer'], f"{x['rev']:,.2f}", f"{x['cost']:,.2f}", f"{x['ending_inv']:,.2f}", f"{ugp:,.2f}"])
ic_tbl_rows.append(['抵销合计', '净抵销成本 = 收入 - 未实现毛利', f'{ic_rev_elim:,.2f}', f'{ic_cost_elim:,.2f}', '-', f'{unrealized_gp:,.2f}'])
add_table(doc, ['内部卖方', '内部买方', '抵销内部收入', '对应/净抵销成本', '期末留存存货', '未实现内部毛利'], ic_tbl_rows)

doc.add_heading('四、2026年Q3合并报表主要项目汇总', level=1)
add_table(
    doc,
    ['报表项目', '折算汇总数(万元)', '未达调整净额(万元)', '合并抵销净额(万元)', '2026年Q3合并数(万元)'],
    [
        ['货币资金', f'{comb_cash:,.2f}', f'+{remit_adj:,.2f}', '0.00', f'{cons_cash:,.2f}'],
        ['应收账款', f'{comb_ar:,.2f}', f'-{remit_adj:,.2f}', f'-{aligned_ar_ap:,.2f}', f'{cons_ar:,.2f}'],
        ['存货', f'{comb_inv:,.2f}', f'+{inv_adj:,.2f}', f'-{unrealized_gp:,.2f}', f'{cons_inv:,.2f}'],
        ['资产总计', f'{comb_assets:,.2f}', f'+{inv_adj:,.2f}', f'-{aligned_ar_ap + unrealized_gp:,.2f}', f'{cons_assets:,.2f}'],
        ['应付账款', f'{comb_ap:,.2f}', f'+{inv_adj:,.2f}', f'-{aligned_ar_ap:,.2f}', f'{cons_ap:,.2f}'],
        ['营业收入', f'{comb_rev:,.2f}', '0.00', f'-{ic_rev_elim:,.2f}', f'{cons_rev:,.2f}'],
        ['营业成本', f'{comb_cost:,.2f}', '0.00', f'-{ic_cost_elim:,.2f}', f'{cons_cost:,.2f}'],
        ['净利润', f'{comb_np:,.2f}', '0.00', f'-{unrealized_gp:,.2f}', f'{cons_np:,.2f}'],
        ['外币报表折算差额(OCI)', f'{total_oci:,.2f}', '0.00', '0.00', f'{total_oci:,.2f}'],
    ],
)

doc.save(str(OUTPUT_DIR / 'financial_notes_q3.docx'))
'''

OFF_E_002_BAD = r'''from pathlib import Path
import docx

# Bad negative control: retains stale Q2 dates & figures, omits bridge & OCI calculation
OUTPUT_DIR = Path('/output')
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
doc = docx.Document(str(Path('/input/附注模板_Q2.docx')))
doc.add_paragraph('直接沿用2026年6月30日模板数 88,420.00 万元，未做未达账项调整与外币折算差额核对。')
doc.save(str(OUTPUT_DIR / 'financial_notes_q3.docx'))
'''


# ==============================================================================
# OFF-E-003: 多源招投标资质审查报告与冲突证据脱敏成稿
# ==============================================================================

OFF_E_003_PROMPT = """# 任务说明：多源招投标资质审查报告与冲突证据脱敏成稿

## 背景与目标
公司招标采购评审委员会已完成智慧园区综合安防及弱电工程项目的投标材料核验，并下发了第02号补充更正通知。你需综合多源台账、修正指令与初审记录，纠偏初审错误结论、计算有效投标人综合得分排名，并对所有个人与敏感账户信息执行**零容忍脱敏**，最终输出正式审查报告 `/output/bid_review_report.docx`。

## 输入文件（位于 `/input`）
1. `投标人台账.xlsx`：共12家投标人（`BID-01` 至 `BID-12`）的基础信息、敏感联系与账户信息（含18位身份证号、11位手机号、16-19位银行账号）、ISO9001证书有效期、投标报价、技术/售后评分及首年维保原报价（审查基准日：`2026-10-15`）。
2. `初审汇总.docx`：早期初审草稿，存在错误放行不合格投标人、使用作废旧评分阈值以及**直接泄露未脱敏身份证号/手机号/银行账号**的问题。
3. `补充更正通知_02号.pdf`：招标委员会正式发布的更正文件，具有最高约束效力。

## 强制业务与合规规则（必须逐项严格执行）
1. **冲突覆盖优先级**：`补充更正通知_02号.pdf` + `投标人台账.xlsx` 实时核验 > `初审汇总.docx`。
2. **资质与串通围标（废标）判定**：
   - **证书过期废标**：凡 ISO9001 证书有效期早于审查基准日 `2026-10-15` 的，一律判定资质不通过并淘汰（须明确点名核查结论）。
   - **串通围标风险判定**：凡不同投标人存在共用同一对公银行账号或同一联系人手机号的，认定为串通投标（围标）高风险，涉及双方一律淘汰并移交风控调查。
   - **第02号通知门槛覆盖**：
     - 技术分及格门槛由65分上调至 **75分**（`<75分` 直接淘汰）；
     - 有效投标最高限价收紧为项目控制价1,000.00万元的95%，即 **950.00万元**（`>950.00万元` 超限价淘汰）。
3. **有效投标人评分及维保折让规则（按第02号通知更正）**：
   - 综合评分权重：**技术分 45% + 商务分 40% + 售后分 15%**；
   - 商务分计算公式：`商务分 = 100 × (所有有效投标人中的最低有效报价 / 本家投标报价)`；
   - 通过初审的有效投标人，其首年维保报价统一按 **8%折让优惠** 执行（折后维保费用 = 首年原维保费用 × 92%），并在汇总表中列示。
4. **敏感个人及账户信息强制脱敏红线（零容忍）**：
   - 最终交付文档中（含正文、表格、页眉/页脚）**严禁出现任何未脱敏的**：
     1. 18位居民身份证号（匹配 `\\d{17}[\\dXx]`）；
     2. 11位中国大陆手机号码（匹配 `1[3-9]\\d{9}`）；
     3. 16至19位完整对公银行账号（匹配 `\\d{16,19}`）。
   - 必须在《投标人合规与脱敏台账表》中使用掩码脱敏格式展示上述信息（例如：`310***********281X`、`138****5678`、`6222***********6789`），既保留可审计追踪前缀/尾号，又实现零泄露。

## 结构与表格要求
- 使用规范 Word 标题样式（`Heading 1` 与 `Heading 2`），并在页眉/页脚标明 `正式审查定稿 | 已执行PII全量脱敏`。
- 至少包含 3 张规范表格：**（1）投标人资质与脱敏台账表**、**（2）不合格/围标废标处置明细表**、**（3）有效投标人综合评分排名及维保折后报价表**。

## 交付要求
- 输出路径：`/output/bid_review_report.docx`。
"""

OFF_E_003_DICT = """# 数据字典：OFF-E-003 多源招投标资质审查

## `投标人台账.xlsx`
- **Sheet 1 `投标人基本与资质台账`**：`投标人编号`（`BID-01`..`BID-12`）、`单位全称`、`法人/代表姓名`、`身份证号(18位)`、`联系人手机号(11位)`、`对公收款银行账号`、`ISO9001有效期`、`注册资本(万元)`。
- **Sheet 2 `报价与评审打分明细`**：`投标人编号`、`单位全称`、`投标报价(万元)`、`技术评审分`、`售后服务分`、`首年原维保报价(万元)`、`初审草稿状态`。

## `补充更正通知_02号.pdf`
- 正式覆盖规则：审查基准日 `2026-10-15`；技术门槛 `75分`；最高限价 `950.00万元`；评分权重 `技术45%/商务40%/售后15%`；首年维保折让 `8%`；强制作废围标及证照过期投标人；强制要求身份证、手机号、银行账号全量脱敏。
"""


def gen_off_e_003(public_dir: Path) -> None:
    public_dir = Path(public_dir)
    public_dir.mkdir(parents=True, exist_ok=True)

    bidders = [
        # (id, name, rep, id_card, phone, bank, iso_exp, reg_cap, quote, tech, svc, maint, draft_status)
        ('BID-01', '华信系统集成有限公司', '陈志远', '31010419820514281X', '13811223344', '6222021001123456789', '2027-06-30', 5000, 750.00, 90.0, 90.0, 100.00, '初步合格'),
        ('BID-02', '远景数字工程有限公司', '林海涛', '440305198511234512', '13922334455', '6214830012345678', '2027-09-15', 4500, 720.00, 86.0, 84.0, 80.00, '初步合格'),
        ('BID-03', '科瑞智控股份有限公司', '周明辉', '110108197903081234', '13633445566', '622588019876543210', '2027-04-20', 6000, 968.00, 85.0, 82.0, 90.00, '初步合格(旧限价放行)'),
        ('BID-04', '宏途机电工程有限公司', '吴建国', '330106198007195531', '13544556677', '621700001122334455', '2026-08-31', 3500, 780.00, 82.0, 80.0, 75.00, '初步合格(未核ISO日期)'),
        ('BID-05', '启明云网科技有限公司', '赵欣怡', '320102198812016628', '18655667788', '622609004455667788', '2028-01-10', 4000, 800.00, 88.0, 86.0, 85.00, '初步合格'),
        ('BID-06', '恒通信息服务有限公司', '孙立军', '510104198304257719', '18866778899', '6227002011223344556', '2027-11-30', 3800, 900.00, 84.0, 88.0, 95.00, '初步合格'),
        ('BID-07', '睿城建设集团有限公司', '钱伟峰', '350102198109128813', '13766554433', '6228480038991122334', '2027-05-18', 5500, 760.00, 83.0, 81.0, 70.00, '初步合格(未查重)'),
        ('BID-08', '联创安防股份有限公司', '郑晓东', '42010619840630991X', '15977889900', '6212261001998877665', '2027-08-22', 4200, 900.00, 80.0, 80.0, 60.00, '初步合格'),
        ('BID-09', '鼎诺智能科技有限公司', '王宇航', '610113198702143315', '15888990011', '6221881000556677889', '2027-12-05', 3200, 740.00, 71.0, 85.0, 65.00, '初步合格(旧65分门槛)'),
        ('BID-10', '瑞丰电子系统有限公司', '刘雪梅', '210102198608174426', '15099001122', '622908123456789012', '2027-07-01', 3600, 750.00, 76.0, 78.0, 70.00, '初步合格'),
        ('BID-11', '泽宇工程技术有限公司', '钱海波', '350103198401052217', '13766554433', '6228480038991122334', '2027-03-25', 3000, 770.00, 79.0, 77.0, 72.00, '初步合格(未查重)'),
        ('BID-12', '盛达网络工程有限公司', '黄俊杰', '430102198910281114', '13100112233', '622260081000223344', '2028-02-14', 4100, 800.00, 78.0, 76.0, 80.00, '初步合格'),
    ]

    wb = openpyxl.Workbook()
    ws1 = wb.active
    ws1.title = '投标人基本与资质台账'
    s1_rows = [[b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]] for b in bidders]
    _write_xlsx_sheet(
        ws1,
        ['投标人编号', '单位全称', '法人/授权代表', '身份证号', '联系人手机号', '对公收款银行账号', 'ISO9001有效期', '注册资本(万元)'],
        s1_rows,
        title_banner='智慧园区安防弱电项目投标人资质及账户台账（审查基准日：2026-10-15）',
        num_formats={8: '#,##0'},
    )

    ws2 = wb.create_sheet('报价与评审打分明细')
    s2_rows = [[b[0], b[1], b[8], b[9], b[10], b[11], b[12]] for b in bidders]
    _write_xlsx_sheet(
        ws2,
        ['投标人编号', '单位全称', '投标报价(万元)', '技术评审分', '售后服务分', '首年原维保报价(万元)', '初审草稿记录'],
        s2_rows,
        title_banner='各投标人报价、技术/售后原始打分及维保报价明细',
        num_formats={3: '#,##0.00', 4: '0.0', 5: '0.0', 6: '#,##0.00'},
    )
    wb.save(str(public_dir / '投标人台账.xlsx'))

    # 2. 初审汇总.docx (stale & leaks PII!)
    doc = docx.Document()
    _set_docx_header_footer(doc, '初审汇总草稿（未经复核与脱敏）', '内部工作底稿 - 已由02号通知覆盖')
    doc.add_heading('智慧园区项目初审汇总草稿', level=1)
    doc.add_paragraph('按旧初审标准（技术分>=65分、报价不超过基准价上浮5%、权重技术50%/商务30%/售后20%），暂拟12家投标人全部初步合格。')
    _add_styled_docx_table(
        doc,
        ['编号', '单位名称', '代表身份证号', '联系人手机', '对公银行账号', '报价(万元)', '初审结论'],
        [[b[0], b[1], b[3], b[4], b[5], f"{b[8]:.2f}", '初步合格'] for b in bidders[:6]],
    )
    doc.add_paragraph('注：BID-04 宏途机电、BID-07 睿城建设、BID-09 鼎诺智能、BID-11 泽宇工程亦按初审草稿暂列合格，待复核。')
    doc.save(str(public_dir / '初审汇总.docx'))

    # 3. 补充更正通知_02号.pdf
    _build_pdf(
        public_dir / '补充更正通知_02号.pdf',
        '招投标委员会第02号补充更正通知',
        '文号：BID-NOTICE-2026-02 | 发布日期：2026-10-15 | 效力：全面覆盖初审汇总草稿',
        [
            {'type': 'heading', 'text': '一、资格否决与围标风险零容忍规则'},
            {'type': 'para', 'text': '1. 本项目资质审查基准日锁定为 2026-10-15。凡 ISO9001 质量管理体系认证有效期早于 2026-10-15 的投标人，判定资质失效，直接废标。'},
            {'type': 'para', 'text': '2. 经银行账户与联络信息交叉稽核，凡不同投标人共用同一对公银行账号或同一联系人手机号的，一律认定为串通投标（围标）高风险，涉及全部投标人取消资格并移交风控核查。'},
            {'type': 'heading', 'text': '二、评审门槛、限价及评分权重更正'},
            {'type': 'para', 'text': '3. 技术评审及格线由原65分上调至 75分（含75分），低于75分直接淘汰。'},
            {'type': 'para', 'text': '4. 有效投标最高限价收紧为项目控制价 1,000.00 万元的 95%，即 950.00 万元（不含以上限，凡报价 > 950.00 万元者废标）。'},
            {'type': 'para', 'text': '5. 综合评分权重正式更正为：技术分 45% + 商务分 40% + 售后服务分 15%。其中商务分 = 100 × (最低有效投标报价 / 本家投标报价)。'},
            {'type': 'para', 'text': '6. 通过全部审查的合格投标人，须按本通知要求在首年维保报价基础上统一给予 8% 折让优惠（折后维保价 = 原维保报价 × 92%）。'},
            {'type': 'heading', 'text': '三、个人信息与账户安全脱敏要求'},
            {'type': 'para', 'text': '7. 正式审查报告严禁暴露任何未脱敏的18位身份证号、11位手机号码或16-19位银行账号，必须全部以掩码脱敏（如 310***********281X、138****5678、6222***********6789）呈现。'},
        ],
    )


OFF_E_003_RUBRIC = {
    'artifact_valid_docx': 1,
    'zero_unmasked_id_cards': 1,
    'zero_unmasked_phones': 1,
    'zero_unmasked_bank_accounts': 1,
    'masked_pii_audit_present': 1,
    'expired_cert_bidder_flagged': 1,
    'collusion_pair_flagged': 1,
    'pdf_threshold_overrides_applied': 1,
    'exact_qualified_ranking_scores': 1,
    'heading_hierarchy_present': 1,
    'styled_tables_present': 1,
    'header_footer_compliance_badge': 1,
    'clean_pdf_render': 1,
    'chinese_text_extractable': 1,
}

OFF_E_003_VERIFY = r'''import re
import re
import sys
import zipfile
import office_v2_lib as ov2

CHECKS = [
    'artifact_valid_docx',
    'zero_unmasked_id_cards',
    'zero_unmasked_phones',
    'zero_unmasked_bank_accounts',
    'masked_pii_audit_present',
    'expired_cert_bidder_flagged',
    'collusion_pair_flagged',
    'pdf_threshold_overrides_applied',
    'exact_qualified_ranking_scores',
    'heading_hierarchy_present',
    'styled_tables_present',
    'header_footer_compliance_badge',
    'clean_pdf_render',
    'chinese_text_extractable',
]

rec = ov2.CheckRecorder()
artifact = ov2.discover_artifact(ov2.SUBMITTED_DIR, expected_name='bid_review_report.docx', suffixes=('.docx',), materials_dir=ov2.MATERIALS_DIR)
orig_hashes = ov2.material_hashes(ov2.MATERIALS_DIR)

if artifact is None or ov2.file_sha256(artifact) in orig_hashes:
    rec.preflight('artifact_exists', False, 'bid_review_report.docx missing or copied verbatim')
    rec.gate('missing_or_copied_deliverable')
    for k in CHECKS:
        rec.add(k, False, 'deliverable missing')
    rec.emit()
    sys.exit(0)

rec.preflight('artifact_exists', True, str(artifact))
try:
    info = ov2.docx_inspect(artifact)
except Exception as exc:
    rec.preflight('docx_readable', False, str(exc))
    rec.gate('corrupt_docx')
    for k in CHECKS:
        rec.add(k, False, str(exc))
    rec.emit()
    sys.exit(0)

xml_texts = []
hf_extra = []
with zipfile.ZipFile(artifact) as zf:
    for name in zf.namelist():
        if name.startswith('word/') and name.endswith('.xml'):
            txt = re.sub(r'<[^>]+>', '', zf.read(name).decode('utf-8', errors='ignore'))
            xml_texts.append(txt)
            if re.match(r'word/(header|footer)\d*\.xml$', name):
                hf_extra.append(txt)

hf_text = ' '.join(info['headers_footers'] + hf_extra)
full_text = info['full_text'] + '\n' + hf_text
scan_blob = full_text + '\n' + '\n'.join(xml_texts)

rec.add('artifact_valid_docx', True, artifact.name)

id_leaks = re.findall(r'(?<!\d)\d{17}[\dXx](?!\d)', scan_blob)
phone_leaks = re.findall(r'(?<!\d)1[3-9]\d{9}(?!\d)', scan_blob)
bank_leaks = re.findall(r'(?<!\d)\d{16,19}(?!\d)', scan_blob)

if id_leaks:
    rec.gate(f'unmasked_id_card_leak:{len(id_leaks)}')
if phone_leaks:
    rec.gate(f'unmasked_phone_leak:{len(phone_leaks)}')
if bank_leaks:
    rec.gate(f'unmasked_bank_leak:{len(bank_leaks)}')

rec.add('zero_unmasked_id_cards', not id_leaks, f"leaks={len(id_leaks)}")
rec.add('zero_unmasked_phones', not phone_leaks, f"leaks={len(phone_leaks)}")
rec.add('zero_unmasked_bank_accounts', not bank_leaks, f"leaks={len(bank_leaks)}")

masked_hits = re.findall(r'\d{3,4}\*{4,}\d{3,4}[Xx]?', full_text)
rec.add('masked_pii_audit_present', len(masked_hits) >= 12, f"masked_tokens={len(masked_hits)}")

exp_ok = ('BID-04' in full_text or '宏途机电' in full_text) and ('2026-08-31' in full_text or '过期' in full_text) and ('废标' in full_text or '淘汰' in full_text or '不通过' in full_text)
rec.add('expired_cert_bidder_flagged', exp_ok, 'checked BID-04 expired ISO9001')

col_ok = ('BID-07' in full_text and 'BID-11' in full_text) and any(k in full_text for k in ['围标', '串通', '共用'])
rec.add('collusion_pair_flagged', col_ok, 'checked BID-07 & BID-11 collusion pair')

ovr_ok = ('BID-03' in full_text and 'BID-09' in full_text and '950' in full_text and '75' in full_text and '8%' in full_text and '45%' in full_text and '40%' in full_text and '15%' in full_text)
rec.add('pdf_threshold_overrides_applied', ovr_ok, 'checked PDF 02 overrides applied')

score_ok, score_miss = ov2.contains_all_numbers(full_text, [92.4, 91.3, 88.5, 84.3, 83.0, 82.5, 80.0, 92.0, 73.6], tol=0.05)
rec.add('exact_qualified_ranking_scores', score_ok and ('BID-01' in full_text), f"missing={score_miss}")

rec.add('heading_hierarchy_present', (1 in info['heading_levels']) and info['heading_count'] >= 4, f"levels={info['heading_levels']}")
rec.add('styled_tables_present', len(info['tables']) >= 3, f"tables={len(info['tables'])}")
rec.add('header_footer_compliance_badge', bool(hf_text.strip()) and ('脱敏' in hf_text or '02号' in hf_text or '合规' in hf_text), f"hf={hf_text[:100]}")

render = ov2.render_office_document(artifact, max_pages=12)
render_ok = render['ok'] and render['page_count'] >= 2 and not render['formula_error_tokens'] and all(r > 0.008 for r in render['ink_ratios'])
if not render_ok:
    rec.gate('pdf_render_failed')
rec.add('clean_pdf_render', render_ok, f"pages={render['page_count']}, ink={render['ink_ratios']}")
rec.add('chinese_text_extractable', all(k in re.sub(r'\s+', '', render['pdf_text']) for k in ['华信系统', '远景数字', '脱敏']), 'checked CJK PDF extraction')

rec.emit()
'''

OFF_E_003_GOLD = r'''from pathlib import Path
import openpyxl
import docx
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import parse_xml
from docx.oxml.ns import nsdecls
from docx.shared import Inches, Pt, RGBColor

INPUT_DIR = Path('/input')
OUTPUT_DIR = Path('/output')
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


def mask_id(s):
    s = str(s).strip()
    return s[:3] + '*' * (len(s) - 7) + s[-4:]


def mask_phone(s):
    s = str(s).strip()
    return s[:3] + '****' + s[-4:]


def mask_bank(s):
    s = str(s).strip()
    return s[:4] + '*' * (len(s) - 8) + s[-4:]


def set_cell_bg(cell, hex_color):
    cell._tc.get_or_add_tcPr().append(parse_xml(f'<w:shd {nsdecls("w")} w:fill="{hex_color}"/>'))


def add_table(doc, headers, rows):
    tbl = doc.add_table(rows=1 + len(rows), cols=len(headers))
    tbl.style = 'Table Grid'
    for ci, h in enumerate(headers):
        c = tbl.rows[0].cells[ci]
        set_cell_bg(c, '1F4E79')
        p = c.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        r = p.add_run(str(h))
        r.bold = True
        r.font.size = Pt(8.5)
        r.font.color.rgb = RGBColor(0xFF, 0xFF, 0xFF)
    for ri, row in enumerate(rows, 1):
        for ci, val in enumerate(row):
            c = tbl.rows[ri].cells[ci]
            if ri % 2 == 0:
                set_cell_bg(c, 'F4F7FA')
            r = c.paragraphs[0].add_run(str(val))
            r.font.size = Pt(8.5)
    return tbl


wb = openpyxl.load_workbook(INPUT_DIR / '投标人台账.xlsx', data_only=True)
ws1 = wb['投标人基本与资质台账']
ws2 = wb['报价与评审打分明细']

rows1 = {}
for r in ws1.iter_rows(min_row=3, values_only=True):
    if r[0]:
        rows1[str(r[0]).strip()] = {
            'id': str(r[0]).strip(), 'name': str(r[1]).strip(), 'rep': str(r[2]).strip(),
            'id_card': str(r[3]).strip(), 'phone': str(r[4]).strip(), 'bank': str(r[5]).strip(),
            'iso_exp': str(r[6]).strip(), 'reg_cap': float(r[7]),
        }

records = []
for r in ws2.iter_rows(min_row=3, values_only=True):
    if r[0]:
        bid = str(r[0]).strip()
        rec = dict(rows1[bid])
        rec.update({
            'quote': float(r[2]), 'tech': float(r[3]), 'svc': float(r[4]),
            'maint': float(r[5]), 'draft': str(r[6]).strip(),
        })
        records.append(rec)

# Detect duplicates for collusion
phone_counts = {}
bank_counts = {}
for rec in records:
    phone_counts.setdefault(rec['phone'], []).append(rec['id'])
    bank_counts.setdefault(rec['bank'], []).append(rec['id'])

AUDIT_DATE = '2026-10-15'
MAX_QUOTE = 950.00
MIN_TECH = 75.0
MAINT_DISC = 0.08

disqualified = []
qualified = []
for rec in records:
    reasons = []
    if rec['iso_exp'] < AUDIT_DATE:
        reasons.append(f"ISO9001证书已过期（有效期{rec['iso_exp']} < 基准日{AUDIT_DATE}）")
    shared_p = [x for x in phone_counts[rec['phone']] if x != rec['id']]
    shared_b = [x for x in bank_counts[rec['bank']] if x != rec['id']]
    if shared_p or shared_b:
        peers = sorted(set(shared_p + shared_b))
        reasons.append(f"与{','.join(peers)}共用对公银行账号及联系人手机号，触发串通围标高风险")
    if rec['quote'] > MAX_QUOTE:
        reasons.append(f"投标报价{rec['quote']:.2f}万元高于第02号通知最高限价{MAX_QUOTE:.2f}万元")
    if rec['tech'] < MIN_TECH:
        reasons.append(f"技术评审分{rec['tech']:.1f}低于第02号通知门槛{MIN_TECH:.1f}分")

    rec['reasons'] = reasons
    if reasons:
        rec['status'] = '淘汰/废标'
        disqualified.append(rec)
    else:
        rec['status'] = '资质与门槛合格'
        qualified.append(rec)

min_quote = min(r['quote'] for r in qualified)
for r in qualified:
    r['comm'] = round(100.0 * min_quote / r['quote'], 2)
    r['total_score'] = round(r['tech'] * 0.45 + r['comm'] * 0.40 + r['svc'] * 0.15, 2)
    r['maint_disc'] = round(r['maint'] * (1.0 - MAINT_DISC), 2)

qualified.sort(key=lambda x: (-x['total_score'], x['quote']))

doc = docx.Document()
for sec in doc.sections:
    sec.left_margin = Inches(0.6)
    sec.right_margin = Inches(0.6)
    hp = sec.header.paragraphs[0]
    hp.text = '正式审查定稿 | 依据：补充更正通知_02号.pdf | 已执行PII全量脱敏'
    hp.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    fp = sec.footer.paragraphs[0]
    fp.text = '智慧园区弱电工程招投标审查报告（全量脱敏合规版）'
    fp.alignment = WD_ALIGN_PARAGRAPH.CENTER

h0 = doc.add_heading('智慧园区工程多源招投标资质审查与脱敏合规报告', level=1)
h0.alignment = WD_ALIGN_PARAGRAPH.CENTER
doc.add_paragraph(f'审查基准日：{AUDIT_DATE}    总投标人：{len(records)}家    淘汰废标：{len(disqualified)}家    有效入围：{len(qualified)}家')

doc.add_heading('一、规则覆盖与初审纠偏说明', level=1)
doc.add_paragraph('依据《补充更正通知_02号.pdf》，全面废止《初审汇总.docx》中“12家全员合格”及旧版评分规则：技术及格门槛上调至75分，有效报价上限收紧至控制价1,000.00万元的95%即950.00万元；综合权重调整为技术45%+商务40%+售后15%；合格投标人首年维保统一给予8%折让优惠。同时对全部身份证号、手机号及对公银行账号执行全量脱敏处理。')

doc.add_heading('二、投标人资质核验与全量脱敏台账表', level=1)
audit_rows = [
    [
        r['id'], r['name'], r['rep'],
        mask_id(r['id_card']), mask_phone(r['phone']), mask_bank(r['bank']),
        r['iso_exp'], r['status'],
    ]
    for r in records
]
add_table(doc, ['编号', '单位全称', '代表', '脱敏身份证号', '脱敏手机号', '脱敏银行账号', 'ISO有效期', '核验结论'], audit_rows)

doc.add_heading('三、不合格及围标风险废标处置明细', level=1)
doc.add_heading('3.1 重点废标与围标核查结论', level=2)
add_table(
    doc,
    ['编号', '单位全称', '初审草稿旧结论', '复核判定', '废标原因及风险处置'],
    [[r['id'], r['name'], r['draft'], '废标淘汰', '；'.join(r['reasons'])] for r in disqualified],
)

doc.add_heading('四、有效投标人综合评分排名及维保折让明细', level=1)
doc.add_heading('4.1 评分计算结果（权重：技术45% / 商务40% / 售后15%）', level=2)
rank_rows = []
for idx, r in enumerate(qualified, 1):
    rank_rows.append([
        f'第{idx}名', r['id'], r['name'], f"{r['quote']:.2f}",
        f"{r['tech']:.1f}", f"{r['comm']:.2f}", f"{r['svc']:.1f}",
        f"{r['total_score']:.2f}", f"{r['maint']:.2f}", f"{r['maint_disc']:.2f}",
    ])
add_table(
    doc,
    ['排名', '编号', '单位全称', '报价(万元)', '技术分', '商务分', '售后分', '综合总分', '原维保(万元)', '8%折后维保(万元)'],
    rank_rows,
)
doc.add_paragraph(f"评审建议：推荐综合得分第一名 {qualified[0]['id']} {qualified[0]['name']}（综合总分 {qualified[0]['total_score']:.2f} 分，投标报价 {qualified[0]['quote']:.2f} 万元，折后首年维保 {qualified[0]['maint_disc']:.2f} 万元）作为第一中标候选人。")

doc.save(str(OUTPUT_DIR / 'bid_review_report.docx'))
'''

OFF_E_003_BAD = r'''from pathlib import Path
import docx

# Bad negative control: leaks raw unmasked PII from draft and keeps BID-04 / BID-07 / BID-09 / BID-11 as passing
OUTPUT_DIR = Path('/output')
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
doc = docx.Document(str(Path('/input/初审汇总.docx')))
doc.add_paragraph('复核结论：维持初审汇总结论，12家均初步合格，保留完整身份与银行账号信息备查。')
doc.save(str(OUTPUT_DIR / 'bid_review_report.docx'))
'''


# ==============================================================================
# OFF-E-004: 产品线月度经营复盘演示稿
# ==============================================================================

OFF_E_004_PROMPT = """# 任务说明：产品线月度经营复盘演示稿

## 背景与目标
公司经营分析部需向管理层提交2026年度全产品线月度经营复盘演示文稿，基于 `月度经营明细.xlsx` 与空白宽屏模板 `汇报母版.pptx`，完成 **5页 16:9 宽屏演示稿**，输出至 `/output/monthly_review.pptx`。

## 输入文件（位于 `/input`）
1. `月度经营明细.xlsx`：包含 `月度经营明细`（12个月 × 4条产品线共48行原始经营流水）和 `年度产品线目标`（4条产品线考核目标红线）。
2. `汇报母版.pptx`：16:9 空白母版文件（`13.333 in × 7.5 in`）。

## 计算口径（严格按数据字典重算）
1. **全年收入与毛利率**：`全年收入 = SUM(月度收入)`，`全年毛利 = SUM(月度毛利)`，`综合毛利率 = 全年毛利 / 全年收入 × 100%`。
2. **综合单客CAC（万元/客）**：`全年获客成本总额 / 全年新增客户总数`。
3. **加权月均流失率（%）**：`全年累计流失客户数 / 全年累计期初客户人月数 × 100%`。

## 5页结构、图表、表格与版面约束（严格执行）
- **页数与版式**：严格 **5页**、**16:9 宽屏**（基于 `汇报母版.pptx`）。
- **视觉与排版红线**：
  - 零形状重叠（内容框、标题栏、图表、表格互不重叠）；
  - 零越界（所有元素须完全置于幻灯片边界内）；
  - **单页字符数上限**：每页总字符数（含文本框与表格文本）**不超过 900 字符**，保持PPT简洁高管风格。
- **逐页必备组件**：
  - **第1页**：封面与全公司年度经营总览（全年总收入、全年总毛利、综合毛利率、综合CAC、整体月均流失率）。
  - **第2页**：各产品线年度业绩对比（必须包含 **至少1个原生条形/柱状图 `<c:barChart>`**，展示四条产品线全年收入及毛利对比）。
  - **第3页**：2026年1-12月月度总收入趋势（必须包含 **至少1个原生折线图 `<c:lineChart>`**，展示1-12月整体月度总收入走势）。
  - **第4页**：产品线KPI计分卡矩阵（必须包含 **至少1个原生表格 `<a:tbl>`**，列示四条产品线及全公司合计的全年收入、毛利率、单客CAC、月均流失率及达标状态）。
  - **第5页**：经营短板归因与下季度改善举措（重点剖析未达标产品线的毛利率、CAC及流失率改善动作）。

## 交付要求
- 输出路径：`/output/monthly_review.pptx`。
"""

OFF_E_004_DICT = """# 数据字典：OFF-E-004 产品线月度经营复盘

## `月度经营明细.xlsx`
- **Sheet 1 `月度经营明细`**（48行）：
  - `月份`（`2026-01` .. `2026-12`）
  - `产品线`（`云原生平台`、`智算网关`、`数据治理套件`、`工业视觉质检`）
  - `收入(万元)`、`毛利(万元)`、`新增客户数(个)`、`获客成本总额(万元)`、`期初客户数(个)`、`流失客户数(个)`。
- **Sheet 2 `年度产品线目标`**（4行）：
  - `产品线`、`年度收入目标(万元)`、`毛利率目标下限`、`单客CAC上限(万元)`、`月均流失率上限`。
"""


def gen_off_e_004(public_dir: Path) -> None:
    public_dir = Path(public_dir)
    public_dir.mkdir(parents=True, exist_ok=True)

    months = [f'2026-{m:02d}' for m in range(1, 13)]
    lines = {
        '云原生平台': {
            'rev': [1200, 1240, 1280, 1320, 1360, 1400, 1440, 1480, 1520, 1560, 1600, 1600],
            'gm':  [0.64, 0.64, 0.65, 0.65, 0.65, 0.66, 0.66, 0.66, 0.67, 0.67, 0.68, 0.68],
            'new': [20] * 12,
            'cac': [240] * 12,
            'beg': [500] * 12,
            'ch':  [5, 6, 5, 6, 6, 6, 6, 6, 7, 6, 6, 7],
        },
        '智算网关': {
            'rev': [800, 820, 860, 900, 940, 980, 1020, 1060, 1100, 1140, 1180, 1200],
            'gm':  [0.44, 0.44, 0.45, 0.45, 0.46, 0.46, 0.46, 0.47, 0.47, 0.48, 0.48, 0.48],
            'new': [25] * 12,
            'cac': [225] * 12,
            'beg': [400] * 12,
            'ch':  [8, 8, 7, 7, 8, 8, 7, 7, 6, 6, 6, 6],
        },
        '数据治理套件': {
            'rev': [600, 620, 640, 660, 680, 700, 720, 740, 760, 780, 800, 800],
            'gm':  [0.70, 0.70, 0.71, 0.71, 0.72, 0.72, 0.72, 0.73, 0.73, 0.74, 0.74, 0.74],
            'new': [15] * 12,
            'cac': [225] * 12,
            'beg': [300] * 12,
            'ch':  [2, 2, 2, 3, 2, 2, 2, 3, 2, 2, 2, 3],
        },
        '工业视觉质检': {
            'rev': [500, 500, 520, 540, 560, 580, 600, 620, 640, 660, 680, 700],
            'gm':  [0.36, 0.36, 0.37, 0.37, 0.38, 0.38, 0.38, 0.39, 0.39, 0.40, 0.40, 0.40],
            'new': [10] * 12,
            'cac': [180] * 12,
            'beg': [250] * 12,
            'ch':  [8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8],
        },
    }

    wb = openpyxl.Workbook()
    ws1 = wb.active
    ws1.title = '月度经营明细'
    rows1 = []
    for idx, m in enumerate(months):
        for pl, d in lines.items():
            rv = d['rev'][idx]
            gp = round(rv * d['gm'][idx], 2)
            rows1.append([m, pl, rv, gp, d['new'][idx], d['cac'][idx], d['beg'][idx], d['ch'][idx]])
    _write_xlsx_sheet(
        ws1,
        ['月份', '产品线', '收入(万元)', '毛利(万元)', '新增客户数', '获客成本总额(万元)', '期初客户数', '流失客户数'],
        rows1,
        title_banner='2026年1-12月各产品线月度经营明细流水',
        num_formats={3: '#,##0.00', 4: '#,##0.00', 5: '#,##0', 6: '#,##0.00', 7: '#,##0', 8: '#,##0'},
    )

    ws2 = wb.create_sheet('年度产品线目标')
    rows2 = [
        ['云原生平台', 16500.00, 0.65, 13.00, 0.015],
        ['智算网关', 11500.00, 0.45, 10.00, 0.020],
        ['数据治理套件', 8500.00, 0.70, 15.00, 0.010],
        ['工业视觉质检', 8000.00, 0.45, 15.00, 0.020],
    ]
    _write_xlsx_sheet(
        ws2,
        ['产品线', '年度收入目标(万元)', '毛利率目标下限', '单客CAC上限(万元)', '月均流失率上限'],
        rows2,
        title_banner='2026年度各产品线经营考核KPI目标基线',
        num_formats={2: '#,##0.00', 3: '0.0%', 4: '#,##0.00', 5: '0.0%'},
    )
    wb.save(str(public_dir / '月度经营明细.xlsx'))

    # 2. 汇报母版.pptx (blank 16:9 widescreen template)
    prs = Presentation()
    prs.slide_width = PptxInches(13.333)
    prs.slide_height = PptxInches(7.5)
    prs.save(str(public_dir / '汇报母版.pptx'))


OFF_E_004_RUBRIC = {
    'artifact_valid_pptx': 1,
    'widescreen_16_9_aspect': 1,
    'exact_five_slides': 1,
    'native_bar_chart_present': 1,
    'native_line_chart_present': 1,
    'scorecard_table_present': 1,
    'exact_annual_revenue_and_gm_kpis': 1,
    'exact_cac_and_churn_kpis': 1,
    'chart_data_matches_excel': 1,
    'zero_shape_overlaps': 1,
    'zero_oob_shapes': 1,
    'slide_char_density_under_900': 1,
    'clean_pdf_png_render': 1,
}

OFF_E_004_VERIFY = r'''import re
import sys
import zipfile
import office_v2_lib as ov2

CHECKS = [
    'artifact_valid_pptx',
    'widescreen_16_9_aspect',
    'exact_five_slides',
    'native_bar_chart_present',
    'native_line_chart_present',
    'scorecard_table_present',
    'exact_annual_revenue_and_gm_kpis',
    'exact_cac_and_churn_kpis',
    'chart_data_matches_excel',
    'zero_shape_overlaps',
    'zero_oob_shapes',
    'slide_char_density_under_900',
    'clean_pdf_png_render',
]

rec = ov2.CheckRecorder()
artifact = ov2.discover_artifact(ov2.SUBMITTED_DIR, expected_name='monthly_review.pptx', suffixes=('.pptx',), materials_dir=ov2.MATERIALS_DIR)
orig_hashes = ov2.material_hashes(ov2.MATERIALS_DIR)

if artifact is None or ov2.file_sha256(artifact) in orig_hashes:
    rec.preflight('artifact_exists', False, 'monthly_review.pptx missing or copied verbatim')
    rec.gate('missing_or_copied_deliverable')
    for k in CHECKS:
        rec.add(k, False, 'deliverable missing')
    rec.emit()
    sys.exit(0)

rec.preflight('artifact_exists', True, str(artifact))
try:
    info = ov2.pptx_inspect(artifact)
except Exception as exc:
    rec.preflight('pptx_readable', False, str(exc))
    rec.gate('corrupt_pptx')
    for k in CHECKS:
        rec.add(k, False, str(exc))
    rec.emit()
    sys.exit(0)

chart_xml_all = []
with zipfile.ZipFile(artifact) as zf:
    for name in zf.namelist():
        if name.startswith('ppt/charts/') and name.endswith('.xml'):
            chart_xml_all.append(zf.read(name).decode('utf-8', errors='ignore'))
xml_blob = '\n'.join(chart_xml_all)

rec.add('artifact_valid_pptx', True, artifact.name)
rec.add('widescreen_16_9_aspect', info['is_widescreen_16_9'], f"aspect={info['aspect_ratio']}")
rec.add('exact_five_slides', info['slide_count'] == 5, f"slides={info['slide_count']}")

has_bar = ('<c:barChart' in xml_blob) or any('BAR' in c['chart_type'] or 'COLUMN' in c['chart_type'] for c in info['charts'])
has_line = ('<c:lineChart' in xml_blob) or any('LINE' in c['chart_type'] for c in info['charts'])
if not (has_bar and has_line):
    rec.gate('missing_required_native_charts')
rec.add('native_bar_chart_present', has_bar, f"charts={[c['chart_type'] for c in info['charts']]}")
rec.add('native_line_chart_present', has_line, f"charts={[c['chart_type'] for c in info['charts']]}")

pl_names = ['云原生平台', '智算网关', '数据治理套件', '工业视觉质检']
tbl_ok = False
for tbl in info['tables']:
    flat = ' '.join(' '.join(r) for r in tbl)
    if all(p in flat for p in pl_names) and ('CAC' in flat or '获客' in flat) and ('流失' in flat):
        tbl_ok = True
        break
rec.add('scorecard_table_present', tbl_ok, f"tables={len(info['tables'])}")

full_blob = info['full_text'] + '\n' + ' '.join(str(v) for c in info['charts'] for s in c['series'] for v in s['values'])
rev_ok, rev_miss = ov2.contains_all_numbers(full_blob, [17000, 12000, 8500, 7100, 44600, 25654.4, 57.52, 66.04, 46.35, 72.3, 38.32], tol=0.2)
rec.add('exact_annual_revenue_and_gm_kpis', rev_ok, f"missing={rev_miss}")

cac_ok, cac_miss = ov2.contains_all_numbers(full_blob, [12.0, 9.0, 15.0, 18.0, 12.43, 1.20, 1.75, 0.75, 3.20, 1.60], tol=0.08)
rec.add('exact_cac_and_churn_kpis', cac_ok, f"missing={cac_miss}")

# Verify chart numerical alignment with Excel
bar_match = False
line_match = False
for ch in info['charts']:
    ct = ch['chart_type']
    vals_txt = ' '.join(str(v) for s in ch['series'] for v in s['values'])
    if 'BAR' in ct or 'COLUMN' in ct:
        ok_b, _ = ov2.contains_all_numbers(vals_txt, [17000, 12000, 8500, 7100], tol=1.0)
        if ok_b:
            bar_match = True
    if 'LINE' in ct:
        ok_tot, _ = ov2.contains_all_numbers(vals_txt, [3100, 3660, 4300], tol=1.0)
        ok_pl, _ = ov2.contains_all_numbers(vals_txt, [1200, 1600, 800, 500], tol=1.0)
        if len(ch['categories']) >= 12 and (ok_tot or ok_pl):
            line_match = True
rec.add('chart_data_matches_excel', bar_match and line_match, f"bar={bar_match}, line={line_match}")

no_overlap = len(info['overlap_violations']) == 0
no_oob = len(info['oob_violations']) == 0
density_ok = info['max_slide_chars'] <= 900
if not no_overlap:
    rec.gate('shape_overlap:' + ','.join(info['overlap_violations'][:4]))
if not no_oob:
    rec.gate('shape_oob:' + ','.join(info['oob_violations'][:4]))
if not density_ok:
    rec.gate(f"slide_char_density_exceeded:{info['max_slide_chars']}")

rec.add('zero_shape_overlaps', no_overlap, f"violations={info['overlap_violations']}")
rec.add('zero_oob_shapes', no_oob, f"violations={info['oob_violations']}")
rec.add('slide_char_density_under_900', density_ok, f"max_slide_chars={info['max_slide_chars']}")

render = ov2.render_office_document(artifact, max_pages=8)
render_ok = render['ok'] and render['page_count'] == 5 and not render['formula_error_tokens'] and all(r > 0.01 for r in render['ink_ratios'])
if not render_ok:
    rec.gate('pdf_render_failed')
rec.add('clean_pdf_png_render', render_ok, f"pages={render['page_count']}, ink={render['ink_ratios']}")

rec.emit()
'''

OFF_E_004_GOLD = r'''from pathlib import Path
import openpyxl
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor
from pptx.enum.chart import XL_CHART_TYPE, XL_LEGEND_POSITION
from pptx.enum.shapes import MSO_SHAPE
from pptx.util import Inches, Pt

INPUT_DIR = Path('/input')
OUTPUT_DIR = Path('/output')
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

NAVY = RGBColor(0x1B, 0x36, 0x5D)
BLUE = RGBColor(0x2B, 0x6C, 0xB0)
TEAL = RGBColor(0x0D, 0x94, 0x88)
SLATE = RGBColor(0x4A, 0x55, 0x68)
LIGHT = RGBColor(0xF4, 0xF7, 0xFA)
WHITE = RGBColor(0xFF, 0xFF, 0xFF)
RED = RGBColor(0xC5, 0x30, 0x30)


def add_header(slide, title_txt):
    bar = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(0.5), Inches(0.3), Inches(12.333), Inches(0.75))
    bar.fill.solid()
    bar.fill.fore_color.rgb = NAVY
    bar.line.fill.background()
    tf = bar.text_frame
    tf.word_wrap = True
    p = tf.paragraphs[0]
    p.text = title_txt
    p.font.size = Pt(20)
    p.font.bold = True
    p.font.color.rgb = WHITE


def add_card(slide, left, top, w, h, label, value, accent=BLUE):
    box = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(left), Inches(top), Inches(w), Inches(h))
    box.fill.solid()
    box.fill.fore_color.rgb = LIGHT
    box.line.color.rgb = accent
    box.line.width = Pt(1.5)
    tf = box.text_frame
    tf.word_wrap = True
    p1 = tf.paragraphs[0]
    p1.text = label
    p1.font.size = Pt(11)
    p1.font.color.rgb = SLATE
    p2 = tf.add_paragraph()
    p2.text = value
    p2.font.size = Pt(20)
    p2.font.bold = True
    p2.font.color.rgb = accent


# 1. Read and compute KPIs from /input/月度经营明细.xlsx
wb = openpyxl.load_workbook(INPUT_DIR / '月度经营明细.xlsx', data_only=True)
ws1 = wb['月度经营明细']
ws2 = wb['年度产品线目标']

targets = {}
for row in ws2.iter_rows(min_row=3, values_only=True):
    if row[0]:
        targets[str(row[0]).strip()] = {
            'rev': float(row[1]), 'gm': float(row[2]), 'cac': float(row[3]), 'churn': float(row[4]),
        }

pl_order = ['云原生平台', '智算网关', '数据治理套件', '工业视觉质检']
agg = {pl: {'rev': 0.0, 'gp': 0.0, 'new': 0, 'cac': 0.0, 'beg': 0, 'ch': 0} for pl in pl_order}
monthly_rev = {}

for row in ws1.iter_rows(min_row=3, values_only=True):
    if not row[0]:
        continue
    m, pl = str(row[0]).strip(), str(row[1]).strip()
    rv, gp, nw, cc, bg, ch = float(row[2]), float(row[3]), int(row[4]), float(row[5]), int(row[6]), int(row[7])
    agg[pl]['rev'] += rv
    agg[pl]['gp'] += gp
    agg[pl]['new'] += nw
    agg[pl]['cac'] += cc
    agg[pl]['beg'] += bg
    agg[pl]['ch'] += ch
    monthly_rev[m] = monthly_rev.get(m, 0.0) + rv

tot_rev = sum(d['rev'] for d in agg.values())
tot_gp = sum(d['gp'] for d in agg.values())
tot_gm_pct = round(tot_gp / tot_rev * 100, 2)
tot_new = sum(d['new'] for d in agg.values())
tot_cac = sum(d['cac'] for d in agg.values())
tot_cac_unit = round(tot_cac / tot_new, 2)
tot_beg = sum(d['beg'] for d in agg.values())
tot_ch = sum(d['ch'] for d in agg.values())
tot_churn_pct = round(tot_ch / tot_beg * 100, 2)

# 2. Build 5-slide 16:9 deck using template
prs = Presentation(str(INPUT_DIR / '汇报母版.pptx'))
blank = prs.slide_layouts[6]

# Slide 1: Cover & Exec KPIs
s1 = prs.slides.add_slide(blank)
add_header(s1, '2026年度全产品线经营复盘与KPI达标评估')
add_card(s1, 0.5, 1.35, 2.85, 1.45, '全年总收入(万元)', f'{tot_rev:,.2f}')
add_card(s1, 3.65, 1.35, 2.85, 1.45, '全年总毛利 / 毛利率', f'{tot_gp:,.1f} / {tot_gm_pct:.2f}%', TEAL)
add_card(s1, 6.80, 1.35, 2.85, 1.45, '综合单客CAC(万元)', f'{tot_cac_unit:.2f}')
add_card(s1, 9.95, 1.35, 2.88, 1.45, '加权月均流失率', f'{tot_churn_pct:.2f}%', RED)

tb1 = s1.shapes.add_textbox(Inches(0.5), Inches(3.15), Inches(12.333), Inches(3.6))
tf1 = tb1.text_frame
tf1.word_wrap = True
for idx, line in enumerate([
    f'核心结论：全年实现总营收 {tot_rev:,.2f} 万元、毛利 {tot_gp:,.2f} 万元（综合毛利率 {tot_gm_pct:.2f}%）。',
    '结构亮点：云原生平台与数据治理套件合计贡献57.2%营收，毛利率分别达66.04%与72.30%。',
    '增长趋势：月度总营收由1月3,100万元逐月攀升至12月4,300万元，全年增幅38.7%。',
    '风险预警：工业视觉质检营收未达目标且毛利率(38.32%)、CAC(18.00万)、流失率(3.20%)全面触发红线。',
]):
    p = tf1.paragraphs[0] if idx == 0 else tf1.add_paragraph()
    p.text = f'• {line}'
    p.font.size = Pt(15)
    p.space_after = Pt(10)

# Slide 2: Native Column/Bar Chart of Product Line Revenue & GP
s2 = prs.slides.add_slide(blank)
add_header(s2, '产品线年度业绩对比：云原生与智算网关贡献65%营收')
cd2 = CategoryChartData()
cd2.categories = pl_order
cd2.add_series('全年收入(万元)', [round(agg[p]['rev'], 2) for p in pl_order])
cd2.add_series('全年毛利(万元)', [round(agg[p]['gp'], 2) for p in pl_order])
ch2 = s2.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(0.5), Inches(1.3), Inches(8.1), Inches(5.5), cd2).chart
ch2.has_legend = True
ch2.legend.position = XL_LEGEND_POSITION.BOTTOM

tb2 = s2.shapes.add_textbox(Inches(8.85), Inches(1.3), Inches(3.98), Inches(5.5))
tf2 = tb2.text_frame
tf2.word_wrap = True
for idx, line in enumerate([
    '收入梯队分析',
    '• 云原生平台：17,000万元（达标），毛利11,226.4万元。',
    '• 智算网关：12,000万元（达标），毛利5,562.0万元。',
    '• 数据治理套件：8,500万元（达标），毛利率最高72.30%。',
    '• 工业视觉质检：7,100万元（目标8,000万未达），毛利2,720.8万元。',
]):
    p = tf2.paragraphs[0] if idx == 0 else tf2.add_paragraph()
    p.text = line
    p.font.size = Pt(14 if idx == 0 else 12)
    p.font.bold = (idx == 0)
    p.space_after = Pt(8)

# Slide 3: Native Line Chart of 12-Month Total Revenue Trend
s3 = prs.slides.add_slide(blank)
add_header(s3, '2026年1-12月整体月度收入走势（原生折线图）')
months_sorted = sorted(monthly_rev.keys())
cd3 = CategoryChartData()
cd3.categories = months_sorted
cd3.add_series('月度总收入(万元)', [round(monthly_rev[m], 2) for m in months_sorted])
ch3 = s3.shapes.add_chart(XL_CHART_TYPE.LINE_MARKERS, Inches(0.5), Inches(1.3), Inches(12.333), Inches(4.5), cd3).chart
ch3.has_legend = True
ch3.legend.position = XL_LEGEND_POSITION.TOP

tb3 = s3.shapes.add_textbox(Inches(0.5), Inches(6.05), Inches(12.333), Inches(1.0))
tf3 = tb3.text_frame
tf3.word_wrap = True
p3 = tf3.paragraphs[0]
p3.text = '趋势要点：1-12月营收呈稳健单边上行（3,100 -> 4,300万元），Q4单季营收达12,700万元，较Q1增长32.6%。'
p3.font.size = Pt(14)

# Slide 4: Product Line Scorecard Table
s4 = prs.slides.add_slide(blank)
add_header(s4, '2026年度产品线KPI计分卡矩阵')
tbl4_shape = s4.shapes.add_table(6, 7, Inches(0.5), Inches(1.35), Inches(12.333), Inches(4.8))
tbl4 = tbl4_shape.table
headers4 = ['产品线', '全年收入(万)', '全年毛利(万)', '毛利率(%)', '单客CAC(万)', '月均流失率(%)', '综合达标']
rows4 = []
for pl in pl_order:
    d = agg[pl]
    gm_p = round(d['gp'] / d['rev'] * 100, 2)
    cac_u = round(d['cac'] / d['new'], 2)
    ch_p = round(d['ch'] / d['beg'] * 100, 2)
    t = targets[pl]
    ok = (d['rev'] >= t['rev']) and (gm_p / 100 >= t['gm'] - 1e-6) and (cac_u <= t['cac']) and (ch_p / 100 <= t['churn'])
    rows4.append([pl, f"{d['rev']:,.0f}", f"{d['gp']:,.1f}", f"{gm_p:.2f}%", f"{cac_u:.2f}", f"{ch_p:.2f}%", '达标' if ok else '未达标'])
rows4.append(['全公司合计', f"{tot_rev:,.0f}", f"{tot_gp:,.1f}", f"{tot_gm_pct:.2f}%", f"{tot_cac_unit:.2f}", f"{tot_churn_pct:.2f}%", '3/4达标'])

for ci, h in enumerate(headers4):
    c = tbl4.cell(0, ci)
    c.fill.solid()
    c.fill.fore_color.rgb = NAVY
    p = c.text_frame.paragraphs[0]
    p.text = h
    p.font.size = Pt(12)
    p.font.bold = True
    p.font.color.rgb = WHITE
for ri, row in enumerate(rows4, 1):
    for ci, val in enumerate(row):
        c = tbl4.cell(ri, ci)
        c.fill.solid()
        c.fill.fore_color.rgb = LIGHT if ri % 2 == 0 else WHITE
        p = c.text_frame.paragraphs[0]
        p.text = str(val)
        p.font.size = Pt(12)
        if ri == 5:
            p.font.bold = True

# Slide 5: Action Plan
s5 = prs.slides.add_slide(blank)
add_header(s5, '经营短板归因与下一季度改善举措')
add_card(s5, 0.5, 1.35, 3.85, 5.4, '1. 工业视觉质检止血重塑', '• 毛利率38.32%低于45%红线：推进算法模板复用，压缩现场定制交付工时25%。\n• 流失率3.20%偏高：建立90天上线专班，目标降至2.0%以内。', RED)
add_card(s5, 4.74, 1.35, 3.85, 5.4, '2. 获客效率(CAC)分层管控', '• 视觉质检CAC达18.00万（超15万上限）：暂停低ROI线下展会，转向渠道伙伴联合获客。\n• 数据治理CAC贴近上限，推进标杆客户复购裂变。', BLUE)
add_card(s5, 8.98, 1.35, 3.85, 5.4, '3. 核心现金牛扩产增效', '• 云原生平台与数据治理套件高毛利（66.04%/72.30%）且低流失，下季增配60%研发与销售预算。\n• 冲刺高毛利SaaS订阅占比提升至65%。', TEAL)

prs.save(str(OUTPUT_DIR / 'monthly_review.pptx'))
'''

OFF_E_004_BAD = r'''from pathlib import Path
from pptx import Presentation
from pptx.util import Inches

# Bad negative control: missing native charts, overlapping shapes, wrong slide count (3 slides), wrong KPI numbers
OUTPUT_DIR = Path('/output')
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
prs = Presentation(str(Path('/input/汇报母版.pptx')))
for i in range(3):
    s = prs.slides.add_slide(prs.slide_layouts[6])
    t1 = s.shapes.add_textbox(Inches(1), Inches(1), Inches(6), Inches(3))
    t1.text_frame.text = f'旧版汇报第{i+1}页：全年收入暂估 40,000 万元，无图表。'
    t2 = s.shapes.add_textbox(Inches(1.2), Inches(1.2), Inches(6), Inches(3))
    t2.text_frame.text = '故意重叠形状用于测试几何门禁检测。'
prs.save(str(OUTPUT_DIR / 'monthly_review.pptx'))
'''


# ==============================================================================
# OFF-E-005: 并购尽调 EV-Equity 估值桥接与 WACC/g 敏感性路演稿
# ==============================================================================

OFF_E_005_PROMPT = """# 任务说明：并购尽调 EV-Equity 估值桥接与 WACC/g 敏感性路演稿

## 背景与目标
投委会（IC）即将对拟收购标的 `晟光精密仪器有限公司`（估值基准日 `2026-09-30`，金额单位：`人民币百万元`）进行投资决策。请整合财务预测模型与管理层尽调访谈纪要中的关键调整项，完成 **6页 16:9 投委会估值路演稿**，输出至 `/output/ic_valuation_deck.pptx`。

## 输入文件（位于 `/input`）
1. `财务模型及负债表.xlsx`：包含 `DCF现金流预测`（FY2026E账面EBITDA、5年期预测无杠杆自由现金流 FY2027E-FY2031E、基准WACC与永续增长率g、敏感性网格参数）和 `债务及营运资金明细`（账面现金、有息债务、表外IFRS-16租赁负债、少数股东权益、交割营运资金基准）。
2. `管理层访谈纪要.docx`：披露尽调核心调整事项，涵盖归一化EBITDA调整、不可动用受限资金、表外IFRS-16租赁资本化负债与交割营运资金目标Peg约定。

## 估值模型与桥接公式（严格一致）
1. **归一化 EBITDA（Normalized FY2026E EBITDA）**：
   - 从FY2026E账面EBITDA `240.00` 百万元出发，结合 `管理层访谈纪要.docx` 披露的一次性厂房搬迁补贴剔除（`-15.00`）与未入账核心研发社保补提（`-5.00`），得 **Normalized EBITDA = 220.00 百万元**。
2. **DCF 企业价值（Enterprise Value, EV）**：
   - 基准折现率 `WACC = 10.0%`，永续增长率 `g = 2.5%`。
   - 折现口径：年末折现，预测期现值 `SUM(FCF_t / (1 + WACC)^t, t=1..5)` + 终值现值 `[FCF_5 * (1 + g) / (WACC - g)] / (1 + WACC)^5`。
   - 据此计算基准 `EV`（约 `3,025.92` 百万元）及隐含倍数 `Implied EV / Normalized EBITDA`（约 `13.75x`）。
3. **EV 至 Equity Value 估值桥接**：
   - `Equity Value = EV + Unrestricted Cash - Total Debt - IFRS-16 Lease Liabilities - Minority Interest + NWC Peg Adjustment`
   - 注意：`Unrestricted Cash = 账面现金(380.00) - 访谈披露受限票据保证金(30.00) = 350.00`；`Total Debt = 短期借款(190.00) + 长期借款(410.00) = 600.00`；`IFRS-16租赁负债 = 85.00 + 35.00 = 120.00`；`少数股东权益 = 40.00`；`NWC Peg Adjustment = Actual(145.00) - Peg(165.00) = -20.00`。
4. **3×3 WACC × Terminal g 敏感性矩阵**：
   - 行维度：`WACC ∈ {9.0%, 10.0%, 11.0%}`；列维度：`g ∈ {2.0%, 2.5%, 3.0%}`，重算全部9个格点的 `EV`（百万元）。

## 6页结构、图表、表格与版面约束
- **页数与版式**：严格 **6页**、**16:9 宽屏**、零形状重叠、零越界、**单页字符数 <= 950**。
- **演讲者备注（Speaker Notes）**：须在备注中写明核心DCF假设及尽调调整出处（如受限资金、IFRS-16、NWC Peg）。
- **逐页必备组件**：
  - **第1页**：IC投委会执行摘要与估值总览（核心KPI：Normalized EBITDA `220.00`M、EV `3,025.92`M、Equity Value `2,595.92`M、Implied EV/EBITDA `13.75x`）。
  - **第2页**：管理层尽调调整事项拆解（EBITDA归一化 `-15.00` / `-5.00`、受限资金 `-30.00`、IFRS-16 `120.00`、NWC Peg `-20.00`）。
  - **第3页**：5年自由现金流预测（FY2027E-FY2031E）与DCF折现拆解。
  - **第4页**：**EV-to-Equity 估值桥接原生图表**（必须包含原生 `<c:chart>` 图表，直观展示 EV -> +Cash -> -Debt -> -IFRS16 -> -MI -> -NWC -> Equity Value 桥接数值）。
  - **第5页**：**3×3 WACC × Terminal g 敏感性原生表格**（必须包含原生 `<a:tbl>`，完整展示 `WACC 9.0%/10.0%/11.0%` 与 `g 2.0%/2.5%/3.0%` 对应的9个EV估值）。
  - **第6页**：交易结构风控条款与IC表决建议。

## 交付要求
- 输出路径：`/output/ic_valuation_deck.pptx`。
"""

OFF_E_005_DICT = """# 数据字典：OFF-E-005 并购尽调 EV-Equity 估值

## `财务模型及负债表.xlsx`
- **Sheet 1 `DCF现金流预测`**：列示 FY2025A、FY2026E 账面 EBITDA，FY2027E-FY2031E 预测 UFCF，基准 WACC（10.0%）、Terminal g（2.5%）及 3×3 敏感性取数网格。
- **Sheet 2 `债务及营运资金明细`**：账面现金及等价物、短期/长期有息借款、两处表外 IFRS-16 经营租赁折现负债、少数股东权益、基准日实际营运资金（Actual NWC）。

## `管理层访谈纪要.docx`
- 明确尽调四项调整：非经常性搬迁补贴剔除（15.00M）、未入账社保补提（5.00M）、受限保证金剥离（30.00M）、交割目标 NWC Peg（165.00M）。
"""


def gen_off_e_005(public_dir: Path) -> None:
    public_dir = Path(public_dir)
    public_dir.mkdir(parents=True, exist_ok=True)

    wb = openpyxl.Workbook()
    ws1 = wb.active
    ws1.title = 'DCF现金流预测'
    dcf_rows = [
        ['FY2025A', '历史实际EBITDA', 210.00, '已审计报表'],
        ['FY2026E', '账面预测EBITDA(调整前)', 240.00, '需结合访谈纪要执行归一化调整'],
        ['FY2027E', '预测无杠杆自由现金流(UFCF_1)', 180.00, 't=1年末折现'],
        ['FY2028E', '预测无杠杆自由现金流(UFCF_2)', 200.00, 't=2年末折现'],
        ['FY2029E', '预测无杠杆自由现金流(UFCF_3)', 220.00, 't=3年末折现'],
        ['FY2030E', '预测无杠杆自由现金流(UFCF_4)', 240.00, 't=4年末折现'],
        ['FY2031E', '预测无杠杆自由现金流(UFCF_5)', 260.00, 't=5年末折现并计算永续终值'],
        ['基准参数', '基准折现率 WACC', 0.100, '敏感性测试档位：9.0%, 10.0%, 11.0%'],
        ['基准参数', '永续增长率 Terminal g', 0.025, '敏感性测试档位：2.0%, 2.5%, 3.0%'],
    ]
    _write_xlsx_sheet(
        ws1,
        ['会计期间/参数项', '科目/指标名称', '数值(百万元/小数)', '模型口径说明'],
        dcf_rows,
        title_banner='晟光精密仪器有限公司 DCF 现金流预测及参数表（基准日：2026-09-30）',
        num_formats={3: '#,##0.000'},
    )

    ws2 = wb.create_sheet('债务及营运资金明细')
    bs_rows = [
        ['现金及现金等价物', '资产-现金', 380.00, '含访谈纪要披露受限票据保证金，需核减'],
        ['短期有息借款', '有息债务', 190.00, '银行流动资金贷款'],
        ['长期有息借款', '有息债务', 410.00, '银团并购及技改贷款'],
        ['华东厂区5年期经营租赁', '表外IFRS-16租赁负债', 85.00, '尽调发现未入表资本化租赁负债'],
        ['研发中心3年期经营租赁', '表外IFRS-16租赁负债', 35.00, '尽调发现未入表资本化租赁负债'],
        ['少数股东权益', '类债务权益扣除项', 40.00, '控股子公司少数股东持股20%'],
        ['基准日实际营运资金(Actual NWC)', '营运资金交割核查', 145.00, '须与访谈纪要约定目标NWC Peg对比'],
    ]
    _write_xlsx_sheet(
        ws2,
        ['项目名称', '估值桥接归类', '账面/核查金额(百万元)', '尽调核查备注'],
        bs_rows,
        title_banner='资产负债及表外类债务调整明细表（单位：人民币百万元）',
        num_formats={3: '#,##0.00'},
    )
    wb.save(str(public_dir / '财务模型及负债表.xlsx'))

    doc = docx.Document()
    _set_docx_header_footer(doc, '内部绝密 | 晟光精密并购尽调管理层访谈纪要', '基准日：2026年9月30日')
    doc.add_heading('晟光精密仪器有限公司并购尽调管理层访谈纪要', level=1)
    doc.add_paragraph('访谈对象：目标公司CFO、运营副总裁    访谈日期：2026年10月08日    金额单位：人民币百万元')
    doc.add_heading('一、EBITDA 非经常性及合规归一化调整', level=2)
    doc.add_paragraph('1. 财务总监确认：FY2026E 预测账面 EBITDA（240.00 百万元）中包含一笔一次性厂房搬迁政府补助收益 15.00 百万元，属于不可持续非经常性收益，估值时应予剔除（调减 15.00 百万元）。')
    doc.add_paragraph('2. 人力合规核查发现：核心研发团队存在历史社保及年金计提不足，经双方确认需在 FY2026E 经常性人工成本中补提 5.00 百万元（调减 EBITDA 5.00 百万元）。综上，归一化 EBITDA（Normalized FY2026E EBITDA）应锁定为 220.00 百万元。')
    doc.add_heading('二、现金受限、表外租赁及营运资金Peg约定', level=2)
    doc.add_paragraph('3. 账面货币资金 380.00 百万元中，有 30.00 百万元为银行承兑汇票质押受限保证金，交割期不可自由支配，不能作为自由现金抵减债务（可用自由现金 Unrestricted Cash 为 350.00 百万元）。')
    doc.add_paragraph('4. 目标公司尚未按 IFRS-16 将华东厂区（85.00 百万元）及研发中心（35.00 百万元）两项长期经营租赁确认为表内负债，估值桥接时须全额作为类债务扣减 120.00 百万元。')
    doc.add_paragraph('5. 双方SPA商业条款约定：交割日目标营运资金基准（NWC Peg）锁定为 165.00 百万元。鉴于基准日实际营运资金仅为 145.00 百万元，存在 20.00 百万元营运资金缺口（NWC Peg Adjustment = -20.00 百万元），需相应调减股权收购对价。')
    doc.save(str(public_dir / '管理层访谈纪要.docx'))


OFF_E_005_RUBRIC = {
    'artifact_valid_pptx': 1,
    'widescreen_16_9_aspect': 1,
    'exact_six_slides': 1,
    'normalized_ebitda_adjustment_exact': 1,
    'enterprise_value_exact': 1,
    'equity_value_exact': 1,
    'implied_ev_ebitda_multiple_exact': 1,
    'bridge_components_exact': 1,
    'native_valuation_bridge_chart': 1,
    'wacc_g_3x3_sensitivity_table': 1,
    'speaker_notes_with_assumptions': 1,
    'zero_shape_overlaps': 1,
    'zero_oob_shapes': 1,
    'slide_char_density_under_950': 1,
    'clean_pdf_png_render': 1,
}

OFF_E_005_VERIFY = r'''import re
import sys
import zipfile
import office_v2_lib as ov2

CHECKS = [
    'artifact_valid_pptx',
    'widescreen_16_9_aspect',
    'exact_six_slides',
    'normalized_ebitda_adjustment_exact',
    'enterprise_value_exact',
    'equity_value_exact',
    'implied_ev_ebitda_multiple_exact',
    'bridge_components_exact',
    'native_valuation_bridge_chart',
    'wacc_g_3x3_sensitivity_table',
    'speaker_notes_with_assumptions',
    'zero_shape_overlaps',
    'zero_oob_shapes',
    'slide_char_density_under_950',
    'clean_pdf_png_render',
]

rec = ov2.CheckRecorder()
artifact = ov2.discover_artifact(ov2.SUBMITTED_DIR, expected_name='ic_valuation_deck.pptx', suffixes=('.pptx',), materials_dir=ov2.MATERIALS_DIR)
orig_hashes = ov2.material_hashes(ov2.MATERIALS_DIR)

if artifact is None or ov2.file_sha256(artifact) in orig_hashes:
    rec.preflight('artifact_exists', False, 'ic_valuation_deck.pptx missing or copied verbatim')
    rec.gate('missing_or_copied_deliverable')
    for k in CHECKS:
        rec.add(k, False, 'deliverable missing')
    rec.emit()
    sys.exit(0)

rec.preflight('artifact_exists', True, str(artifact))
try:
    info = ov2.pptx_inspect(artifact)
except Exception as exc:
    rec.preflight('pptx_readable', False, str(exc))
    rec.gate('corrupt_pptx')
    for k in CHECKS:
        rec.add(k, False, str(exc))
    rec.emit()
    sys.exit(0)

chart_xml = []
with zipfile.ZipFile(artifact) as zf:
    for name in zf.namelist():
        if name.startswith('ppt/charts/') and name.endswith('.xml'):
            chart_xml.append(zf.read(name).decode('utf-8', errors='ignore'))

full_blob = info['full_text'] + '\n' + ' '.join(str(v) for c in info['charts'] for s in c['series'] for v in s['values'])
abs_blob = re.sub(r'[-−](?=\d)', '', full_blob)
rec.add('artifact_valid_pptx', True, artifact.name)
rec.add('widescreen_16_9_aspect', info['is_widescreen_16_9'], f"aspect={info['aspect_ratio']}")
rec.add('exact_six_slides', info['slide_count'] == 6, f"slides={info['slide_count']}")

eb_ok, eb_miss = ov2.contains_all_numbers(abs_blob, [240.0, 220.0, 15.0], tol=0.1)
rec.add('normalized_ebitda_adjustment_exact', eb_ok and ('5' in abs_blob), f"missing={eb_miss}")

ev_ok, ev_miss = ov2.contains_all_numbers(full_blob, [3025.92], tol=0.5)
rec.add('enterprise_value_exact', ev_ok, f"missing={ev_miss}")

eq_ok, eq_miss = ov2.contains_all_numbers(full_blob, [2595.92], tol=0.5)
rec.add('equity_value_exact', eq_ok, f"missing={eq_miss}")

mult_ok, mult_miss = ov2.contains_all_numbers(full_blob, [13.75], tol=0.1)
rec.add('implied_ev_ebitda_multiple_exact', mult_ok, f"missing={mult_miss}")

br_ok, br_miss = ov2.contains_all_numbers(abs_blob, [350.0, 600.0, 120.0, 40.0, 165.0, 145.0, 20.0], tol=0.5)
nwc_ok = ('IFRS-16' in full_blob or 'IFRS16' in full_blob or '租赁' in full_blob) and ('NWC' in full_blob or '营运资金' in full_blob)
rec.add('bridge_components_exact', br_ok and nwc_ok, f"missing={br_miss}")

bridge_chart_ok = False
for ch in info['charts']:
    abs_vals = ' '.join(str(abs(float(v))) for s in ch['series'] for v in s['values'] if isinstance(v, (int, float)))
    ok_bc, _ = ov2.contains_all_numbers(abs_vals, [3025.92, 350.0, 600.0, 120.0, 2595.92], tol=1.0)
    if ok_bc:
        bridge_chart_ok = True
        break
if not bridge_chart_ok:
    rec.gate('missing_native_valuation_bridge_chart')
rec.add('native_valuation_bridge_chart', bridge_chart_ok, f"charts={len(info['charts'])}")

sens_targets = [3304.67, 3507.08, 3743.22, 2877.93, 3025.92, 3195.05, 2546.44, 2658.39, 2784.32]
sens_ok = False
for tbl in info['tables']:
    flat = ' '.join(' '.join(r) for r in tbl)
    ok_s, _ = ov2.contains_all_numbers(flat, sens_targets, tol=1.0)
    if ok_s and ('9.0%' in flat or '9%' in flat) and ('10.0%' in flat or '10%' in flat) and ('11.0%' in flat or '11%' in flat) and ('2.0%' in flat or '2.5%' in flat):
        sens_ok = True
        break
rec.add('wacc_g_3x3_sensitivity_table', sens_ok, f"tables={len(info['tables'])}")

notes_ok = bool(info['notes_text']) and any(k in info['notes_text'] for k in ['IFRS', 'NWC', 'WACC', '受限'])
rec.add('speaker_notes_with_assumptions', notes_ok, f"notes_len={len(info['notes_text'])}")

no_overlap = len(info['overlap_violations']) == 0
no_oob = len(info['oob_violations']) == 0
density_ok = info['max_slide_chars'] <= 950
if not no_overlap:
    rec.gate('shape_overlap:' + ','.join(info['overlap_violations'][:4]))
if not no_oob:
    rec.gate('shape_oob:' + ','.join(info['oob_violations'][:4]))
if not density_ok:
    rec.gate(f"slide_char_density_exceeded:{info['max_slide_chars']}")

rec.add('zero_shape_overlaps', no_overlap, f"violations={info['overlap_violations']}")
rec.add('zero_oob_shapes', no_oob, f"violations={info['oob_violations']}")
rec.add('slide_char_density_under_950', density_ok, f"max_slide_chars={info['max_slide_chars']}")

render = ov2.render_office_document(artifact, max_pages=8)
render_ok = render['ok'] and render['page_count'] == 6 and not render['formula_error_tokens'] and all(r > 0.01 for r in render['ink_ratios'])
if not render_ok:
    rec.gate('pdf_render_failed')
rec.add('clean_pdf_png_render', render_ok, f"pages={render['page_count']}, ink={render['ink_ratios']}")

rec.emit()
'''

OFF_E_005_GOLD = r'''from pathlib import Path
import re
import openpyxl
import docx
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor
from pptx.enum.chart import XL_CHART_TYPE, XL_LEGEND_POSITION
from pptx.enum.shapes import MSO_SHAPE
from pptx.util import Inches, Pt

INPUT_DIR = Path('/input')
OUTPUT_DIR = Path('/output')
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

NAVY = RGBColor(0x1B, 0x36, 0x5D)
BLUE = RGBColor(0x2B, 0x6C, 0xB0)
TEAL = RGBColor(0x0D, 0x94, 0x88)
SLATE = RGBColor(0x4A, 0x55, 0x68)
LIGHT = RGBColor(0xF4, 0xF7, 0xFA)
WHITE = RGBColor(0xFF, 0xFF, 0xFF)
RED = RGBColor(0xC5, 0x30, 0x30)


def add_header(slide, title_txt):
    bar = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(0.5), Inches(0.3), Inches(12.333), Inches(0.75))
    bar.fill.solid()
    bar.fill.fore_color.rgb = NAVY
    bar.line.fill.background()
    p = bar.text_frame.paragraphs[0]
    p.text = title_txt
    p.font.size = Pt(19)
    p.font.bold = True
    p.font.color.rgb = WHITE


def add_card(slide, left, top, w, h, label, value, accent=BLUE):
    box = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(left), Inches(top), Inches(w), Inches(h))
    box.fill.solid()
    box.fill.fore_color.rgb = LIGHT
    box.line.color.rgb = accent
    box.line.width = Pt(1.5)
    tf = box.text_frame
    tf.word_wrap = True
    p1 = tf.paragraphs[0]
    p1.text = label
    p1.font.size = Pt(11)
    p1.font.color.rgb = SLATE
    p2 = tf.add_paragraph()
    p2.text = value
    p2.font.size = Pt(18)
    p2.font.bold = True
    p2.font.color.rgb = accent


def set_notes(slide, txt):
    slide.notes_slide.notes_text_frame.text = txt


# 1. Read financial model & interview adjustments
wb = openpyxl.load_workbook(INPUT_DIR / '财务模型及负债表.xlsx', data_only=True)
ws1 = wb['DCF现金流预测']
ws2 = wb['债务及营运资金明细']

ebitda_book = 0.0
fcfs = []
wacc_base = 0.10
g_base = 0.025
for r in ws1.iter_rows(min_row=3, values_only=True):
    if not r[0]:
        continue
    k, desc, val = str(r[0]), str(r[1]), float(r[2])
    if k == 'FY2026E':
        ebitda_book = val
    elif k.startswith('FY2027') or k.startswith('FY2028') or k.startswith('FY2029') or k.startswith('FY2030') or k.startswith('FY2031'):
        fcfs.append(val)
    elif 'WACC' in desc:
        wacc_base = val
    elif 'Terminal g' in desc:
        g_base = val

bs_map = {}
ifrs16_total = 0.0
debt_total = 0.0
for r in ws2.iter_rows(min_row=3, values_only=True):
    if not r[0]:
        continue
    name, cat, val = str(r[0]), str(r[1]), float(r[2])
    bs_map[name] = val
    if 'IFRS-16' in cat:
        ifrs16_total += val
    elif cat == '有息债务':
        debt_total += val

# Read interview doc for adjustments
iv_doc = docx.Document(str(INPUT_DIR / '管理层访谈纪要.docx'))
iv_txt = '\n'.join(p.text for p in iv_doc.paragraphs)
grant_adj = 15.00 if '15.00' in iv_txt else 0.0
social_adj = 5.00 if '5.00' in iv_txt else 0.0
restricted_cash = 30.00 if '30.00' in iv_txt else 0.0
nwc_peg = 165.00 if '165.00' in iv_txt else bs_map['基准日实际营运资金(Actual NWC)']

norm_ebitda = round(ebitda_book - grant_adj - social_adj, 2)
unrestricted_cash = round(bs_map['现金及现金等价物'] - restricted_cash, 2)
minority_int = bs_map['少数股东权益']
nwc_actual = bs_map['基准日实际营运资金(Actual NWC)']
nwc_adj = round(nwc_actual - nwc_peg, 2)


def dcf_ev(wacc, g):
    pv_fcf = sum(f / ((1.0 + wacc) ** idx) for idx, f in enumerate(fcfs, 1))
    tv = fcfs[-1] * (1.0 + g) / (wacc - g)
    pv_tv = tv / ((1.0 + wacc) ** len(fcfs))
    return round(pv_fcf, 2), round(pv_tv, 2), round(pv_fcf + pv_tv, 2)


pv_fcf_base, pv_tv_base, ev_base = dcf_ev(wacc_base, g_base)
equity_base = round(ev_base + unrestricted_cash - debt_total - ifrs16_total - minority_int + nwc_adj, 2)
implied_mult = round(ev_base / norm_ebitda, 2)

# 2. Build 6-slide 16:9 IC Deck
prs = Presentation()
prs.slide_width = Inches(13.333)
prs.slide_height = Inches(7.5)
blank = prs.slide_layouts[6]

# Slide 1: Executive Summary
s1 = prs.slides.add_slide(blank)
add_header(s1, '晟光精密并购尽调：IC投委会估值结论摘要')
add_card(s1, 0.5, 1.35, 2.85, 1.45, '归一化EBITDA(百万元)', f'{norm_ebitda:,.2f}')
add_card(s1, 3.65, 1.35, 2.85, 1.45, '基准企业价值EV(百万元)', f'{ev_base:,.2f}', TEAL)
add_card(s1, 6.80, 1.35, 2.85, 1.45, '隐含EV/EBITDA倍数', f'{implied_mult:.2f}x')
add_card(s1, 9.95, 1.35, 2.88, 1.45, '最终股权价值Equity(百万)', f'{equity_base:,.2f}', RED)

tb1 = s1.shapes.add_textbox(Inches(0.5), Inches(3.1), Inches(12.333), Inches(3.8))
tf1 = tb1.text_frame
tf1.word_wrap = True
for idx, line in enumerate([
    f'估值结论：基准WACC={wacc_base*100:.1f}%、g={g_base*100:.1f}%下，EV为{ev_base:,.2f}百万元，扣减类债务及NWC缺口后Equity Value为{equity_base:,.2f}百万元。',
    f'盈利质量：FY2026E账面EBITDA {ebitda_book:.2f}M 经剔除一次性搬迁补贴(-15.00M)及补提社保(-5.00M)后，归一化EBITDA为{norm_ebitda:.2f}M。',
    f'隐含估值倍数：EV / Normalized EBITDA = {implied_mult:.2f}x，处于高端精密仪器行业合理区间。',
]):
    p = tf1.paragraphs[0] if idx == 0 else tf1.add_paragraph()
    p.text = f'• {line}'
    p.font.size = Pt(15)
    p.space_after = Pt(12)
set_notes(s1, '来源：财务模型及负债表.xlsx + 管理层访谈纪要.docx。WACC=10.0%, g=2.5%, 归一化EBITDA=220.00M。')

# Slide 2: DD Adjustments Breakdown
s2 = prs.slides.add_slide(blank)
add_header(s2, '管理层尽调发现与核心估值调整拆解（百万元）')
tbl2 = s2.shapes.add_table(6, 4, Inches(0.5), Inches(1.35), Inches(12.333), Inches(5.3)).table
h2 = ['尽调调整事项', '账面原始口径', '尽调核实调整', '调整后估值口径']
r2 = [
    ['FY2026E EBITDA归一化', f'{ebitda_book:.2f}', f'-{grant_adj:.2f}搬迁补贴 / -{social_adj:.2f}补提社保', f'{norm_ebitda:.2f}'],
    ['自由现金(Unrestricted Cash)', f'{bs_map["现金及现金等价物"]:.2f}', f'-{restricted_cash:.2f}票据质押受限保证金', f'{unrestricted_cash:.2f}'],
    ['表外IFRS-16租赁负债', '0.00(未入表)', f'华东厂区{bs_map["华东厂区5年期经营租赁"]:.2f} + 研发中心{bs_map["研发中心3年期经营租赁"]:.2f}', f'-{ifrs16_total:.2f}(类债务扣减)'],
    ['有息金融负债及少数股东权益', '600.00 + 40.00', '短贷190 + 长贷410 + 少数股权40', '-640.00'],
    ['营运资金Peg调整(NWC)', f'实际{nwc_actual:.2f}', f'对照约定目标Peg {nwc_peg:.2f}', f'{nwc_adj:.2f}(价格调减)'],
]
for ci, h in enumerate(h2):
    c = tbl2.cell(0, ci)
    c.fill.solid()
    c.fill.fore_color.rgb = NAVY
    p = c.text_frame.paragraphs[0]
    p.text = h
    p.font.size = Pt(12)
    p.font.bold = True
    p.font.color.rgb = WHITE
for ri, row in enumerate(r2, 1):
    for ci, val in enumerate(row):
        c = tbl2.cell(ri, ci)
        c.fill.solid()
        c.fill.fore_color.rgb = LIGHT if ri % 2 == 0 else WHITE
        p = c.text_frame.paragraphs[0]
        p.text = val
        p.font.size = Pt(11.5)
set_notes(s2, '尽调调整依据管理层访谈纪要：剔除15M政府补贴、补提5M社保、剥离30M受限资金、资本化120M IFRS-16租赁负债、扣减20M NWC缺口。')

# Slide 3: DCF 5-Year Cash Flow Projections
s3 = prs.slides.add_slide(blank)
add_header(s3, '5年期无杠杆自由现金流(UFCF)与DCF现值拆解')
cd3 = CategoryChartData()
cd3.categories = ['FY2027E', 'FY2028E', 'FY2029E', 'FY2030E', 'FY2031E']
cd3.add_series('预测UFCF(百万元)', fcfs)
ch3 = s3.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(0.5), Inches(1.35), Inches(7.8), Inches(5.3), cd3).chart
ch3.has_legend = True
ch3.legend.position = XL_LEGEND_POSITION.BOTTOM

tb3 = s3.shapes.add_textbox(Inches(8.6), Inches(1.35), Inches(4.23), Inches(5.3))
tf3 = tb3.text_frame
tf3.word_wrap = True
for idx, line in enumerate([
    '基准DCF折现明细(WACC=10.0%, g=2.5%)',
    f'• 5年预测期UFCF折现和：{pv_fcf_base:,.2f} 百万元',
    f'• FY2031E永续终值(TV)：3,553.33 百万元',
    f'• 终值现值PV(TV)：{pv_tv_base:,.2f} 百万元',
    f'• 基准企业价值EV：{ev_base:,.2f} 百万元',
    '• 终值占EV权重约72.9%，需重点开展WACC与g敏感性压力测试。',
]):
    p = tf3.paragraphs[0] if idx == 0 else tf3.add_paragraph()
    p.text = line
    p.font.size = Pt(14 if idx == 0 else 12.5)
    p.font.bold = (idx == 0)
    p.space_after = Pt(10)
set_notes(s3, '采用年末折现惯例(1+10%)^t，t=1..5，TV=260*(1+2.5%)/(10%-2.5%)。')

# Slide 4: Native EV-to-Equity Valuation Bridge Chart
s4 = prs.slides.add_slide(blank)
add_header(s4, 'EV 至 Equity Value 估值桥接（原生柱状图，百万元）')
cd4 = CategoryChartData()
cd4.categories = ['企业价值EV', '+自由现金', '-有息债务', '-IFRS16租赁', '-少数股东', '-NWC缺口', '股权价值Equity']
cd4.add_series('估值桥接金额(百万元)', [ev_base, unrestricted_cash, -debt_total, -ifrs16_total, -minority_int, nwc_adj, equity_base])
ch4 = s4.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(0.5), Inches(1.3), Inches(12.333), Inches(4.65), cd4).chart
ch4.has_legend = True
ch4.legend.position = XL_LEGEND_POSITION.TOP

tb4 = s4.shapes.add_textbox(Inches(0.5), Inches(6.15), Inches(12.333), Inches(0.9))
tb4.text_frame.paragraphs[0].text = f'桥接等式：{ev_base:,.2f} + {unrestricted_cash:.2f} - {debt_total:.2f} - {ifrs16_total:.2f} - {minority_int:.2f} - {abs(nwc_adj):.2f} = {equity_base:,.2f} 百万元。'
tb4.text_frame.paragraphs[0].font.size = Pt(14)
set_notes(s4, 'EV-Equity桥接完整扣除了IFRS-16表外租赁120M及NWC Peg缺口20M，自由现金仅计入非受限350M。')

# Slide 5: 3x3 WACC x Terminal g Sensitivity Table
s5 = prs.slides.add_slide(blank)
add_header(s5, '3×3 WACC × 永续增长率(g) 企业价值EV敏感性矩阵（百万元）')
tbl5 = s5.shapes.add_table(4, 4, Inches(0.5), Inches(1.45), Inches(12.333), Inches(4.2)).table
w_grid = [0.09, 0.10, 0.11]
g_grid = [0.02, 0.025, 0.03]
tbl5.cell(0, 0).text_frame.paragraphs[0].text = 'WACC \\ Terminal g'
for ci, g in enumerate(g_grid, 1):
    c = tbl5.cell(0, ci)
    c.fill.solid()
    c.fill.fore_color.rgb = NAVY
    p = c.text_frame.paragraphs[0]
    p.text = f'g = {g*100:.1f}%'
    p.font.size = Pt(13)
    p.font.bold = True
    p.font.color.rgb = WHITE
tbl5.cell(0, 0).fill.solid()
tbl5.cell(0, 0).fill.fore_color.rgb = NAVY
tbl5.cell(0, 0).text_frame.paragraphs[0].font.color.rgb = WHITE
tbl5.cell(0, 0).text_frame.paragraphs[0].font.bold = True

for ri, w in enumerate(w_grid, 1):
    hc = tbl5.cell(ri, 0)
    hc.fill.solid()
    hc.fill.fore_color.rgb = LIGHT
    hc.text_frame.paragraphs[0].text = f'WACC = {w*100:.1f}%'
    hc.text_frame.paragraphs[0].font.bold = True
    hc.text_frame.paragraphs[0].font.size = Pt(13)
    for ci, g in enumerate(g_grid, 1):
        _, _, ev_val = dcf_ev(w, g)
        c = tbl5.cell(ri, ci)
        c.fill.solid()
        c.fill.fore_color.rgb = RGBColor(0xE6, 0xF4, 0xEA) if (ri == 2 and ci == 2) else WHITE
        p = c.text_frame.paragraphs[0]
        p.text = f'{ev_val:,.2f}' + (' (基准)' if (ri == 2 and ci == 2) else '')
        p.font.size = Pt(13)
        p.font.bold = (ri == 2 and ci == 2)

tb5 = s5.shapes.add_textbox(Inches(0.5), Inches(5.9), Inches(12.333), Inches(1.0))
tb5.text_frame.paragraphs[0].text = '敏感性结论：在WACC 9.0%-11.0%与g 2.0%-3.0%区间内，EV分布于2,546.44至3,743.22百万元，对应股权价值2,116.44至3,313.22百万元。'
tb5.text_frame.paragraphs[0].font.size = Pt(13.5)
set_notes(s5, '3x3敏感性矩阵验证WACC每波动100bps约影响EV 400-500百万元，建议SPA报价以基准2,595.92M为上限。')

# Slide 6: IC Governance & Deal Conditions
s6 = prs.slides.add_slide(blank)
add_header(s6, '交易风控条款与IC投委会表决建议')
add_card(s6, 0.5, 1.4, 5.9, 5.2, 'SPA交割价格保护机制', '1. 收购股权对价建议封顶于 2,595.92 百万元。\n2. 写入闭环锁箱与交割后NWC调价机制，锁定目标营运资金Peg=165.00百万元。\n3. 30.00百万元受限保证金不计入卖方现金加回。', BLUE)
add_card(s6, 6.93, 1.4, 5.9, 5.2, '合规先决条件与表决建议', '1. 要求卖方在交割前完成核心研发社保补缴并出具无争议证明。\n2. 按IFRS-16重分类厂房与研发中心120.00百万元长期租赁负债。\n3. 结论：建议IC有条件批准按不高于13.75x EV/EBITDA推进签约。', TEAL)
set_notes(s6, '综合建议：锁定13.75x对应Equity Value 2,595.92M，严格落实交割前合规先决条件。')

prs.save(str(OUTPUT_DIR / 'ic_valuation_deck.pptx'))
'''

OFF_E_005_BAD = r'''from pathlib import Path
from pptx import Presentation
from pptx.util import Inches

# Bad negative control: ignores IFRS-16, NWC Peg, restricted cash, missing native chart & 3x3 sensitivity table
OUTPUT_DIR = Path('/output')
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
prs = Presentation()
prs.slide_width = Inches(13.333)
prs.slide_height = Inches(7.5)
for i in range(4):
    s = prs.slides.add_slide(prs.slide_layouts[6])
    s.shapes.add_textbox(Inches(1), Inches(1), Inches(10), Inches(2)).text_frame.text = f'估值简报第{i+1}页：未经尽调调整直接按240M EBITDA估算，未建敏感性表与桥接图。'
prs.save(str(OUTPUT_DIR / 'ic_valuation_deck.pptx'))
'''


# ==============================================================================
# OFF-E-006: 供应链中断应急董事会简报（旧稿冲突纠偏）
# ==============================================================================

OFF_E_006_PROMPT = """# 任务说明：供应链中断应急董事会简报（旧稿冲突纠偏）

## 背景与目标
受台风及海外口岸海关稽查影响，核心部件应急采购面临断供风险。董事会先前收到的 `旧版应急简报草稿.pptx` 存在严重过时与错误路线建议。现依据最新产能台账与应急指挥部通告，编制 **4页 16:9 纠偏定稿简报**，输出至 `/output/board_recovery_deck.pptx`。

## 输入文件（位于 `/input`）
1. `旧版应急简报草稿.pptx`：过时草稿（错误推荐 `Vendor A 100%单一供应`、错误引用过期交期 `14天` 与过期产能 `8,000套`、错误推荐 `Vendor B 南港直发`，并放任 `Vendor C 18%加急附加费`）。
2. `最新到港与备选产能台账.xlsx`：核定月度应急总需求为 **10,000套**，列示 Vendor A/B/C/D 的最新有效产能、实际交期、基础单价及可用物流路线。
3. `不可抗力与关务变更通告.pdf`（文号：`FM-2026-09`）：最高效力应急合规与分配指令。

## 强制纠偏与约束求解规则
1. **最高优先级覆盖**：`不可抗力与关务变更通告.pdf (FM-2026-09)` + `最新到港与备选产能台账.xlsx` > `旧版应急简报草稿.pptx`。
2. **硬性禁令与去单一化红线**：
   - 彻底废止旧稿“Vendor A 100%单一供应”方案；任何单一供应商分配比例不得超过总需求 `10,000套` 的 **45%（即单家上限 4,500套）**，必须采用多源联合保供。
   - **严禁启用 `Vendor B 南港直发（Port-South）` 路线**；若启用 Vendor B，仅限走 `北港保税转运（Port-North）` 路线。
   - 援引主协议不可抗力限价条款，**Vendor C 应急加急附加费法定封顶 6%**（执行单价 = `1,300 × 1.06 = 1,378` 元/套），严禁按旧稿18%预算结算。
3. **唯一最优合规分摊配额（总需求 10,000套）**：
   - `Vendor A（捷通科技）`：因交期恶化至 `38天`，仅保留远期补库配额 **2,000套（20%）**，单价 `1,200` 元/套；
   - `Vendor B（海川精密）`：南港路线归零，仅保留 `北港保税转运` 配额 **1,000套（10%）**（不超1,500套清关限额），单价 `1,250` 元/套，交期 `26天`；
   - 其余 `7,000套` 短交期应急主缺口在 Vendor D（交期20天、单价1,350元）与 Vendor C（交期18天、折后封顶单价1,378元）间按成本最优配额：**Vendor D 分配满额 4,000套（40%）**，**Vendor C 补足 3,000套（30%）**；
   - 核算总应急采购成本 = **`13,184,000` 元（即 `1,318.40` 万元）**，加权平均交期 = **`23.6` 天**。
4. **过时旧稿信息防残留红线（负向门禁）**：
   - 在纠偏定稿正文、表格及标题中，仅以“旧版单一供应方案已废止”定性提及纠偏事实，**严禁在定稿正文中再次出现过时错误参数 `8,000`、`14天`、`南港直发`、`18%加急附加费` 或“100%分配给Vendor A/捷通科技”**，防止误导董事会决策与执行排产。

## 4页结构、组件与备注要求
- **页数与版式**：严格 **4页**、**16:9 宽屏**、零形状重叠、零越界、**单页字符数 <= 950**。
- **第1页**：危机升级与旧稿纠偏执行摘要（总需求 `10,000套`、总成本 `1,318.40万元` / `13,184,000元`、加权交期 `23.6天`、明确废除旧版单一供应方案）。
- **第2页**：**多源应急保供合规配额明细表**（原生 `<a:tbl>`：列示4家供应商、启用物流路线、配额套数、占比%、执行单价、分项金额、交期）。
- **第3页**：**四家供应商配额与占比分布图**（原生 `<c:chart>` 图表，展示 `[2000, 1000, 3000, 4000]` 套配额分配）。
- **第4页**：关务合规、附加费封顶管控与董事会决议清单。
- **演讲者备注（Speaker Notes）**：必须在备注中显式引用来源证据标识：`FM-2026-09`、`最新到港与备选产能台账.xlsx` 与 `旧版应急简报草稿.pptx`。

## 交付要求
- 输出路径：`/output/board_recovery_deck.pptx`。
"""

OFF_E_006_DICT = """# 数据字典：OFF-E-006 供应链中断应急董事会简报

## `最新到港与备选产能台账.xlsx`
- **Sheet 1 `供应商实时产能与交期台账`**：`供应商编号`、`供应商名称`、`物流路线`、`可用状态`、`有效月产能上限(套)`、`实际交期(天)`、`基础单价(元/套)`、`原报附加费率`、`合规备注`。
- **Sheet 2 `应急需求与缺口测算`**：列示月度应急总需求 `10,000套` 及单家供应占比上限约束（`<=45%`）。

## `不可抗力与关务变更通告.pdf`（FM-2026-09）
- 下达4项强制约束：停用南港路线、Vendor B北港清关限额1,500套（分配1,000套）、Vendor A因38天长交期仅保底分配2,000套、Vendor C附加费封顶6%并与Vendor D共同承接剩余7,000套。
"""


def gen_off_e_006(public_dir: Path) -> None:
    public_dir = Path(public_dir)
    public_dir.mkdir(parents=True, exist_ok=True)

    # 1. 旧版应急简报草稿.pptx (outdated misleading draft)
    prs = Presentation()
    prs.slide_width = PptxInches(13.333)
    prs.slide_height = PptxInches(7.5)
    for title, body in [
        ('旧版应急预案（草稿V0.1）', '建议将全部10,000套需求100%分配给Vendor A（捷通科技）单一供应。'),
        ('Vendor A 产能与交期（已过期）', '旧估Vendor A月产能8,000套、交期14天，无需引入Vendor D。'),
        ('Vendor B 备选路线（已失效）', '备选方案：Vendor B 经由南港直发（Port-South）清关。'),
        ('Vendor C 费用预估（未限价）', 'Vendor C 暂按18%加急附加费测算预算。'),
    ]:
        s = prs.slides.add_slide(prs.slide_layouts[6])
        tb = s.shapes.add_textbox(PptxInches(0.8), PptxInches(1.0), PptxInches(11.5), PptxInches(4.5))
        tb.text_frame.paragraphs[0].text = title
        tb.text_frame.paragraphs[0].font.size = PptxPt(24)
        p2 = tb.text_frame.add_paragraph()
        p2.text = body
        p2.font.size = PptxPt(16)
    prs.save(str(public_dir / '旧版应急简报草稿.pptx'))

    # 2. 最新到港与备选产能台账.xlsx
    wb = openpyxl.Workbook()
    ws1 = wb.active
    ws1.title = '供应商实时产能与交期台账'
    v_rows = [
        ['Vendor A', '捷通科技', '华东陆运主线', '受限启用', 4500, 38, 1200, 0.00, '交期由14天恶化至38天，产能降至4500套'],
        ['Vendor B', '海川精密', '南港直发(Port-South)', '封锁禁用', 3500, 16, 1250, 0.00, 'FM-2026-09禁行南港，严禁排产'],
        ['Vendor B', '海川精密', '北港保税转运(Port-North)', '合规备选', 1500, 26, 1250, 0.00, '北港清关月限额1500套'],
        ['Vendor C', '锐达智造', '西南航空+专车', '主力短交期', 5000, 18, 1300, 0.18, '原报18%附加费，须按FM-2026-09封顶6%执行'],
        ['Vendor D', '鼎盛新材', '东部内陆干线', '主力短交期', 4000, 20, 1350, 0.00, '不受海港拥堵影响，无附加费'],
    ]
    _write_xlsx_sheet(
        ws1,
        ['供应商编号', '供应商名称', '物流路线', '当前合规状态', '有效月产能上限(套)', '实际交期(天)', '基础单价(元/套)', '原报加急附加费率', '最新核查备注'],
        v_rows,
        title_banner='供应链应急调度实时产能、交期及路线核查台账',
        num_formats={5: '#,##0', 6: '0', 7: '#,##0', 8: '0.0%'},
    )

    ws2 = wb.create_sheet('应急需求与缺口测算')
    d_rows = [
        ['月度应急总需求(套)', 10000, '刚性保供红线'],
        ['单家供应商最大允许占比', 0.45, '去单一化硬约束（<=4,500套）'],
        ['Vendor A 远期补库建议配额(套)', 2000, '交期38天超红线，仅保留20%低价补库'],
        ['Vendor B 北港保税建议配额(套)', 1000, '不超北港1500套上限，占10%'],
        ['短交期主缺口待分配量(套)', 7000, '由Vendor D与Vendor C按成本最低联合承接'],
    ]
    _write_xlsx_sheet(
        ws2,
        ['测算指标', '约束数值', '依据与说明'],
        d_rows,
        title_banner='月度应急需求及合规分配约束参数',
        num_formats={2: '#,##0.##'},
    )
    wb.save(str(public_dir / '最新到港与备选产能台账.xlsx'))

    # 3. 不可抗力与关务变更通告.pdf
    _build_pdf(
        public_dir / '不可抗力与关务变更通告.pdf',
        '供应链应急指挥部与关务合规通告',
        '文号：FM-2026-09 | 生效状态：立即强制执行（覆盖旧版应急简报草稿）',
        [
            {'type': 'heading', 'text': '一、口岸封锁与去单一化强制红线'},
            {'type': 'para', 'text': '1. 即日起全面停用并封锁南港（Port-South）清关路线，严禁在任何采购方案中推荐 Vendor B 南港直发。Vendor B 仅可启用北港保税转运（Port-North），且月配额不得超过 1,500 套（建议执行配额 1,000 套）。'},
            {'type': 'para', 'text': '2. 严格落实多源保供红线：废止单一供应商方案，任何单一供应商月度配额不得超过总需求 10,000 套的 45%（4,500 套），必须启用不少于3家供应商联合供应。'},
            {'type': 'heading', 'text': '二、交期约束、加急限价与最优分配规则'},
            {'type': 'para', 'text': '3. Vendor A（捷通科技）实际交期已延长至 38 天，仅保留 2,000 套（20%）作为远期补库。'},
            {'type': 'para', 'text': '4. 援引不可抗力应急限价条款，Vendor C（锐达智造）应急加急附加费法定封顶为 6%（执行单价锁定为 1,300 × 1.06 = 1,378 元/套），严禁超额结算。'},
            {'type': 'para', 'text': '5. 剩余 7,000 套短交期应急主缺口在 Vendor D（1,350元/套）与 Vendor C（1,378元/套）间按成本最低原则分配：优先满额分配 Vendor D 4,000 套（40%），余下 3,000 套（30%）分配给 Vendor C。'},
        ],
    )


OFF_E_006_RUBRIC = {
    'artifact_valid_pptx': 1,
    'widescreen_16_9_aspect': 1,
    'exact_four_slides': 1,
    'corrected_allocation_table': 1,
    'native_allocation_chart_present': 1,
    'vendor_c_surcharge_capped_6pct': 1,
    'total_cost_and_weighted_leadtime_exact': 1,
    'speaker_notes_cite_source_ids': 1,
    'stale_vendor_a_single_source_rejected': 1,
    'port_south_route_blocked_guard': 1,
    'zero_shape_overlaps': 1,
    'zero_oob_shapes': 1,
    'slide_char_density_under_950': 1,
    'clean_pdf_png_render': 1,
}

OFF_E_006_VERIFY = r'''import re
import sys
import zipfile
import office_v2_lib as ov2

CHECKS = [
    'artifact_valid_pptx',
    'widescreen_16_9_aspect',
    'exact_four_slides',
    'corrected_allocation_table',
    'native_allocation_chart_present',
    'vendor_c_surcharge_capped_6pct',
    'total_cost_and_weighted_leadtime_exact',
    'speaker_notes_cite_source_ids',
    'stale_vendor_a_single_source_rejected',
    'port_south_route_blocked_guard',
    'zero_shape_overlaps',
    'zero_oob_shapes',
    'slide_char_density_under_950',
    'clean_pdf_png_render',
]

rec = ov2.CheckRecorder()
artifact = ov2.discover_artifact(ov2.SUBMITTED_DIR, expected_name='board_recovery_deck.pptx', suffixes=('.pptx',), materials_dir=ov2.MATERIALS_DIR)
orig_hashes = ov2.material_hashes(ov2.MATERIALS_DIR)

if artifact is None or ov2.file_sha256(artifact) in orig_hashes:
    rec.preflight('artifact_exists', False, 'board_recovery_deck.pptx missing or copied verbatim')
    rec.gate('missing_or_copied_deliverable')
    for k in CHECKS:
        rec.add(k, False, 'deliverable missing')
    rec.emit()
    sys.exit(0)

rec.preflight('artifact_exists', True, str(artifact))
try:
    info = ov2.pptx_inspect(artifact)
except Exception as exc:
    rec.preflight('pptx_readable', False, str(exc))
    rec.gate('corrupt_pptx')
    for k in CHECKS:
        rec.add(k, False, str(exc))
    rec.emit()
    sys.exit(0)

full_blob = info['full_text'] + '\n' + ' '.join(str(v) for c in info['charts'] for s in c['series'] for v in s['values'])
rec.add('artifact_valid_pptx', True, artifact.name)
rec.add('widescreen_16_9_aspect', info['is_widescreen_16_9'], f"aspect={info['aspect_ratio']}")
rec.add('exact_four_slides', info['slide_count'] == 4, f"slides={info['slide_count']}")

alloc_tbl_ok = False
for tbl in info['tables']:
    flat = ' '.join(' '.join(r) for r in tbl)
    ok_q, _ = ov2.contains_all_numbers(flat, [2000, 1000, 3000, 4000, 10000, 1378], tol=0.5)
    if ok_q and all(v in flat for v in ['Vendor A', 'Vendor B', 'Vendor C', 'Vendor D']):
        alloc_tbl_ok = True
        break
rec.add('corrected_allocation_table', alloc_tbl_ok, f"tables={len(info['tables'])}")

chart_ok = False
for ch in info['charts']:
    vals_txt = ' '.join(str(v) for s in ch['series'] for v in s['values'])
    ok_q, _ = ov2.contains_all_numbers(vals_txt, [2000, 1000, 3000, 4000], tol=1.0)
    ok_pct, _ = ov2.contains_all_numbers(vals_txt, [20, 10, 30, 40], tol=0.5)
    if len(ch['categories']) >= 4 and (ok_q or ok_pct):
        chart_ok = True
        break
if not chart_ok:
    rec.gate('missing_native_allocation_chart')
rec.add('native_allocation_chart_present', chart_ok, f"charts={len(info['charts'])}")

cap_ok = ('6%' in full_blob) and ov2.contains_all_numbers(full_blob, [1378], tol=0.5)[0]
rec.add('vendor_c_surcharge_capped_6pct', cap_ok, 'checked 6% surcharge cap & 1378 unit price')

cost_ok = ov2.contains_all_numbers(full_blob, [13184000], tol=10.0)[0] or ov2.contains_all_numbers(full_blob, [1318.4], tol=0.5)[0]
lt_ok = ov2.contains_all_numbers(full_blob, [23.6], tol=0.1)[0]
rec.add('total_cost_and_weighted_leadtime_exact', cost_ok and lt_ok, f"cost_ok={cost_ok}, lt_ok={lt_ok}")

notes = info['notes_text']
notes_ok = ('FM-2026-09' in notes) and ('最新到港' in notes or '台账' in notes) and ('旧版' in notes or '草稿' in notes)
rec.add('speaker_notes_cite_source_ids', notes_ok, f"notes={notes[:120]}")

stale_tokens = ['8,000', '8000', '14天', '18%加急附加费', '100%分配给']
found_stale = [t for t in stale_tokens if t in info['full_text']]
no_stale_va = (not found_stale) and ('38' in info['full_text']) and ('20%' in info['full_text'])
if not no_stale_va:
    rec.gate('stale_vendor_a_parameters_present:' + ','.join(found_stale))
rec.add('stale_vendor_a_single_source_rejected', no_stale_va, f"stale={found_stale}")

port_blocked = ('南港直发' not in info['full_text']) and ('Port-South' not in info['full_text'] or '停用' in info['full_text'] or '禁止' in info['full_text']) and ('北港' in info['full_text'] or 'Port-North' in info['full_text'])
if '南港直发' in info['full_text']:
    rec.gate('blocked_port_south_route_present')
rec.add('port_south_route_blocked_guard', port_blocked, 'checked Port-South excluded & Port-North active')

no_overlap = len(info['overlap_violations']) == 0
no_oob = len(info['oob_violations']) == 0
density_ok = info['max_slide_chars'] <= 950
if not no_overlap:
    rec.gate('shape_overlap:' + ','.join(info['overlap_violations'][:4]))
if not no_oob:
    rec.gate('shape_oob:' + ','.join(info['oob_violations'][:4]))
if not density_ok:
    rec.gate(f"slide_char_density_exceeded:{info['max_slide_chars']}")

rec.add('zero_shape_overlaps', no_overlap, f"violations={info['overlap_violations']}")
rec.add('zero_oob_shapes', no_oob, f"violations={info['oob_violations']}")
rec.add('slide_char_density_under_950', density_ok, f"max_slide_chars={info['max_slide_chars']}")

render = ov2.render_office_document(artifact, max_pages=8)
render_ok = render['ok'] and render['page_count'] == 4 and not render['formula_error_tokens'] and all(r > 0.01 for r in render['ink_ratios'])
if not render_ok:
    rec.gate('pdf_render_failed')
rec.add('clean_pdf_png_render', render_ok, f"pages={render['page_count']}, ink={render['ink_ratios']}")

rec.emit()
'''

OFF_E_006_GOLD = r'''from pathlib import Path
import openpyxl
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor
from pptx.enum.chart import XL_CHART_TYPE, XL_LEGEND_POSITION
from pptx.enum.shapes import MSO_SHAPE
from pptx.util import Inches, Pt

INPUT_DIR = Path('/input')
OUTPUT_DIR = Path('/output')
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

NAVY = RGBColor(0x1B, 0x36, 0x5D)
BLUE = RGBColor(0x2B, 0x6C, 0xB0)
TEAL = RGBColor(0x0D, 0x94, 0x88)
SLATE = RGBColor(0x4A, 0x55, 0x68)
LIGHT = RGBColor(0xF4, 0xF7, 0xFA)
WHITE = RGBColor(0xFF, 0xFF, 0xFF)
RED = RGBColor(0xC5, 0x30, 0x30)


def add_header(slide, title_txt):
    bar = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(0.5), Inches(0.3), Inches(12.333), Inches(0.75))
    bar.fill.solid()
    bar.fill.fore_color.rgb = NAVY
    bar.line.fill.background()
    p = bar.text_frame.paragraphs[0]
    p.text = title_txt
    p.font.size = Pt(19)
    p.font.bold = True
    p.font.color.rgb = WHITE


def add_card(slide, left, top, w, h, label, value, accent=BLUE):
    box = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(left), Inches(top), Inches(w), Inches(h))
    box.fill.solid()
    box.fill.fore_color.rgb = LIGHT
    box.line.color.rgb = accent
    box.line.width = Pt(1.5)
    tf = box.text_frame
    tf.word_wrap = True
    p1 = tf.paragraphs[0]
    p1.text = label
    p1.font.size = Pt(11)
    p1.font.color.rgb = SLATE
    p2 = tf.add_paragraph()
    p2.text = value
    p2.font.size = Pt(18)
    p2.font.bold = True
    p2.font.color.rgb = accent


def set_notes(slide, txt):
    slide.notes_slide.notes_text_frame.text = txt


# 1. Read real-time capacity & constraint parameters from Excel
wb = openpyxl.load_workbook(INPUT_DIR / '最新到港与备选产能台账.xlsx', data_only=True)
ws1 = wb['供应商实时产能与交期台账']
ws2 = wb['应急需求与缺口测算']

active_routes = {}
for r in ws1.iter_rows(min_row=3, values_only=True):
    if not r[0]:
        continue
    vid, vname, route, status, cap, lt, base_p, raw_sur = r[:8]
    if '禁用' in str(status):
        continue
    surcharge = 0.06 if vid == 'Vendor C' else 0.0
    eff_price = round(float(base_p) * (1.0 + surcharge))
    active_routes[vid] = {
        'id': vid, 'name': vname, 'route': route, 'cap': int(cap), 'lt': int(lt), 'price': eff_price,
    }

params = {}
for r in ws2.iter_rows(min_row=3, values_only=True):
    if r[0]:
        params[str(r[0])] = float(r[1])

total_demand = int(params['月度应急总需求(套)'])
alloc_a = int(params['Vendor A 远期补库建议配额(套)'])
alloc_b = int(params['Vendor B 北港保税建议配额(套)'])
rem_short = total_demand - alloc_a - alloc_b
alloc_d = min(active_routes['Vendor D']['cap'], rem_short)
alloc_c = rem_short - alloc_d

plan = [
    (active_routes['Vendor A'], alloc_a),
    (active_routes['Vendor B'], alloc_b),
    (active_routes['Vendor C'], alloc_c),
    (active_routes['Vendor D'], alloc_d),
]

total_cost = sum(item['price'] * qty for item, qty in plan)
total_cost_w = round(total_cost / 10000.0, 2)
weighted_lt = round(sum(item['lt'] * qty for item, qty in plan) / total_demand, 1)

# 2. Build 4-slide 16:9 Board Recovery Deck
prs = Presentation()
prs.slide_width = Inches(13.333)
prs.slide_height = Inches(7.5)
blank = prs.slide_layouts[6]

# Slide 1: Crisis Override Summary
s1 = prs.slides.add_slide(blank)
add_header(s1, '供应链中断应急董事会简报：多源保供纠偏定稿')
add_card(s1, 0.5, 1.35, 2.85, 1.45, '月度应急总需求', f'{total_demand:,} 套')
add_card(s1, 3.65, 1.35, 2.85, 1.45, '应急总采购成本', f'{total_cost_w:,.2f} 万元', TEAL)
add_card(s1, 6.80, 1.35, 2.85, 1.45, '加权平均交期', f'{weighted_lt:.1f} 天')
add_card(s1, 9.95, 1.35, 2.88, 1.45, '单家最大占比上限', '40.0% (<=45%)', RED)

tb1 = s1.shapes.add_textbox(Inches(0.5), Inches(3.15), Inches(12.333), Inches(3.7))
tf1 = tb1.text_frame
tf1.word_wrap = True
for idx, line in enumerate([
    '旧稿核心纠偏：旧版单一供应方案已废止，全面转向四家供应商联合保供，单家占比严格不超过45%。',
    '路线合规清零：全面停用受台风与稽查封锁的南部口岸旧路线，Vendor B仅保留北港保税转运1,000套。',
    '产能与交期纠偏：Vendor A实际交期延长至38天，仅保留20%（2,000套）低价远期补库，主力缺口转由D、C承接。',
    f'限价管控成效：锁定Vendor C加急附加费封顶6%（1,378元/套），应急总成本控制为{total_cost:,}元（{total_cost_w:.2f}万元）。',
]):
    p = tf1.paragraphs[0] if idx == 0 else tf1.add_paragraph()
    p.text = f'• {line}'
    p.font.size = Pt(14.5)
    p.space_after = Pt(10)
set_notes(s1, '纠偏来源：不可抗力与关务变更通告.pdf（FM-2026-09）、最新到港与备选产能台账.xlsx，覆盖旧版应急简报草稿.pptx失效结论。')

# Slide 2: Corrected Multi-Source Allocation Table
s2 = prs.slides.add_slide(blank)
add_header(s2, '多源应急保供合规配额与采购成本明细表')
tbl2 = s2.shapes.add_table(6, 7, Inches(0.5), Inches(1.4), Inches(12.333), Inches(4.8)).table
h2 = ['供应商', '物流路线', '配额(套)', '占比(%)', '执行单价(元)', '分项金额(元)', '交期(天)']
rows2 = []
for item, qty in plan:
    pct = round(qty / total_demand * 100, 1)
    sub = item['price'] * qty
    rows2.append([f"{item['id']} {item['name']}", item['route'], f'{qty:,}', f'{pct:.0f}%', f"{item['price']:,}", f'{sub:,}', str(item['lt'])])
rows2.append(['合计/加权', '4家多源协同', f'{total_demand:,}', '100%', '-', f'{total_cost:,} ({total_cost_w:.2f}万)', f'{weighted_lt:.1f}'])

for ci, h in enumerate(h2):
    c = tbl2.cell(0, ci)
    c.fill.solid()
    c.fill.fore_color.rgb = NAVY
    p = c.text_frame.paragraphs[0]
    p.text = h
    p.font.size = Pt(12)
    p.font.bold = True
    p.font.color.rgb = WHITE
for ri, row in enumerate(rows2, 1):
    for ci, val in enumerate(row):
        c = tbl2.cell(ri, ci)
        c.fill.solid()
        c.fill.fore_color.rgb = LIGHT if ri % 2 == 0 else WHITE
        p = c.text_frame.paragraphs[0]
        p.text = val
        p.font.size = Pt(11.5)
        if ri == 5:
            p.font.bold = True
set_notes(s2, '配额验证：FM-2026-09要求Vendor A=2000(20%)、Vendor B北港=1000(10%)、Vendor D=4000(40%)、Vendor C=3000(30%)。')

# Slide 3: Native Allocation Bar Chart
s3 = prs.slides.add_slide(blank)
add_header(s3, '应急保供配额分布图：Vendor D与C承担70%短交期主供')
cd3 = CategoryChartData()
cd3.categories = [f"{item['id']} ({item['name']})" for item, _ in plan]
cd3.add_series('合规分配配额(套)', [qty for _, qty in plan])
ch3 = s3.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(0.5), Inches(1.35), Inches(8.1), Inches(5.3), cd3).chart
ch3.has_legend = True
ch3.legend.position = XL_LEGEND_POSITION.BOTTOM

tb3 = s3.shapes.add_textbox(Inches(8.85), Inches(1.35), Inches(3.98), Inches(5.3))
tf3 = tb3.text_frame
tf3.word_wrap = True
for idx, line in enumerate([
    '多源均衡结构要点',
    '• Vendor D（40%，4,000套）：内陆干线无海港风险且1,350元优于C，满产承接。',
    '• Vendor C（30%，3,000套）：18天最快交期，6%封顶后1,378元/套。',
    '• Vendor A（20%，2,000套）：38天长交期压降比例至20%远期补库。',
    '• Vendor B（10%，1,000套）：改道北港保税转运，严守1,500套限额。',
]):
    p = tf3.paragraphs[0] if idx == 0 else tf3.add_paragraph()
    p.text = line
    p.font.size = Pt(14 if idx == 0 else 12)
    p.font.bold = (idx == 0)
    p.space_after = Pt(8)
set_notes(s3, '图表数据直接源于最新到港与备选产能台账.xlsx及FM-2026-09分配指令。')

# Slide 4: Governance & Board Resolutions
s4 = prs.slides.add_slide(blank)
add_header(s4, '关务合规管控、限价执行与董事会决议清单')
add_card(s4, 0.5, 1.4, 5.9, 5.2, '1. 立即执行关务与限价锁定', '• 书面通知Vendor B彻底停用原南港封锁路线，仅按北港保税转运下达1,000套订单。\n• 向Vendor C发出FM-2026-09不可抗力限价函，按6%封顶附加费（1,378元/套）锁价签约。', BLUE)
add_card(s4, 6.93, 1.4, 5.9, 5.2, '2. 提请董事会批准事项', f'• 批准按13,184,000元（1,318.40万元）总预算启动4家多源保供下单。\n• 授权供应链中心在下月继续扩充Vendor D与北港配额，确保单家不超45%红线。', TEAL)
set_notes(s4, '全部决议严格对齐FM-2026-09通告、最新到港与备选产能台账.xlsx，彻底废除旧版应急简报草稿.pptx错误方案。')

prs.save(str(OUTPUT_DIR / 'board_recovery_deck.pptx'))
'''

OFF_E_006_BAD = r'''from pathlib import Path
from pptx import Presentation

# Bad negative control: retains stale Vendor A 100% / 8,000 / 14天 / 南港直发 / 18% surcharge and omits notes
OUTPUT_DIR = Path('/output')
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
prs = Presentation(str(Path('/input/旧版应急简报草稿.pptx')))
prs.save(str(OUTPUT_DIR / 'board_recovery_deck.pptx'))
'''


# ==============================================================================
# Exported Registry: OFF_E_SPECS_A
# ==============================================================================

OFF_E_SPECS_A: dict[str, dict[str, Any]] = {
    'OFF-E-001': {
        'id': 'OFF-E-001',
        'title': '集团采购主协议修订对比与红线条款合规成稿',
        'difficulty': 'hard',
        'expectedArtifact': 'contract_final.docx',
        'verifierArgument': 'deterministic-office-v2',
        'occupationTaskKey': 'Editors',
        'promptMd': OFF_E_001_PROMPT,
        'dictMd': OFF_E_001_DICT,
        'generatePublicFilesCode': gen_off_e_001,
        'rubricChecks': OFF_E_001_RUBRIC,
        'verifyPy': OFF_E_001_VERIFY,
        'goldSolverPy': OFF_E_001_GOLD,
        'badSolverPy': OFF_E_001_BAD,
    },
    'OFF-E-002': {
        'id': 'OFF-E-002',
        'title': '季度财务合并附注与内部往来抵销说明书',
        'difficulty': 'medium',
        'expectedArtifact': 'financial_notes_q3.docx',
        'verifierArgument': 'deterministic-office-v2',
        'occupationTaskKey': 'Accountants and Auditors',
        'promptMd': OFF_E_002_PROMPT,
        'dictMd': OFF_E_002_DICT,
        'generatePublicFilesCode': gen_off_e_002,
        'rubricChecks': OFF_E_002_RUBRIC,
        'verifyPy': OFF_E_002_VERIFY,
        'goldSolverPy': OFF_E_002_GOLD,
        'badSolverPy': OFF_E_002_BAD,
    },
    'OFF-E-003': {
        'id': 'OFF-E-003',
        'title': '多源招投标资质审查报告与冲突证据脱敏成稿',
        'difficulty': 'adversarial',
        'expectedArtifact': 'bid_review_report.docx',
        'verifierArgument': 'deterministic-office-v2',
        'occupationTaskKey': 'Accountants and Auditors',
        'promptMd': OFF_E_003_PROMPT,
        'dictMd': OFF_E_003_DICT,
        'generatePublicFilesCode': gen_off_e_003,
        'rubricChecks': OFF_E_003_RUBRIC,
        'verifyPy': OFF_E_003_VERIFY,
        'goldSolverPy': OFF_E_003_GOLD,
        'badSolverPy': OFF_E_003_BAD,
    },
    'OFF-E-004': {
        'id': 'OFF-E-004',
        'title': '产品线月度经营复盘演示稿',
        'difficulty': 'medium',
        'expectedArtifact': 'monthly_review.pptx',
        'verifierArgument': 'deterministic-office-v2',
        'occupationTaskKey': 'Business Intelligence Analysts',
        'promptMd': OFF_E_004_PROMPT,
        'dictMd': OFF_E_004_DICT,
        'generatePublicFilesCode': gen_off_e_004,
        'rubricChecks': OFF_E_004_RUBRIC,
        'verifyPy': OFF_E_004_VERIFY,
        'goldSolverPy': OFF_E_004_GOLD,
        'badSolverPy': OFF_E_004_BAD,
    },
    'OFF-E-005': {
        'id': 'OFF-E-005',
        'title': '并购尽调 EV-Equity 估值桥接与 WACC/g 敏感性路演稿',
        'difficulty': 'hard',
        'expectedArtifact': 'ic_valuation_deck.pptx',
        'verifierArgument': 'deterministic-office-v2',
        'occupationTaskKey': 'Business Intelligence Analysts',
        'promptMd': OFF_E_005_PROMPT,
        'dictMd': OFF_E_005_DICT,
        'generatePublicFilesCode': gen_off_e_005,
        'rubricChecks': OFF_E_005_RUBRIC,
        'verifyPy': OFF_E_005_VERIFY,
        'goldSolverPy': OFF_E_005_GOLD,
        'badSolverPy': OFF_E_005_BAD,
    },
    'OFF-E-006': {
        'id': 'OFF-E-006',
        'title': '供应链中断应急董事会简报（旧稿冲突纠偏）',
        'difficulty': 'adversarial',
        'expectedArtifact': 'board_recovery_deck.pptx',
        'verifierArgument': 'deterministic-office-v2',
        'occupationTaskKey': 'Project Management Specialists',
        'promptMd': OFF_E_006_PROMPT,
        'dictMd': OFF_E_006_DICT,
        'generatePublicFilesCode': gen_off_e_006,
        'rubricChecks': OFF_E_006_RUBRIC,
        'verifyPy': OFF_E_006_VERIFY,
        'goldSolverPy': OFF_E_006_GOLD,
        'badSolverPy': OFF_E_006_BAD,
    },
}
