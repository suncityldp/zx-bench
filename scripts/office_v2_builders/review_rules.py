"""Corrections for the independent receipt review. Never loaded by the frozen 2.1 scorer."""
import re
from math import isclose

from relations import number


def approved_refunds(pdf):
    import pdfplumber
    expected = (28400, 11520, 18720, 28600, 16000, 23520, 25380, 15500, 16920, 0, 0, 0, 0, 0)
    seen = set()
    with pdfplumber.open(pdf) as doc:
        for page in doc.pages:
            for table in page.extract_tables():
                cols = [i for i, cell in enumerate(table[0]) if re.search(
                    '核准退税|核定退税|申请退税额|^退税额', re.sub(r'\s+', '', cell or ''))]
                if len(cols) != 1:
                    continue
                for row in table[1:]:
                    ids = [int(m[1]) for cell in row if (m := re.fullmatch(
                        r'DEC-(\d{2})', re.sub(r'\s+', '', cell or '')))]
                    if len(ids) != 1:
                        continue
                    key = ids[0]
                    if not 1 <= key <= len(expected) or number(row[cols[0]]) != expected[key - 1]:
                        return False
                    seen.add(key)
    return len(seen) == len(expected)


def budget_pair(book, formulas, tables):
    metrics = [
        ('人[·.]?季|核定编制', 308), ('营收|营业收入', 39200000),
        ('人力', 26836080), ('差旅', 1570800), ('固定.*费|杂费', 1640000),
        ('总成本|成本费用合计', 30046880), ('营业利润(?!率)|净利润(?!率)', 9153120), ('利率|利润率', 23.35)]

    def summary(rows):
        found = {}
        for label, value in rows:
            label = re.sub(r'\s+', '', label)
            if re.search('节费|节省|压降前|未压降|原口径|原人均|冻结减少|对比|节约|上限|比例|勾稽|人均|标准|基数|月薪|每季', label):
                continue
            key = next((i for i, (pat, _) in enumerate(metrics) if re.search(pat, label)), None)
            if key is None:
                continue
            if key == 7 and value is not None and 0 < value < 1:
                value *= 100
            found.setdefault(key, set()).add(value)
        if len(found) != len(metrics):
            return None
        return all(len(values) == 1 and None not in values and
                   isclose(next(iter(values)), metrics[key][1], rel_tol=0, abs_tol=0.0051)
                   for key, values in found.items())

    excel, word = [], []
    for sheet in book:
        rows = []
        for row in sheet:
            cells = [c for c in row if c.value is not None]
            if len(cells) < 2:
                # A blank line or a merged section title ends the current summary.
                excel.append(summary(rows))
                rows = []
            elif cells[0].data_type == 's' and cells[1].data_type == 'n':
                cell = cells[1]
                rows.append((str(cells[0].value), number(cell.value)
                             if formulas[sheet.title][cell.coordinate].data_type == 'f' else None))
        excel.append(summary(rows))
    for table in tables:
        if not table:
            continue
        name = next((i for i,c in enumerate(table[0]) if re.search('科目|项目|指标名称|预算项|^指标$', c)), None)
        val = next((i for i,c in enumerate(table[0]) if i != name and re.search('金额|数值|核定|预算值|结果', c)), None)
        if name is not None and val is not None:
            word.append(summary((row[name], number(row[val])) for row in table[1:] if len(row) > max(name, val)))
    return all(True in summaries and False not in summaries for summaries in (excel, word))
