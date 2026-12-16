"""Business relationships checked on the submitted files in the Office 2.1 verifier."""
import re
from math import isclose
import openpyxl


def number(text):
    if isinstance(text, (int, float)):
        return float(text)
    value = re.sub(r'[\s,，￥¥]', '', str(text)).replace('−', '-')
    m = re.fullmatch(r'([+-]?\d+(?:\.\d+)?)(?:元|人[·.]?季|[%％]|百万元|M|倍)?(?:[（(]基准[）)])?', value)
    return float(m[1]) if m else None


def owner(wb, warehouse, team):
    assignments = []
    for sheet in wb:
        for row in sheet.values:
            cells = [str(v).strip() for v in row if v is not None]
            if any(v in (warehouse, warehouse[0]) for v in cells):
                assignments.extend(re.findall('发货班|收货班', ' '.join(cells)))
    return set(assignments) == {team}


def bridge(charts):
    labels = ('企业价值|EV', '现金|CASH', '债务|借款|DEBT', '租赁|IFRS', '少数|MI|NCI', '营运|NWC', '股权|EQUITY')
    values = (3025.92, 350, -600, -120, -40, -20, 2595.92)
    for chart in charts:
        if chart['slide'] != 4 or len(chart['categories']) != len(values):
            continue
        if not all(re.search(pattern, category, re.I) for pattern, category in zip(labels, chart['categories'])):
            continue
        for series in chart['series']:
            if len(series['values']) == len(values) and all(
                x is not None and abs(x-y) < 0.011 for x,y in zip(series['values'], values)
            ):
                return True
    return False


def sensitivity(path):
    from pptx import Presentation
    slides = Presentation(path).slides
    if len(slides) < 5:
        return False
    tables = [[[c.text.strip() for c in row.cells] for row in shape.table.rows]
              for shape in slides[4].shapes if shape.has_table]
    expected = {(w, g): ev for w, values in (
        (9, (3304.67, 3507.08, 3743.22)), (10, (2877.93, 3025.92, 3195.05)),
        (11, (2546.44, 2658.39, 2784.32))) for g, ev in zip((2, 2.5, 3), values)}
    def rate(s):
        match = re.search(r'(\d+(?:\.\d+)?)\s*[%％]', s)
        return float(match[1]) if match else None
    for table in tables:
        for h, header in enumerate(table):
            cols = [(j, rate(c)) for j, c in enumerate(header) if rate(c) in (2, 2.5, 3)]
            if len(cols) != 3:
                continue
            points = []
            for row in table[h+1:]:
                w = rate(row[0])
                if w in (9, 10, 11):
                    points.extend(((w, g), number(row[j])) for j, g in cols if j < len(row))
            if len(points) == 9 and set(dict(points)) == set(expected):
                return all(v is not None and abs(v-expected[k]) <= 0.011 for k, v in points)
    return False


def invoice_rows(pdf, materials):
    import pdfplumber
    inputs = openpyxl.load_workbook(materials/'对账明细与税率表.xlsx', data_only=True)
    source = {}
    for sheet in ('本期开票明细', '红字冲减贷项单'):
        for row in inputs[sheet].iter_rows(min_row=2, values_only=True):
            if row[0]:
                source[row[0]] = row
    inputs.close()
    seen = set()
    with pdfplumber.open(pdf) as doc:
        for page_no, page in enumerate(doc.pages):
            for table in page.extract_tables():
                for row in table:
                    fields = [re.sub(r'\s+', '', x or '') for x in row]
                    ids = [v for v in fields if re.fullmatch(r'(LN|CM)-\d+', v)]
                    if not ids:
                        continue
                    key = ids[0]
                    if len(ids) != 1 or key in seen or key not in source or key.startswith('CM') != (page_no == 0):
                        return False
                    src = source[key]
                    if key.startswith('LN'):
                        expected = [src[5], src[6], src[7]]
                        rate = src[8]
                    else:
                        expected = [src[5]]
                        rate = src[4]
                    if len(fields) < 3 or str(src[2]) != fields[2]:
                        return False
                    if key.startswith('LN'):
                        if len(fields) != 9 or [number(v) for v in fields[5:8]] != list(expected):
                            return False
                        if fields[1:5] != [re.sub(r'\s+', '', str(x)) for x in src[1:5]]:
                            return False
                    elif len(fields) < 6 or number(fields[5]) != float(src[5]) or fields[1:4] != [re.sub(r'\s+', '', str(x)) for x in src[1:4]]:
                        return False
                    rates = [number(v) for v in fields if '%' in v or '％' in v]
                    if rates != [round(100*float(rate), 4)]:
                        return False
                    seen.add(key)
    return seen == set(source)


def travel_input(path):
    book = openpyxl.load_workbook(path, read_only=True)
    try:
        for sheet in book:
            for row in sheet.values:
                if 6000 not in row:
                    continue
                for cell in row:
                    if isinstance(cell, str) and '差旅' in cell and re.search('原|压降前|调整前|基准|削减前', cell):
                        return cell
    finally:
        book.close()
    return '原人均季度差旅标准'


def budget_pair(book, formulas, tables):
    # Match by business metric in each file; a number elsewhere cannot compensate for a wrong field.
    metrics = [
        ('人[·.]?季|核定编制', 308), ('营收|营业收入', 39200000),
        ('人力', 26836080), ('差旅', 1570800), ('固定.*费|杂费', 1640000),
        ('总成本|成本费用合计', 30046880), ('营业利润(?!率)|净利润(?!率)', 9153120), ('利率|利润率', 23.35)]
    def metric(label):
        if re.search('节费|节省|压降前|未压降|原人均|对比|节约|上限|比例', label):
            return None
        return next((i for i, (pat, _) in enumerate(metrics) if re.search(pat, label)), None)
    def matches(rows):
        found = set()
        for key, value in rows:
            if key is None:
                continue
            if value is None:
                return False
            if key == 7 and 0 < value < 1:
                value *= 100
            if not isclose(value, metrics[key][1], rel_tol=0, abs_tol=0.0051):
                return False
            found.add(key)
        return len(found) == len(metrics)
    excel = []
    for sheet in book:
        for row in sheet:
            cells = [c for c in row if c.value is not None]
            if len(cells) >= 2 and cells[0].data_type == 's' and cells[1].data_type == 'n':
                label = str(cells[0].value)
                if re.search('人均|标准|基数|月薪|每季', label):
                    continue
                if formulas[sheet.title][cells[1].coordinate].data_type == 'f':
                    excel.append((metric(label), number(cells[1].value)))
    word = []
    for table in tables:
        if not table:
            continue
        name = next((i for i,c in enumerate(table[0]) if re.search('科目|项目|指标名称|预算项|^指标$', c)), None)
        val = next((i for i,c in enumerate(table[0]) if i != name and re.search('金额|数值|核定|预算值|结果', c)), None)
        if name is not None and val is not None:
            for row in table[1:]:
                if len(row) > max(name,val):
                    word.append((metric(row[name]), number(row[val])))
    return matches(excel) and matches(word)


def table_pagination(path):
    import docx
    from docx.oxml.ns import qn
    for table in docx.Document(path).tables:
        if len(table.rows) < 2:
            continue
        header = table.rows[0]._tr.find('w:trPr/w:tblHeader', table.rows[0]._tr.nsmap)
        if header is None or header.get(qn('w:val')) in ('0','false','off'):
            return False
        for row in table.rows:
            flag = row._tr.find('w:trPr/w:cantSplit', row._tr.nsmap)
            if flag is None or flag.get(qn('w:val')) in ('0','false','off'):
                return False
    return True


def amounts_intact(info, rendered):
    from collections import Counter
    amounts = Counter()
    for table in info['tables']:
        for row in table:
            for cell in row:
                value = number(cell)
                if value is not None and abs(value) >= 10000:
                    amounts[re.sub(r'[\s,，元￥¥]', '', cell)] += 1
    text = rendered['pdf_text'].replace(',', '').replace('，','')
    return all(text.count(token) >= count for token, count in amounts.items())


def require(rec, essential):
    passed = {item['name'] for item in rec.to_payload()['checks'] if item['passed']}
    for name in essential:
        if name not in passed:
            rec.gate('critical_delivery:' + name)
    rec.emit()
