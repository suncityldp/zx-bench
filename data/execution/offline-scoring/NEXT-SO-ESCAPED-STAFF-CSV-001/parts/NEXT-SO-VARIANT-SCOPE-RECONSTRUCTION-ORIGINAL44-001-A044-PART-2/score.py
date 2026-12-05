from pathlib import Path
import subprocess,sys
a,o=map(Path,sys.argv[1:]);folder=o.with_suffix('.source')
subprocess.run([sys.executable,'-I','-B','-X','utf8',str(Path(__file__).with_name('grade.py')),str(a),str(folder)],check=True)
with o.open('xb') as stream:stream.write((folder/'normal-grade.json').read_bytes())
