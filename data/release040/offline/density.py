"""Office receipt overlay. Count content directly without flattening cell and shape separators."""
from collections import Counter
from copy import deepcopy
from pathlib import Path
import re,json,hashlib
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE

def content(shapes):
    for shape in shapes:
        if shape.shape_type==MSO_SHAPE_TYPE.GROUP:
            yield from content(shape.shapes)
        elif shape.has_table:
            for row in shape.table.rows:
                for cell in row.cells:
                    if not cell.is_spanned:
                        yield from (p.text.strip() for p in cell.text_frame.paragraphs)
        elif shape.has_text_frame:
            yield from (p.text.strip() for p in shape.text_frame.paragraphs)

def measure(path):
    counts=[sum(len(piece.replace('\v','')) for piece in content(s.shapes)) for s in Presentation(path).slides]
    if not counts:raise ValueError('empty presentation')
    return dict(slideChars=counts,maxSlideChars=max(counts))

def overlay(path,receipt,rubric,limit,artifact_hash):
    """Input is a trusted, hash-bound verifier receipt paired with its original submitted file."""
    if hashlib.sha256(path.read_bytes()).hexdigest()!=artifact_hash:raise ValueError('artifact mismatch')
    data=deepcopy(receipt)
    if not all(c['passed'] for c in data['preflight_checks']):raise ValueError('preflight')
    checks=data['checks']
    if Counter(c['name']for c in checks)!=Counter(rubric['checks']):raise ValueError('incomplete checks')
    check,=[c for c in checks if c['name'].startswith('slide_char_density_under_')]
    if check['name']!='slide_char_density_under_'+str(limit):raise ValueError('threshold')
    old=int(re.fullmatch('max_slide_chars=([0-9]+)',check['detail'])[1])
    failures=data['scoring']['output_gate_failures']
    tag='slide_char_density_exceeded:'
    if check['passed']!=(old<=limit) or [g for g in failures if g.startswith(tag)]!=([] if old<=limit else [tag+str(old)]):
        raise ValueError('gate inconsistency')
    info=measure(path)
    n=info['maxSlideChars']
    failures[:]=[g for g in failures if not g.startswith(tag)]
    if n>limit:failures.append(tag+str(n))
    check.update(passed=n<=limit,detail='max_slide_chars='+str(n))
    possible=sum(rubric['checks'].values())-rubric['blankPasses']
    earned=0 if failures else max(0,sum(c['passed'] for c in checks)-rubric['blankPasses'])
    return dict(candidateReceipt=data,old=old,limit=limit,changed=(old<=limit)!=(n<=limit),
                score=100*earned/possible,full=earned==possible,**info)

def replay(run_folder,case,office_root,expected):
    def checked(p,h):
        if hashlib.sha256(p.read_bytes()).hexdigest()!=h:raise ValueError(str(p))
        return json.loads(p.read_bytes())
    if run_folder.parent.resolve()!=(office_root/'runs').resolve():raise ValueError('run root')
    run=checked(run_folder/'execution.json',expected)
    if run['caseId']!=case['id'] or run['manifestSha256']!=case['manifestSha256']:raise ValueError('identity')
    first=checked(run_folder/'first-evaluation.json',run['evaluationSha256'])
    if first['trustedReceiptSha256']!=run['receiptSha256'] or first['verifierImageId']!=case['verifierImageId']:
        raise ValueError('verifier mismatch')
    src=checked(run_folder/'source-evaluation.json',first['sourceResultSha256'])
    rubric=checked(office_root/case['rubric']['file'],case['rubric']['sha256'])
    rec=checked(run_folder/'receipt/office-receipt.json',run['receiptSha256'])
    bundle=checked(run_folder/'receipt/manifest.json',rec['binaryBundle']['manifestSha256'])
    item,=bundle['artifacts']
    root=(run_folder/'receipt/artifacts').resolve()
    path=(root/item['relativePath']).resolve()
    if not path.is_relative_to(root) or item['sha256']!=first['artifactSha256']:raise ValueError('file binding')
    return overlay(path,src,rubric,case['candidateDensity']['limit'],item['sha256'])
