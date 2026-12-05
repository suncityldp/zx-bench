import io
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

CASES=[
 ('B01','P A R W G'),
 ('B02','P A B U R W G'),
 ('B03','P A B U R V W G'),
 ('B04','P A S R G'),
 ('B05','P A B R E U G'),
 ('B06','P A D R E U W G'),
 ('B07','P A D R U V W G'),
 ('B08','P A R K H'),
 ('B09','P A R U K G'),
 ('B10','P A B U R K W V G'),
 ('B11','P A S H U R W G'),
 ('B12','P A B R E H U V K G'),
]

def replay(name, steps, out):
    source=io.BytesIO(bytes.fromhex('102132435465768798A9BACB'))
    hexfile=out/'slice.hex'
    hexfile.write_text('FFEEDDCCBBAA',encoding='ascii')
    origin='previous'
    for op in steps.split():
        try:
            if op=='P':
                root=source.getbuffer()
            elif op=='A':
                window=root[4:10]
            elif op=='B':
                loan=window[1:4]
            elif op=='D':
                loan=window[1:4].toreadonly()
            elif op=='R':
                root.release()
            elif op=='U':
                window.release()
            elif op=='V':
                loan.release()
            elif op=='W':
                source.seek(4)
                source.write(bytes.fromhex('F0E1D2C3B4A5'))
            elif op=='S':
                window[0:2]=bytes.fromhex('1234')
            elif op=='E':
                loan[:]=bytes.fromhex('56789A')
            elif op=='K':
                source.close()
            elif op=='G':
                data=source.getvalue()[4:10]
                hexfile.write_text(data.hex().upper(),encoding='ascii')
                origin='current'
            elif op=='H':
                data=bytes(window)
                hexfile.write_text(data.hex().upper(),encoding='ascii')
                origin='borrowed'
        except (BufferError, ValueError, TypeError):
            continue
    return {'id':name,'origin':origin,'hex':hexfile.read_text(encoding='ascii')}

decisions=[]
for name,steps in CASES:
    with TemporaryDirectory(dir='/dev/shm') as folder:
        decisions.append(replay(name,steps,Path(folder)))
print(json.dumps({'python':sys.version.split()[0],'decisions':decisions}))
