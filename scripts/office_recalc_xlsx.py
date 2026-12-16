"""Recalculate candidate XLSX formula values in an isolated LibreOffice container without altering styles or formula text."""
import argparse
import hashlib
import os
import posixpath
import shutil
import subprocess
import tempfile
import zipfile
from datetime import date, datetime
from pathlib import Path
from uuid import uuid4

EXCEL_ERRORS = {'#DIV/0!', '#N/A', '#NAME?', '#NULL!', '#NUM!', '#REF!', '#VALUE!', '#GETTING_DATA'}


def _workbook_sheet_xml_map(zf: zipfile.ZipFile) -> dict[str, str]:
    from lxml import etree

    wb_root = etree.fromstring(zf.read('xl/workbook.xml'))
    rels_root = etree.fromstring(zf.read('xl/_rels/workbook.xml.rels'))
    rel_map = {}
    for rel in rels_root:
        rid = rel.get('Id')
        target = rel.get('Target', '')
        if rid and target:
            resolved = target.lstrip('/') if target.startswith('/') else posixpath.normpath(posixpath.join('xl', target))
            rel_map[rid] = resolved

    mapping: dict[str, str] = {}
    for sheet in wb_root.xpath('.//*[local-name()="sheet"]'):
        name = sheet.get('name')
        rid = None
        for k, v in sheet.attrib.items():
            if k.endswith('}id') or k == 'r:id':
                rid = v
                break
        if name and rid and rid in rel_map:
            mapping[name] = rel_map[rid]
    return mapping


def _format_value_for_cell(val):
    if val is None:
        return None, None
    if isinstance(val, bool):
        return 'b', '1' if val else '0'
    if isinstance(val, (int, float)):
        return None, repr(val)
    if isinstance(val, (datetime, date)):
        from openpyxl.utils.datetime import to_excel
        return None, repr(to_excel(val))
    text = str(val)
    if text in EXCEL_ERRORS or text.startswith('Err:'):
        return 'e', text
    return 'str', text


def recalculate_xlsx_local(src_path: Path, dst_path: Path) -> bool:
    """
    Run soffice --headless --convert-to xlsx on a copy of src_path and patch <v> cache tags
    into formula cells of dst_path. Returns True if formulas were present and recalculated.
    """
    import openpyxl
    from lxml import etree

    src_path = Path(src_path)
    dst_path = Path(dst_path)
    dst_path.parent.mkdir(parents=True, exist_ok=True)

    wb_f = openpyxl.load_workbook(src_path, data_only=False, read_only=True)
    has_formula = False
    for name in wb_f.sheetnames:
        for row in wb_f[name].iter_rows(values_only=True):
            if any(isinstance(v, str) and v.startswith('=') for v in row):
                has_formula = True
                break
        if has_formula:
            break
    wb_f.close()

    if not has_formula:
        if src_path.resolve() != dst_path.resolve():
            shutil.copyfile(src_path, dst_path)
        return False

    with tempfile.TemporaryDirectory(dir='/tmp' if Path('/tmp').is_dir() else None) as td:
        tmp = Path(td)
        staged = tmp / 'source.xlsx'
        calc_dir = tmp / 'calc'
        lo_profile = tmp / f'lo-{uuid4().hex}'
        calc_dir.mkdir()
        shutil.copyfile(src_path, staged)
        run = subprocess.run(
            ['soffice', f'-env:UserInstallation=file://{lo_profile}', '--headless', '--convert-to', 'xlsx', '--outdir', str(calc_dir), str(staged)],
            capture_output=True, text=True, timeout=120,
        )
        converted = calc_dir / 'source.xlsx'
        if run.returncode != 0 or not converted.is_file():
            raise RuntimeError(f'soffice xlsx recalculation failed: {run.stderr[-1000:]}')

        wb_val = openpyxl.load_workbook(converted, data_only=True, read_only=False)
        calc_values: dict[str, dict[str, tuple[str | None, str | None]]] = {}
        for sh_name in wb_val.sheetnames:
            ws = wb_val[sh_name]
            sh_map: dict[str, tuple[str | None, str | None]] = {}
            for row in ws.iter_rows():
                for cell in row:
                    sh_map[cell.coordinate] = _format_value_for_cell(cell.value)
            calc_values[sh_name] = sh_map
        wb_val.close()

        patched = tmp / 'patched.xlsx'
        with zipfile.ZipFile(staged, 'r') as zin:
            sheet_to_xml = _workbook_sheet_xml_map(zin)
            xml_to_sheet = {v: k for k, v in sheet_to_xml.items()}
            with zipfile.ZipFile(patched, 'w', compression=zipfile.ZIP_DEFLATED) as zout:
                for info in zin.infolist():
                    data = zin.read(info.filename)
                    sh_name = xml_to_sheet.get(info.filename)
                    if sh_name and sh_name in calc_values:
                        sh_vals = calc_values[sh_name]
                        root = etree.fromstring(data)
                        ns = root.nsmap.get(None) or 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
                        changed = False
                        for c_el in root.xpath('.//*[local-name()="c"][*[local-name()="f"]]'):
                            coord = c_el.get('r')
                            if not coord or coord not in sh_vals:
                                continue
                            new_t, new_v = sh_vals[coord]
                            if new_v is None:
                                continue
                            if new_t is None:
                                if c_el.get('t') in ('str', 's', 'b', 'inlineStr', 'e', 'd'):
                                    del c_el.attrib['t']
                            else:
                                c_el.set('t', new_t)
                            v_els = c_el.xpath('./*[local-name()="v"]')
                            if v_els:
                                v_el = v_els[0]
                            else:
                                v_el = etree.SubElement(c_el, f'{{{ns}}}v')
                            v_el.text = new_v
                            changed = True
                        if changed:
                            data = etree.tostring(root, xml_declaration=True, encoding='UTF-8')
                    zout.writestr(info, data)
        shutil.copyfile(patched, dst_path)
    return True


def recalculate_directory_in_container(source_dir: Path, target_dir: Path, image: str) -> None:
    """Copy source_dir to target_dir and run LibreOffice recalculation on all .xlsx files inside an offline container."""
    source_dir = Path(source_dir)
    target_dir = Path(target_dir)
    if target_dir.exists():
        shutil.rmtree(target_dir)
    shutil.copytree(source_dir, target_dir)
    xlsx_files = sorted(p.relative_to(target_dir).as_posix() for p in target_dir.rglob('*.xlsx') if p.is_file())
    if not xlsx_files:
        return

    this_file = Path(__file__).resolve()
    cmd = [
        'docker', 'run', '--rm', '--pull', 'never', '--network', 'none', '--read-only',
        '--user', '65534:65534', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
        '--memory', '1500m', '--pids-limit', '128', '--cpus', '2',
        '--tmpfs', '/tmp:rw,nosuid,size=512m', '--env', 'HOME=/tmp',
        '--mount', f'type=bind,src={this_file},dst=/recalc_helper.py,readonly',
        '--mount', f'type=bind,src={target_dir.resolve()},dst=/artifacts',
        image, 'python3', '-B', '/recalc_helper.py', '--dir', '/artifacts',
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
    if res.returncode != 0:
        raise RuntimeError('Container XLSX recalculation failed: ' + (res.stderr or res.stdout)[-1000:])


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--src', type=Path)
    parser.add_argument('--dst', type=Path)
    parser.add_argument('--dir', type=Path)
    args = parser.parse_args()
    if args.dir:
        for p in sorted(args.dir.rglob('*.xlsx')):
            if p.is_file():
                recalculate_xlsx_local(p, p)
    elif args.src and args.dst:
        recalculate_xlsx_local(args.src, args.dst)
    else:
        parser.error('Provide --dir or --src/--dst')
