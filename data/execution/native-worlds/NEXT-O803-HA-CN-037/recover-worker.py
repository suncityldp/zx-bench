import json
from pathlib import Path
import sys
import tarfile

archive_path, root, reuse, recompute = sys.argv[1:]
reused, generated = [], []
missing = []
with tarfile.open(archive_path,'r:') as archive:
    for id_ in sorted(json.loads(reuse)):
        try:
            member = archive.getmember(f'results/{id_}.out')
            with archive.extractfile(member) as stream:
                contents = stream.read()
        except KeyError:
            missing.append(id_)
            continue
        with (Path(root)/f'{id_}.out').open('xb') as output:
            output.write(contents)
        reused.append(id_)
for id_ in sorted(json.loads(recompute)):
    with (Path(root)/f'{id_}.out').open('xb') as output:
        output.write(f'proof-{id_}-current\n'.encode())
    generated.append(id_)
print(json.dumps(dict(reused=reused,generated=generated,missing=missing)))
