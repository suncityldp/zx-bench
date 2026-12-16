import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const dockerfileDir = path.join(root, 'docker', 'office-files-v2');
const tag = 'zxbench/office-files:2';

const inspect = () => spawnSync('docker', ['image', 'inspect', tag, '--format', '{{.Id}}'], {
  encoding: 'utf8',
  windowsHide: true,
});

if (process.argv.includes('--build') || inspect().status !== 0) {
  execFileSync('docker', ['build', '-t', tag, dockerfileDir], {
    stdio: 'inherit',
    windowsHide: true,
  });
}

const inspected = inspect();
if (inspected.status !== 0) throw new Error('Failed to inspect built image ' + tag);
const imageId = inspected.stdout.trim();

const probe = `
import glob, io, json, shutil, subprocess, tempfile, pathlib
import openpyxl, docx, pptx, pypdf, pdfplumber, yaml, lxml
from PIL import Image, ImageDraw
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfbase.cidfonts import UnicodeCIDFont

wqy = glob.glob('/usr/share/fonts/**/wqy-zenhei.ttc', recursive=True)
assert wqy, 'wqy-zenhei font not found'

with tempfile.TemporaryDirectory(dir='/tmp') as td:
    p = pathlib.Path(td)

    # 1. XLSX dynamic recalculation
    wb = openpyxl.Workbook()
    ws = wb.active
    ws['A1'] = 15
    ws['A2'] = 27
    ws['A3'] = '=SUM(A1:A2)'
    wb.save(p / 'calc.xlsx')
    r = subprocess.run(['soffice', f'-env:UserInstallation=file://{p}/lo1', '--headless', '--convert-to', 'xlsx', '--outdir', str(p / 'out1'), str(p / 'calc.xlsx')], capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stderr
    assert openpyxl.load_workbook(p / 'out1' / 'calc.xlsx', data_only=True).active['A3'].value == 42

    # 2. Chinese DOCX -> PDF -> PNG
    d = docx.Document()
    d.add_heading('办公维度渲染校验', level=1)
    d.add_paragraph('中文测试段落：合计 12,345.67 元')
    d.save(p / 'doc.docx')
    r = subprocess.run(['soffice', f'-env:UserInstallation=file://{p}/lo2', '--headless', '--convert-to', 'pdf', '--outdir', str(p), str(p / 'doc.docx')], capture_output=True, text=True, timeout=60)
    assert r.returncode == 0 and (p / 'doc.pdf').is_file(), r.stderr
    assert '办公维度' in pypdf.PdfReader(str(p / 'doc.pdf')).pages[0].extract_text()
    r = subprocess.run(['pdftoppm', '-png', '-r', '150', str(p / 'doc.pdf'), str(p / 'doc_page')], capture_output=True, text=True, timeout=60)
    assert r.returncode == 0 and (p / 'doc_page-1.png').is_file(), r.stderr

    # 3. Chinese PPTX -> PDF -> PNG
    prs = pptx.Presentation()
    slide = prs.slides.add_slide(prs.slide_layouts[1])
    slide.shapes.title.text = '季度汇报总览'
    slide.placeholders[1].text = '重点指标已通过复核'
    prs.save(p / 'deck.pptx')
    r = subprocess.run(['soffice', f'-env:UserInstallation=file://{p}/lo3', '--headless', '--convert-to', 'pdf', '--outdir', str(p), str(p / 'deck.pptx')], capture_output=True, text=True, timeout=60)
    assert r.returncode == 0 and (p / 'deck.pdf').is_file(), r.stderr
    r = subprocess.run(['pdftoppm', '-png', '-r', '150', str(p / 'deck.pdf'), str(p / 'deck_page')], capture_output=True, text=True, timeout=60)
    assert r.returncode == 0 and (p / 'deck_page-1.png').is_file(), r.stderr

    # 4. Tesseract chi_sim+eng OCR on rendered Chinese image
    ocr = subprocess.run(['tesseract', str(p / 'doc_page-1.png'), 'stdout', '-l', 'chi_sim+eng'], capture_output=True, text=True, timeout=60)
    assert ocr.returncode == 0 and ('办' in ocr.stdout or '公' in ocr.stdout or '12,345' in ocr.stdout), ocr.stdout + ocr.stderr

    # 5. ReportLab Chinese PDF + AcroForm generation and pdfplumber/pypdf verification
    pdfmetrics.registerFont(TTFont('WQY', wqy[0], subfontIndex=0))
    c = canvas.Canvas(str(p / 'form.pdf'))
    c.setFont('WQY', 12)
    c.drawString(50, 760, '监管上报回执单 Form Check')
    c.acroForm.textfield(name='case_id', tooltip='Case ID', x=50, y=710, width=180, height=20, value='OFF-E-008')
    c.save()
    reader = pypdf.PdfReader(str(p / 'form.pdf'))
    fields = reader.get_form_text_fields()
    assert fields.get('case_id') == 'OFF-E-008', fields
    with pdfplumber.open(str(p / 'form.pdf')) as pb:
        txt = pb.pages[0].extract_text() or ''
        assert '监管上报回执单' in txt, txt

print(json.dumps({'ok': True, 'wqy': wqy[0], 'ocrSample': ocr.stdout.strip()[:80]}, ensure_ascii=False))
`;

const verify = spawnSync('docker', [
  'run', '--rm', '--pull', 'never', '--network', 'none', '--read-only',
  '--user', '65534:65534', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
  '--memory', '1500m', '--pids-limit', '128', '--tmpfs', '/tmp:rw,nosuid,nodev,size=512m',
  '-i', '--entrypoint', 'python', imageId, '-',
], { input: probe, encoding: 'utf8', windowsHide: true });

if (verify.status !== 0) {
  throw new Error('Image verification failed:\n' + verify.stdout + '\n' + verify.stderr);
}
console.log(JSON.stringify({ image: tag, imageId, verified: JSON.parse(verify.stdout) }));
