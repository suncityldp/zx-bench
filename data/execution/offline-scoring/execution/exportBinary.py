"""Read bounded regular workspace files without following symlink components."""
import os, sys, json, stat, hashlib, base64
paths=json.loads(sys.argv[1]);per_file=int(sys.argv[2]);total_limit=int(sys.argv[3])
result=[];total=0
root=os.open('/workspace',os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
try:
    for name in paths:
        parts=name.split('/')
        if not parts or any(p in ('','.','..') for p in parts) or name.startswith('/'):
            raise ValueError('Invalid export path')
        directory=os.dup(root)
        try:
            for part in parts[:-1]:
                child=os.open(part,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,dir_fd=directory)
                os.close(directory);directory=child
            fd=os.open(parts[-1],os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=directory)
            with os.fdopen(fd,'rb') as f:
                before=os.fstat(f.fileno())
                if not stat.S_ISREG(before.st_mode) or before.st_nlink!=1 or before.st_size>per_file:
                    raise ValueError('Not a bounded regular artifact')
                data=f.read(per_file+1);after=os.fstat(f.fileno())
                if len(data)>per_file or len(data)!=before.st_size or (before.st_size,before.st_mtime_ns,before.st_ctime_ns)!=(after.st_size,after.st_mtime_ns,after.st_ctime_ns):
                    raise ValueError('Artifact changed during export')
                total+=len(data)
                if total>total_limit:raise ValueError('Export total size exceeded')
                result.append({'relativePath':name,'sizeBytes':len(data),'sha256':hashlib.sha256(data).hexdigest(),'base64':base64.b64encode(data).decode('ascii')})
        finally:os.close(directory)
finally:os.close(root)
print(json.dumps(result,ensure_ascii=True))
