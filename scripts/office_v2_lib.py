"""Shared deterministic + recalculation + visual layout verification library for ZXBench Office 2.0."""
from __future__ import annotations

import hashlib
import json
import math
import re
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path
from typing import Any, Callable
from uuid import uuid4

from lxml import etree
import openpyxl
from openpyxl.utils import get_column_letter
import docx
from pptx import Presentation
import pypdf
import pdfplumber
from PIL import Image

SUBMITTED_DIR = Path('/submitted')
MATERIALS_DIR = Path('/materials')
CONTRACT_DIR = Path('/contract')

OFFICE_ERR_TOKENS = ('#REF!', '#DIV/0!', '#VALUE!', '#NAME?', '#N/A', '#NUM!', 'Err:')


class CheckRecorder:
    """Collects binary checks, preflight checks, and gate failures in source-evaluation.json schema."""

    def __init__(self) -> None:
        self.checks: list[dict[str, Any]] = []
        self.preflight_checks: list[dict[str, Any]] = []
        self.gate_failures: list[str] = []

    def add(self, name: str, passed: bool, detail: str = '') -> bool:
        ok = bool(passed)
        self.checks.append({'name': name, 'passed': ok, 'detail': detail})
        return ok

    def preflight(self, name: str, passed: bool, detail: str = '') -> bool:
        ok = bool(passed)
        self.preflight_checks.append({'name': name, 'passed': ok, 'detail': detail})
        return ok

    def gate(self, reason: str) -> None:
        if reason and reason not in self.gate_failures:
            self.gate_failures.append(reason)

    def to_payload(self) -> dict[str, Any]:
        return {
            'checks': self.checks,
            'preflight_checks': self.preflight_checks,
            'scoring': {'output_gate_failures': self.gate_failures},
        }

    def emit(self) -> None:
        print(json.dumps(self.to_payload(), ensure_ascii=False))


def file_sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def material_hashes(materials_dir: Path = MATERIALS_DIR) -> set[str]:
    hashes: set[str] = set()
    if materials_dir.is_dir():
        for p in materials_dir.rglob('*'):
            if p.is_file():
                hashes.add(file_sha256(p))
    return hashes


def discover_artifact(
    submitted_dir: Path = SUBMITTED_DIR,
    expected_name: str | None = None,
    suffixes: tuple[str, ...] | None = None,
    materials_dir: Path = MATERIALS_DIR,
) -> Path | None:
    """Locate deliverable inside /submitted while rejecting verbatim copies of /materials inputs."""
    if not submitted_dir.is_dir():
        return None
    if expected_name:
        exact = submitted_dir / expected_name
        if exact.is_file():
            return exact
        # Fall back to case-insensitive basename only if unambiguous
        by_lower = [
            p for p in submitted_dir.rglob('*')
            if p.is_file() and p.name.lower() == expected_name.lower()
        ]
        if len(by_lower) == 1:
            return by_lower[0]
        if not suffixes:
            return None

    orig = material_hashes(materials_dir)
    candidates = []
    allowed = tuple(s.lower() for s in (suffixes or ('.xlsx', '.docx', '.pptx', '.pdf')))
    for p in sorted(submitted_dir.rglob('*')):
        if not p.is_file() or p.suffix.lower() not in allowed:
            continue
        if file_sha256(p) in orig:
            continue
        candidates.append(p)
    if len(candidates) == 1:
        return candidates[0]
    if expected_name:
        return candidates[0] if candidates else None
    return candidates[0] if len(candidates) == 1 else None


# ---------------- Rendering & OCR helpers ----------------

def render_office_document(file_path: Path, max_pages: int = 8) -> dict[str, Any]:
    """Convert .xlsx / .docx / .pptx / .pdf into PDF + PNGs inside /tmp and inspect visual coverage."""
    file_path = Path(file_path)
    out: dict[str, Any] = {
        'ok': False,
        'pdf_exists': False,
        'page_count': 0,
        'pdf_text': '',
        'pages_text': [],
        'ink_ratios': [],
        'formula_error_tokens': [],
        'error': None,
    }
    if not file_path.is_file():
        out['error'] = 'file missing'
        return out

    with tempfile.TemporaryDirectory(dir='/tmp') as td:
        tmp = Path(td)
        if file_path.suffix.lower() == '.pdf':
            pdf_path = file_path
        else:
            lo_dir = tmp / f'lo-{uuid4().hex}'
            r = subprocess.run(
                ['soffice', f'-env:UserInstallation=file://{lo_dir}', '--headless', '--convert-to', 'pdf', '--outdir', str(tmp), str(file_path)],
                capture_output=True, text=True, timeout=90,
            )
            pdf_path = tmp / f'{file_path.stem}.pdf'
            if r.returncode != 0 or not pdf_path.is_file():
                out['error'] = f'soffice pdf conversion failed (rc={r.returncode}): {r.stderr[-300:]}'
                return out

        out['pdf_exists'] = True
        try:
            reader = pypdf.PdfReader(str(pdf_path))
            if reader.is_encrypted:
                out['error'] = 'encrypted pdf'
                return out
            out['page_count'] = len(reader.pages)
            pages_text = [(page.extract_text() or '') for page in reader.pages]
        except Exception as exc:
            out['error'] = f'pdf read error: {exc}'
            return out

        out['pages_text'] = pages_text
        out['pdf_text'] = '\n'.join(pages_text)
        for tok in OFFICE_ERR_TOKENS:
            if tok in out['pdf_text']:
                out['formula_error_tokens'].append(tok)

        prefix = tmp / 'page'
        r_png = subprocess.run(
            ['pdftoppm', '-png', '-r', '110', '-f', '1', '-l', str(min(max_pages, max(1, out['page_count']))), str(pdf_path), str(prefix)],
            capture_output=True, text=True, timeout=90,
        )
        pngs = sorted(tmp.glob('page-*.png'))
        if r_png.returncode != 0 or not pngs:
            out['error'] = f'pdftoppm failed: {r_png.stderr[-200:]}'
            return out

        ratios: list[float] = []
        for png in pngs:
            with Image.open(png) as img:
                gray = img.convert('L')
                hist = gray.histogram()
                total = sum(hist) or 1
                non_white = sum(hist[:245])
                ratios.append(round(non_white / total, 5))
        out['ink_ratios'] = ratios
        out['ok'] = out['page_count'] >= 1 and any(r > 0.001 for r in ratios)
    return out


def ocr_png(png_path: Path, lang: str = 'chi_sim+eng') -> str:
    r = subprocess.run(['tesseract', str(png_path), 'stdout', '-l', lang], capture_output=True, text=True, timeout=60)
    return r.stdout.strip() if r.returncode == 0 else ''


# ---------------- Excel helpers ----------------

def xlsx_recalc(src_path: Path, mutate_fn: Callable[[openpyxl.Workbook], Any] | None = None) -> tuple[openpyxl.Workbook, openpyxl.Workbook]:
    """
    Copy src_path into /tmp, optionally apply mutate_fn(wb_formula), recalculate with LibreOffice soffice,
    and return (wb_values_data_only, wb_formulas). Caller should close both when done.
    """
    td = tempfile.mkdtemp(dir='/tmp', prefix='xlsx-recalc-')
    tmp = Path(td)
    staged = tmp / 'input.xlsx'
    calc_out = tmp / 'out'
    calc_out.mkdir()
    shutil.copyfile(src_path, staged)

    if mutate_fn is not None:
        wb_m = openpyxl.load_workbook(staged, data_only=False)
        mutate_fn(wb_m)
        wb_m.save(staged)
        wb_m.close()

    r = subprocess.run(
        ['soffice', f'-env:UserInstallation=file://{tmp}/lo-{uuid4().hex}', '--headless', '--convert-to', 'xlsx', '--outdir', str(calc_out), str(staged)],
        capture_output=True, text=True, timeout=90,
    )
    recalc_file = calc_out / 'input.xlsx'
    if r.returncode != 0 or not recalc_file.is_file():
        raise RuntimeError(f'LibreOffice recalc failed: {r.stderr[-400:]}')
    wb_v = openpyxl.load_workbook(recalc_file, data_only=True)
    wb_f = openpyxl.load_workbook(recalc_file, data_only=False)
    return wb_v, wb_f


def xlsx_formula_cells(wb_f: openpyxl.Workbook) -> dict[tuple[str, str], str]:
    formulas: dict[tuple[str, str], str] = {}
    for sh in wb_f.sheetnames:
        ws = wb_f[sh]
        for row in ws.iter_rows():
            for cell in row:
                if isinstance(cell.value, str) and cell.value.startswith('='):
                    formulas[(sh, cell.coordinate)] = cell.value
    return formulas


def xlsx_formula_error_cells(wb_v: openpyxl.Workbook) -> list[str]:
    errs: list[str] = []
    for sh in wb_v.sheetnames:
        ws = wb_v[sh]
        for row in ws.iter_rows():
            for cell in row:
                v = cell.value
                if isinstance(v, str) and (v in OFFICE_ERR_TOKENS or v.startswith('Err:')):
                    errs.append(f'{sh}!{cell.coordinate}={v}')
    return errs


def xlsx_numeric_map(wb_v: openpyxl.Workbook) -> list[tuple[str, str, float]]:
    nums: list[tuple[str, str, float]] = []
    for sh in wb_v.sheetnames:
        ws = wb_v[sh]
        for row in ws.iter_rows():
            for cell in row:
                v = cell.value
                if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(float(v)):
                    nums.append((sh, cell.coordinate, float(v)))
    return nums


def xlsx_text_blob(wb_v: openpyxl.Workbook) -> str:
    parts: list[str] = []
    for sh in wb_v.sheetnames:
        parts.append(sh)
        ws = wb_v[sh]
        for row in ws.iter_rows(values_only=True):
            row_vals = [str(c) for c in row if c is not None and str(c).strip()]
            if row_vals:
                parts.append(' '.join(row_vals))
    return '\n'.join(parts)


def xlsx_find_row_dict(wb_v: openpyxl.Workbook, row_keywords: list[str], wb_f: openpyxl.Workbook | None = None) -> list[dict[str, Any]]:
    """Find matching rows containing any key from row_keywords and expose numeric values + formula status."""
    hits: list[dict[str, Any]] = []
    for sh in wb_v.sheetnames:
        ws = wb_v[sh]
        ws_f = wb_f[sh] if wb_f else None
        for r_idx in range(1, ws.max_row + 1):
            row_cells = [ws.cell(r_idx, c_idx) for c_idx in range(1, ws.max_column + 1)]
            row_text = ' | '.join(str(c.value) for c in row_cells if c.value is not None)
            if not any(kw in row_text for kw in row_keywords):
                continue
            nums = []
            formula_nums = []
            for c_idx, cell in enumerate(row_cells, 1):
                if isinstance(cell.value, (int, float)) and not isinstance(cell.value, bool):
                    val = float(cell.value)
                    nums.append(val)
                    if ws_f:
                        fv = ws_f.cell(r_idx, c_idx).value
                        if isinstance(fv, str) and fv.startswith('='):
                            formula_nums.append((cell.coordinate, val, fv))
            hits.append({
                'sheet': sh,
                'row': r_idx,
                'text': row_text,
                'nums': nums,
                'formula_nums': formula_nums,
            })
    return hits


def xlsx_has_real_formulas(wb_f: openpyxl.Workbook, min_count: int = 1) -> tuple[bool, int]:
    """Count real Excel formulas referencing other cells/functions (rejects trivial '=12600' constants)."""
    real = 0
    for _, expr in xlsx_formula_cells(wb_f).items():
        body = expr[1:].strip()
        if re.search(r'[A-Za-z_]+\s*\(|[A-Z]{1,3}\$?\d+', body):
            real += 1
    return real >= min_count, real


def _close_to(a: float, b: float, rel_tol: float = 1e-4, abs_tol: float = 0.05) -> bool:
    return math.isclose(a, b, rel_tol=rel_tol, abs_tol=abs_tol)


def xlsx_has_value_in_row(wb_v: openpyxl.Workbook, row_keywords: list[str], target: float, abs_tol: float = 0.05, require_formula_wb: openpyxl.Workbook | None = None) -> bool:
    for hit in xlsx_find_row_dict(wb_v, row_keywords, require_formula_wb):
        pool = [x[1] for x in hit['formula_nums']] if require_formula_wb is not None else hit['nums']
        if any(_close_to(v, target, abs_tol=abs_tol) for v in pool):
            return True
    return False


def xlsx_probe_counterfactual_recalc(
    src_path: Path,
    seed_inputs: list[tuple[str, float | int, float | int]],
    expected_new_targets: list[tuple[list[str], float]],
    abs_tol: float = 0.5,
) -> tuple[bool, str]:
    """
    Locate static input cells copied from the source record by exact (row_keyword, old_val),
    mutate them to new_val, recalculate with soffice, and verify dependent output cells update to expected_new_targets.
    """
    def _mutate(wb: openpyxl.Workbook) -> None:
        for row_kw, old_val, new_val in seed_inputs:
            replaced = False
            for sh in wb.sheetnames:
                ws = wb[sh]
                for r in range(1, ws.max_row + 1):
                    vals = [ws.cell(r, c).value for c in range(1, ws.max_column + 1)]
                    row_str = ' '.join(str(x) for x in vals if x is not None)
                    if row_kw not in row_str:
                        continue
                    for c in range(1, ws.max_column + 1):
                        v = ws.cell(r, c).value
                        if isinstance(v, (int, float)) and not isinstance(v, bool) and _close_to(float(v), float(old_val), rel_tol=1e-6, abs_tol=1e-6):
                            ws.cell(r, c).value = new_val
                            replaced = True
                            break
                    if replaced:
                        break
                if replaced:
                    break
            if not replaced:
                raise ValueError(f'Input cell ({row_kw}, {old_val}) not preserved as editable static cell')

    try:
        wb_v2, wb_f2 = xlsx_recalc(src_path, _mutate)
    except Exception as exc:
        return False, str(exc)
    try:
        missing = []
        for kws, expected_val in expected_new_targets:
            if not xlsx_has_value_in_row(wb_v2, kws, expected_val, abs_tol=abs_tol, require_formula_wb=wb_f2):
                missing.append(f'{kws}->{expected_val}')
        if missing:
            return False, 'counterfactual targets did not recompute cleanly: ' + ', '.join(missing)
        return True, f'verified {len(expected_new_targets)} dynamically recomputed outputs'
    finally:
        wb_v2.close()
        wb_f2.close()


# ---------------- Word helpers ----------------

def docx_inspect(doc_path: Path) -> dict[str, Any]:
    doc = docx.Document(str(doc_path))
    paras = []
    heading_levels: set[int] = set()
    explicit_page_breaks = 0
    for p in doc.paragraphs:
        txt = p.text.strip()
        style = p.style.name if p.style else ''
        m = re.match(r'^Heading\s*(\d+)', style, re.IGNORECASE)
        lvl = int(m.group(1)) if m else None
        if not lvl and style in ('Title', '标题', '标题 1', 'Heading1'):
            lvl = 1
        elif not lvl and re.search(r'标题\s*(\d+)', style):
            lvl = int(re.search(r'标题\s*(\d+)', style).group(1))
        if lvl:
            heading_levels.add(lvl)
        xml = p._p.xml
        has_br = ('type="page"' in xml) or bool(p.paragraph_format.page_break_before)
        if has_br:
            explicit_page_breaks += 1
        if txt or has_br:
            paras.append({'text': txt, 'style': style, 'heading_level': lvl, 'page_break': has_br})

    tables: list[list[list[str]]] = []
    for tbl in doc.tables:
        mat = []
        for row in tbl.rows:
            mat.append([cell.text.strip().replace('\n', ' ') for cell in row.cells])
        tables.append(mat)

    headers_footers: list[str] = []
    for sec in doc.sections:
        for hf in (sec.header, sec.footer):
            t = ' '.join(p.text.strip() for p in hf.paragraphs if p.text.strip())
            if t:
                headers_footers.append(t)

    full_text = '\n'.join(
        [p['text'] for p in paras if p['text']]
        + [' | '.join(row) for tbl in tables for row in tbl]
        + headers_footers
    )
    return {
        'section_count': len(doc.sections),
        'page_breaks': explicit_page_breaks,
        'heading_levels': sorted(heading_levels),
        'heading_count': sum(1 for p in paras if p['heading_level']),
        'paragraphs': paras,
        'tables': tables,
        'headers_footers': headers_footers,
        'full_text': full_text,
    }


def docx_audience_separated(doc_path: Path, submitted_dir: Path, doc_info: dict[str, Any], external_kw: list[str], internal_kw: list[str]) -> bool:
    """True when external deliverable and internal table/notes are in separate files, sections, or page-broken parts."""
    docx_files = [p for p in submitted_dir.rglob('*.docx') if p.is_file()]
    if len(docx_files) >= 2:
        return True
    if doc_info['section_count'] >= 2 or doc_info['page_breaks'] >= 1:
        return True
    has_ext = any(k in doc_info['full_text'] for k in external_kw)
    has_int = any(k in doc_info['full_text'] for k in internal_kw)
    return has_ext and has_int and (doc_info['heading_count'] >= 2 or len(doc_info['tables']) >= 1)


def find_matching_table(tables: list[list[list[str]]], col_keyword_groups: list[list[str]]) -> tuple[list[list[str]] | None, dict[int, int]]:
    for tbl in tables:
        if not tbl:
            continue
        header = tbl[0]
        mapping: dict[int, int] = {}
        for idx, group in enumerate(col_keyword_groups):
            for c_i, cell_txt in enumerate(header):
                if any(kw.lower() in cell_txt.lower() for kw in group):
                    mapping[idx] = c_i
                    break
        if len(mapping) == len(col_keyword_groups):
            return tbl, mapping
    return None, {}


# ---------------- PowerPoint helpers ----------------

def pptx_inspect(pptx_path: Path) -> dict[str, Any]:
    prs = Presentation(str(pptx_path))
    sw = int(prs.slide_width or 1)
    sh = int(prs.slide_height or 1)
    aspect = sw / sh
    slides_info: list[dict[str, Any]] = []
    all_tables: list[list[list[str]]] = []
    all_charts: list[dict[str, Any]] = []
    overlap_violations: list[str] = []
    oob_violations: list[str] = []
    notes_all: list[str] = []

    for s_idx, slide in enumerate(prs.slides, 1):
        texts: list[str] = []
        boxes: list[tuple[str, int, int, int, int]] = []
        for shape in slide.shapes:
            if shape.has_text_frame:
                t = ' '.join(p.text.strip() for p in shape.text_frame.paragraphs if p.text.strip())
                if t:
                    texts.append(t)
                    boxes.append((shape.name or 'text', int(shape.left), int(shape.top), int(shape.left + shape.width), int(shape.top + shape.height)))
            elif shape.has_table or getattr(shape, 'has_chart', False):
                boxes.append((shape.name or 'visual', int(shape.left), int(shape.top), int(shape.left + shape.width), int(shape.top + shape.height)))

            if shape.has_table:
                tbl = [[cell.text.strip().replace('\n', ' ') for cell in row.cells] for row in shape.table.rows]
                all_tables.append(tbl)
                texts.extend(' | '.join(r) for r in tbl)

            if getattr(shape, 'has_chart', False):
                ch = shape.chart
                series_info = []
                for ser in ch.series:
                    series_info.append({
                        'name': str(ser.name or ''),
                        'values': [float(v) if isinstance(v, (int, float)) else v for v in ser.values],
                    })
                cats = []
                try:
                    for p in ch.plots:
                        cats = [str(c) for c in p.categories]
                        break
                except Exception:
                    cats = []
                all_charts.append({
                    'slide': s_idx,
                    'chart_type': str(ch.chart_type),
                    'categories': cats,
                    'series': series_info,
                })

            # Out-of-bounds check (tolerance: 2% slide dimension for decorative borders)
            if shape.left < -0.02 * sw or shape.top < -0.02 * sh or (shape.left + shape.width) > 1.02 * sw or (shape.top + shape.height) > 1.02 * sh:
                if shape.width < 0.98 * sw or shape.height < 0.98 * sh:
                    oob_violations.append(f'slide{s_idx}:{shape.name}')

        # Pairwise overlap check on content shapes (skip background-sized boxes covering >75% slide)
        fg = [b for b in boxes if (b[3] - b[1]) * (b[4] - b[2]) < 0.75 * sw * sh]
        for i in range(len(fg)):
            n1, l1, t1, r1, b1 = fg[i]
            a1 = max(1, (r1 - l1) * (b1 - t1))
            for j in range(i + 1, len(fg)):
                n2, l2, t2, r2, b2 = fg[j]
                a2 = max(1, (r2 - l2) * (b2 - t2))
                ix = max(0, min(r1, r2) - max(l1, l2))
                iy = max(0, min(b1, b2) - max(t1, t2))
                inter = ix * iy
                if inter / min(a1, a2) > 0.18:
                    overlap_violations.append(f'slide{s_idx}:{n1}<->{n2}')

        notes = ''
        if slide.has_notes_slide and slide.notes_slide.notes_text_frame:
            notes = slide.notes_slide.notes_text_frame.text.strip()
            if notes:
                notes_all.append(notes)

        slide_txt = '\n'.join(texts)
        slides_info.append({
            'slide': s_idx,
            'text': slide_txt,
            'char_count': len(slide_txt),
            'notes': notes,
        })

    return {
        'slide_count': len(slides_info),
        'aspect_ratio': round(aspect, 3),
        'is_widescreen_16_9': abs(aspect - (16 / 9)) < 0.08,
        'slides': slides_info,
        'full_text': '\n'.join(s['text'] for s in slides_info),
        'notes_text': '\n'.join(notes_all),
        'tables': all_tables,
        'charts': all_charts,
        'overlap_violations': overlap_violations,
        'oob_violations': oob_violations,
        'max_slide_chars': max((s['char_count'] for s in slides_info), default=0),
    }


# ---------------- PDF helpers ----------------

def pdf_inspect(pdf_path: Path) -> dict[str, Any]:
    reader = pypdf.PdfReader(str(pdf_path))
    pages_text = [(p.extract_text() or '') for p in reader.pages]
    form_fields = reader.get_form_text_fields() or {}
    tables: list[list[list[str]]] = []
    with pdfplumber.open(str(pdf_path)) as pb:
        for page in pb.pages:
            for tbl in page.extract_tables() or []:
                tables.append([[str(c or '').strip().replace('\n', ' ') for c in row] for row in tbl])
    render = render_office_document(pdf_path)
    return {
        'page_count': len(reader.pages),
        'is_encrypted': reader.is_encrypted,
        'pages_text': pages_text,
        'full_text': '\n'.join(pages_text),
        'form_fields': form_fields,
        'tables': tables,
        'render': render,
    }


def contains_all_numbers(text: str, numbers: list[float | int], tol: float = 0.05) -> tuple[bool, list[float | int]]:
    """Verify every expected numeric value appears cleanly formatted (handles commas) in document text."""
    cleaned = text.replace(',', '').replace('，', '')
    extracted = []
    for m in re.finditer(r'[-−]?\d+(?:\.\d+)?', cleaned):
        s = m.group(0).replace('−', '-')
        try:
            extracted.append(float(s))
        except ValueError:
            pass
    missing = []
    for target in numbers:
        t = float(target)
        if not any(_close_to(val, t, rel_tol=1e-4, abs_tol=tol) for val in extracted):
            missing.append(target)
    return not missing, missing
