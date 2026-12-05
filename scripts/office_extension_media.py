"""Extract normalized embedded office images in the isolated inspector for offline OCR."""
import hashlib
import io
import json
import sys
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile,BadZipFile

from PIL import Image,UnidentifiedImageError

root=Path('/submitted')
out=Path('/ocr')
items=[]
nonempty=False
original=set(sys.argv[1:])
for path in root.rglob('*'):
    suffix=path.suffix.lower()
    if not path.is_file() or suffix not in {'.pptx','.docx','.xlsx','.xlsm','.pdf'}:continue
    if hashlib.sha256(path.read_bytes()).hexdigest() in original:continue
    if suffix=='.pdf':
        from pypdf import PdfReader
        from pypdf.errors import PdfReadError
        try:
            pdf=PdfReader(path)
            if not pdf.is_encrypted and any((page.extract_text() or '').strip() or len(page.images) for page in pdf.pages):nonempty=True
        except (PdfReadError,ValueError,KeyError):pass
        continue
    try:
        with ZipFile(path) as doc:
            names=doc.namelist()
            for name in names:
                if name=='word/document.xml' or name.startswith(('ppt/slides/slide','xl/worksheets/sheet')) and name.endswith('.xml'):
                    root_xml=ET.fromstring(doc.read(name))
                    if any(el.tag.rsplit('}',1)[-1] in ('t','v','f') and (el.text or '').strip() for el in root_xml.iter()):
                        nonempty=True
                if '/media/' not in name or Path(name).suffix.lower() not in {'.jpg','.jpeg','.png'}:continue
                try:
                    with Image.open(io.BytesIO(doc.read(name))) as img:
                        if img.width<180 or img.height<75:continue
                        nonempty=True
                        img.thumbnail((1900,1900))
                        key=hashlib.sha256(img.tobytes()).hexdigest()[:24]+'.png'
                        img.convert('RGB').save(out/key)
                        items.append({'image':key,'file':path.relative_to(root).as_posix(),'part':name})
                except (UnidentifiedImageError,OSError,Image.DecompressionBombError):continue
    except (BadZipFile,ET.ParseError):continue
print(json.dumps({'media':items,'content':nonempty}))
