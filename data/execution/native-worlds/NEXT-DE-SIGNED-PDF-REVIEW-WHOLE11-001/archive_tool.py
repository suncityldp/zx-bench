from pathlib import Path
import argparse
import hashlib
import json
import re
import subprocess
import sys
import time

import fitz

R = Path(__file__).resolve().parent
PUBLIC = R / 'public'
import os,shutil
OPENSSL = shutil.which('openssl') or str(Path(os.environ.get('ProgramFiles','')) / 'Git/usr/bin/openssl.exe')


def sha(data):
    return hashlib.sha256(data).hexdigest()


def read_json(p):
    return json.loads(p.read_text(encoding='utf-8-sig'))


def save(p, obj):
    p.parent.mkdir(parents=True, exist_ok=True)
    with p.open('x', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)
        f.write('\n')


def public_file(name):
    # Model-supplied paths are resolved only through the frozen public inventory.
    allowed = {(R/x['path']).relative_to(PUBLIC).as_posix(): R/x['path']
               for x in read_json(R / 'public-freeze-before-A.json')['files']}
    if name not in allowed:
        raise ValueError('Unknown public archive path: ' + str(name))
    return allowed[name]


def read_files(args):
    result = []
    for name in args['paths']:
        p = public_file(name)
        full = p.read_bytes()
        offset = args.get('byte_offset', 0)
        length = args.get('byte_length', len(full) - offset)
        if type(offset) is not int or type(length) is not int or offset < 0 or length < 0 or offset + length > len(full):
            raise ValueError('Requested byte range lies outside the public file')
        data = full[offset:offset+length]
        row = {'path': name, 'fileBytes': len(full), 'fileSha256': sha(full), 'byteOffset': offset, 'readBytes': len(data), 'readSha256': sha(data)}
        if p.suffix.lower() == '.pdf':
            with fitz.open(stream=data, filetype='pdf') as doc:
                row.update({'format': 'pdf', 'parserRepaired': bool(doc.is_repaired),
                            'pages': [page.get_text() for page in doc], 'attachments': [], 'objects': []})
                for attachment in doc.embfile_names():
                    body = doc.embfile_get(attachment)
                    row['attachments'].append({'name': attachment, 'bytes': len(body), 'sha256': sha(body), 'utf8': body.decode('utf-8')})
                for xref in range(1, doc.xref_length()):
                    obj = doc.xref_object(xref)
                    if any(token in obj for token in ['/ByteRange', '/EmbeddedFile', '/Filespec', '/AcroForm', '/FT /Sig', '/Type /Catalog']):
                        obj = re.sub(r'/Contents\s*<[0-9A-Fa-f\s]+>', '/Contents <binary CMS; use verify_pdf_signatures>', obj)
                        row['objects'].append({'xref': xref, 'object': obj})
        else:
            row.update({'format': 'utf8', 'text': data.decode('utf-8')})
        result.append(row)
    return {'files': result}


def verify_files(args, context, output):
    cache_path = context / 'cms-verification-cache.json'
    cache = read_json(cache_path) if cache_path.exists() else {}
    files = []
    for name in args['paths']:
        p = public_file(name)
        data = p.read_bytes()
        item = {'path': name, 'fileSha256': sha(data), 'signatures': []}
        with fitz.open(stream=data, filetype='pdf') as doc:
            for xref in range(1, doc.xref_length()):
                match = re.search(r'/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]', doc.xref_object(xref))
                if not match:
                    continue
                ranges = list(map(int, match.groups()))
                start, first, second, count = ranges
                end = second + count
                if not (start == 0 and 0 < first < second <= end <= len(data)):
                    raise ValueError('Invalid native signature byte range')
                gap = data[first:second]
                if not (gap.startswith(b'<') and gap.endswith(b'>')):
                    raise ValueError('Native CMS slot is not a hexadecimal PDF string')
                padded = bytes.fromhex(gap[1:-1].decode('ascii'))
                if padded[0] != 48:
                    raise ValueError('CMS slot is not a DER sequence')
                if padded[1] < 128:
                    size = 2 + padded[1]
                else:
                    n = padded[1] & 127
                    size = 2 + n + int.from_bytes(padded[2:2+n], 'big')
                cms = padded[:size]
                if any(padded[size:]):
                    raise ValueError('Nonzero data follows the native CMS value')
                covered = data[:first] + data[second:end]
                key = sha(cms) + ':' + sha(covered)
                reused = key in cache
                if not reused:
                    evidence = context / 'cms-evidence' / sha(cms)
                    evidence.mkdir(parents=True, exist_ok=True)
                    der_path, content_path = evidence / 'signature.der', evidence / 'covered.bin'
                    der_path.write_bytes(cms)
                    content_path.write_bytes(covered)
                    cmd = [OPENSSL, 'cms', '-verify', '-binary', '-inform', 'DER', '-in', str(der_path),
                           '-content', str(content_path), '-nointern', '-certfile', str(PUBLIC / 'archive-signer.pem'),
                           '-noverify', '-out', str(evidence / 'verified.bin'), '-signer', str(evidence / 'signer.pem')]
                    process = subprocess.run(cmd, capture_output=True)
                    (evidence / 'stdout.txt').write_bytes(process.stdout)
                    (evidence / 'stderr.txt').write_bytes(process.stderr)
                    cache[key] = {'verifiedAgainstSuppliedCertificate': process.returncode == 0,
                                  'processExitCode': process.returncode, 'stderr': process.stderr.decode('utf-8', errors='replace'),
                                  'cmsSha256': sha(cms), 'coveredSha256': sha(covered)}
                    save(evidence / 'execution.json', {'command': cmd, **cache[key]})
                item['signatures'].append({'xref': xref, 'byteRange': ranges, 'verificationReused': reused, **cache[key]})
        files.append(item)
    cache_path.write_text(json.dumps(cache, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    return {'files': files, 'certificateScope': 'Only the supplied business-authorized signing certificate; no public-CA, revocation or trusted-timestamp assertion.'}


def run_program(args, context, output, trajectory_remaining):
    budget_path = context / 'program-budget.json'
    budget = read_json(budget_path) if budget_path.exists() else {'secondsUsed': 0.0, 'invocations': 0}
    remaining = min(120.0 - budget['secondsUsed'], trajectory_remaining)
    if remaining <= 0:
        return {'state': 'declared_program_suite_budget_exhausted', 'totalAllowanceSeconds': 120, **budget}
    module = output / 'submission.py'
    module.write_text(args['code'], encoding='utf-8')
    started = time.monotonic()
    process = subprocess.run([sys.executable, '-I', '-B', '-X', 'utf8', str(R / 'execute-program-once.py'), str(module), str(output / 'program'), str(remaining)], capture_output=True, encoding='utf-8', creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    elapsed = time.monotonic() - started
    budget['secondsUsed'] += elapsed
    budget['invocations'] += 1
    budget_path.write_text(json.dumps(budget, indent=2) + '\n', encoding='utf-8')
    (output / 'program.stdout.txt').write_text(process.stdout, encoding='utf-8')
    (output / 'program.stderr.txt').write_text(process.stderr, encoding='utf-8')
    if process.returncode:
        raise RuntimeError('Isolated program executor failed; actual stdout/stderr retained')
    records = output / 'program/observations.jsonl'
    return {'observations': [json.loads(s) for s in records.read_text(encoding='utf-8').splitlines()] if records.exists() else [],
            'execution': read_json(output / 'program/execution.json'), 'programSuite': {'totalAllowanceSeconds': 120, **budget}}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--request', required=True)
    parser.add_argument('--context', required=True)
    parser.add_argument('--output', required=True)
    options = parser.parse_args()
    request = read_json(Path(options.request))
    context, output = Path(options.context), Path(options.output)
    output.mkdir(parents=True, exist_ok=True)
    try:
        if request['name'] == 'archive_read':
            result = read_files(request['arguments'])
        elif request['name'] == 'verify_pdf_signatures':
            result = verify_files(request['arguments'], context, output)
        elif request['name'] == 'run_python':
            result = run_program(request['arguments'], context, output, request['trajectorySecondsRemaining'])
        else:
            raise ValueError('Unknown archive operation')
        envelope = {'ok': True, 'result': result}
    except (ValueError, KeyError, TypeError, OSError, RuntimeError) as error:
        envelope = {'ok': False, 'errorClass': type(error).__name__, 'error': str(error)}
    save(output / 'result.json', envelope)
    print(json.dumps({'ok': envelope['ok'], 'resultFile': str(output / 'result.json')}))


if __name__ == '__main__':
    main()
