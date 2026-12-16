"""Derive the public 2.1 suite from the frozen 2.0 materials, without private holdout access."""
import csv
import hashlib
import json
import random
import re
import shutil
import tempfile
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

from office_storage import ROOT, STORAGE

PARENT = '5cec7426093a83620359e36a2b4425fa549d200af047b9ff3cebcb0a23ae9d51'
CATALOG = ROOT/'data/office'
TARGET = STORAGE/'releases/office-files-2.1'
RULES = ROOT/'scripts/office_v2_builders/relations.py'


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def save(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2)+'\n', encoding='utf8', newline='\n')
    return sha(path)


def read(path):
    return json.loads(path.read_bytes())


def revise_register(public, cid):
    # Preserve the original worksheet geometry, styles and field types for downstream formulas.
    original = public/'现场记录.xlsx'
    ns = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
    rng = random.Random(cid)
    changes = []
    with zipfile.ZipFile(original) as archive:
        parts = {name: archive.read(name) for name in archive.namelist()}
    sheet = ET.fromstring(parts['xl/worksheets/sheet1.xml'])
    rows = sheet.findall('.//'+ns+'row')
    columns = {c.get('r')[:-1]: ''.join(c.itertext()) for c in rows[0].findall(ns+'c')}
    previous = {c.get('r').rstrip('0123456789'):[] for c in rows[0].findall(ns+'c')}
    for row in rows[1:]:
        for cell in row.findall(ns+'c'):
            ref = cell.get('r')
            col = ref.rstrip('0123456789')
            value = ''.join(cell.itertext())
            if col == 'A' or not value:
                continue
            numeric = cell.get('t') == 'n'
            if numeric:
                alternative = str(round(float(value)*1.1 + rng.randrange(1, 5), 3))
            else:
                alternative = '待确认'
            past = [v for v, kind in previous[col] if kind == numeric and v != value]
            previous[col].append((value, numeric))
            older = rng.choice(past) if past else alternative
            version = rng.randrange(2, 6)
            history = [(version-1, '已核准', older), (version, '已核准', value)]
            if rng.random() < 0.7:
                history.append((version+1, rng.choice(['待复核','已撤回']), alternative))
            for rev, state, val in history:
                changes.append([ref, columns[col], rev, state, '数值' if numeric else '文本', val])
            cell.clear()
            cell.set('r', ref)
            cell.set('t','inlineStr')
            ET.SubElement(ET.SubElement(cell,ns+'is'),ns+'t').text = '待核'
    rng.shuffle(changes)
    with (public/'更正流水.csv').open('w', newline='', encoding='utf-8-sig') as f:
        writer = csv.writer(f)
        writer.writerow(['单元格','字段','版本','审批状态','类型','登记值'])
        writer.writerows(changes)
    ET.register_namespace('', ns[1:-1])
    parts['xl/worksheets/sheet1.xml'] = ET.tostring(sheet, encoding='utf-8')
    with zipfile.ZipFile(original, 'w') as out:
        for name, content in parts.items():
            out.writestr(zipfile.ZipInfo(name), content, compress_type=zipfile.ZIP_DEFLATED)


def instructions(public, cid):
    p = public/'任务说明.md'
    text = p.read_text('utf8').rstrip()
    if cid.startswith('OFF-R'):
        revise_register(public,cid)
        text += '\n\n先核对《更正流水.csv》。按单元格筛选“已核准”记录，在其中取版本号最大的一条，按类型还原《现场记录》中的待核值。流水顺序不代表生效顺序。以下所称原始记录均指核准后的内容，数值须保留为数值。'
    edits = {
        'OFF-R-023': ('漏刷数(70/32/72)、每离线车次平均漏刷(35/10.67/72)、优先维修云亭','各站漏刷数、每离线车次平均漏刷、优先维修站及理由'),
        'OFF-R-026': ('合格交付量(雁636/鹭648/鸥630，鹭最高)、有效每小时合格件(106/108/90)及选鸥组试点','合格交付量、有效每小时合格件，给出效率排名、选择试点班组的依据及试点'),
        'OFF-R-028': ('（开机30/印费84/改投9/总计123）','（列明开机、印费、改投及总计）'),
        'OFF-R-030': ('镜面+布卷(220)与框架+音箱(335)组合重量、原限重不可行判定、最小单车扩容量(35)及扩甲(890)vs扩乙(980)方案对比','可行配载组合的重量、原限重下的可行性、最小单车扩容量及分别扩甲和扩乙的成本对比'),
    }
    if cid in edits:
        before, after = edits[cid]
        if before not in text:
            raise ValueError(cid)
        text = text.replace(before, after)
    if cid == 'OFF-E-005':
        text += '\n第 4 页桥接图按给定顺序在同一系列中使用带符号的金额，扣减项为负。'
        text = re.sub('   - 从FY2026E.*', '   - 从账面 EBITDA 剔除一次性补贴，并计入访谈披露的社保补提。', text)
        text = re.sub('   - 据此计算.*', '   - 计算基准 EV 和 EV / Normalized EBITDA，保留两位小数。', text)
        text = re.sub('   - 注意.*', '   - 现金扣除受限资金，合并有息债务和各项租赁负债。营运资金调整为实际数减约定目标。', text)
        text = re.sub('（核心KPI：.*', '（给出归一化 EBITDA、EV、股权价值及隐含倍数）。', text)
        text = re.sub('（EBITDA归一化 .*', '（列出各项调整的来源、方向和金额）。', text)
    if cid == 'OFF-E-001':
        text += '\n每张表设置跨页重复标题行，并禁止表格行跨页拆分。'
    if cid == 'OFF-E-007':
        text += '\n逐笔明细按原表列序保留全部九列，贷项单按原表前六列顺序列出编号、日期、原订单号、原因、税率和带符号的冲减金额。税率请用百分数。'
    if cid == 'OFF-E-010':
        text += '\nExcel 另列纵向汇总表，首列为科目、次列为公式核定值。Word 摘要表列出相同八项科目及核定金额或数值，含核定总人季、营收、人力成本、差旅、固定杂费、总成本、营业利润及营业净利率。金额以元列示，百分数保留两位小数，表格中的金额不得断行。'
    p.write_text(text+'\n', encoding='utf8', newline='\n')


def upgrade_verifier(private, cid):
    path = private/'verify.py'
    code = path.read_text('utf8')
    if cid == 'OFF-R-001':
        for var, warehouse, team in [('jia','甲库','发货班'),('yi','乙库','收货班')]:
            code = re.sub(f'        {var}_hits = .*\n        {var}_owner = .*',
                          f'        {var}_owner = relations.owner(wb_v, "{warehouse}", "{team}")',code)
    elif cid == 'OFF-E-005':
        code = code[:code.index('bridge_chart_ok = False')] + "bridge_chart_ok = relations.bridge(info['charts'])\n" + code[code.index('if not bridge_chart_ok:'):]
        code = code[:code.index('sens_targets =')] + 'sens_ok = relations.sensitivity(artifact)\n' + code[code.index("rec.add('wacc_g_3x3"):]
    elif cid == 'OFF-E-007':
        code = re.sub('    items_ok = .*', '    items_ok = relations.invoice_rows(pdf_path, MATERIALS_DIR)', code)
        code = code.replace('spot-check itemized & credit memo IDs','complete itemized lines and credit memos')
    elif cid == 'OFF-E-010':
        code = code.replace("('原人均季度差旅标准', 6000", "(relations.travel_input(xlsx_path), 6000")
        code = code.replace('        base_ok = (', """        doc_info = docx_inspect(docx_path)
        cross_ok = relations.budget_pair(wb_v, wb_f, doc_info['tables'])
        base_ok = (""")
        code = code[:code.index('    cross_ok, cross_miss')] + """    rec.add('cross_format_xlsx_docx_consistent', cross_ok, 'eight paired summary metrics')
""" + code[code.index('else:\n    for ck in'): ]
        code = code.replace("r_d['ok'] and not", "r_d['ok'] and relations.amounts_intact(doc_info, r_d) and not")
    elif cid == 'OFF-E-001':
        code = code.replace("render_ok = render['ok']", "render_ok = relations.table_pagination(artifact) and render['ok']")
    else:
        return
    critical = {
        'OFF-E-005': ('wacc_g_3x3_sensitivity_table',),
        'OFF-E-007': ('line_items_traced',),
        'OFF-E-010': ('cross_format_xlsx_docx_consistent',),
        'OFF-R-001': ('jia_owner_shipping_team', 'yi_owner_receiving_team'),
    }
    if cid in critical:
        # One failed essential business requirement invalidates the delivered decision.
        code = code.replace('rec.emit()', 'relations.require(rec, '+repr(critical[cid])+')')
        msg = {
            'OFF-R-001': '两库追查责任必须分别准确。',
            'OFF-E-005': '第 5 页的敏感性表须逐格对应行列参数。',
            'OFF-E-007': '全部明细与贷项单须逐行对应原表。',
            'OFF-E-010': '两份汇总表须按科目逐项对应且金额正确。',
        }[cid]
        with (private.parent/'public/任务说明.md').open('a',encoding='utf8',newline='\n') as f:
            f.write('关键验收项（不满足则本题零分）：'+msg+'\n')
    code = 'import relations\n' + code
    compile(code, str(path), 'exec')
    path.write_text(code,encoding='utf8',newline='\n')
    shutil.copyfile(RULES, private/'relations.py')


def build():
    parent = CATALOG/'file-release-2.0.json'
    if sha(parent) != PARENT:
        raise ValueError('Unexpected Office 2.0 parent release')
    rel = read(parent)
    old = STORAGE/'releases/office-files-2.0'
    with tempfile.TemporaryDirectory(dir=TARGET.parent) as tmp:
        staged = Path(tmp)/TARGET.name
        shutil.copytree(old, staged)
        for entry in rel['cases']:
            cid = entry['id']
            case = staged/'cases'/cid
            public, private = case/'public', case/'private'
            manifest = case/'manifest.json'
            if sha(manifest) != entry['manifestSha256'] or sha(private/'rubric.json') != entry['rubric']['sha256']:
                raise ValueError(cid)
            m = read(manifest)
            for folder, key in [(public,'files'), (private,'verifierFiles')]:
                for name, digest in m[key].items():
                    if sha(folder/name) != digest:
                        raise ValueError(f'{cid} {name} differs from 2.0')
            if m['verifierArgument'] == 'native-refresh':
                m['calculatorSha256'] = sha(ROOT/'scripts/office_calc_values.py')
            if m['verifierArgument'] == 'deterministic-office-v2':
                instructions(public, cid)
                upgrade_verifier(private, cid)
                m['contract'] = cid+'-office-2.1'
                m['files'] = {p.name:sha(p) for p in sorted(public.iterdir())}
                m['verifierFiles'] = {p.name:sha(p) for p in sorted(private.glob('*.py'))}
            entry['directory'] = 'releases/office-files-2.1/cases/'+cid
            entry['manifestSha256'] = save(manifest,m)
            rub = read(private/'rubric.json')
            rub['manifestSha256'] = entry['manifestSha256']
            entry['rubric']['sha256'] = save(private/'rubric.json', rub)
            entry['rubric']['file'] = entry['directory']+'/private/rubric.json'
        rel.update(version='ZXBench Office Files 2.1', parentReleaseSha256=PARENT,
                   selection='60 cases. Difficulty strata are provisional until paired calibration.')
        for key in ['frequencyFile','sourcesFile']:
            rel[key] = rel[key].replace('office-files-2.0','office-files-2.1')
        (staged/'NOTICE.md').write_text('# 办公文件专项 2.1\n\n本版沿用 2.0 来源，增加核准流水、业务关联核验及排版要求。难度为预设分层。\n\n'+(old/'NOTICE.md').read_text('utf8'), encoding='utf8')
        digest = save(staged/'release.json',rel)
        if TARGET.exists():
            if sha(TARGET/'release.json') != digest:
                raise FileExistsError('Refusing to overwrite a different frozen release')
        else:
            shutil.copytree(staged, TARGET)
        shutil.copyfile(TARGET/'release.json', CATALOG/'file-release-2.1.json')
        pack_path = ROOT/'data/scenarios/anchor-pack-66-office.json'
        pack = read(pack_path)
        pack.update(officeSuite='formal-2.1',officeReleaseSha256=digest)
        entries = {e['id']: e for e in rel['cases']}
        for anchor in pack['entries']:
            if anchor['dimension'] == 'office':
                entry = entries[anchor['id']]
                anchor.update(packetSha256=entry['manifestSha256'],rubricSha256=entry['rubric']['sha256'])
        save(pack_path,pack)
        print(digest)


if __name__ == '__main__':
    build()
