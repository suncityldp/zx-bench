#!/usr/bin/env python3
"""Linux x86_64 descendant exec audit. Output one private JSON envelope.

Usage: python3 -I execve-tracer.py /bin/sh candidate.sh
No capability additions. Trace only this child tree. The trace parent disables
dumpability, closes its output descriptors in the child and gathers stdout and
stderr through anonymous pipes. Candidate output never becomes trace records.
"""
import base64
import ctypes
import errno
import json
import os
import platform
import signal
import sys
import threading
import time

if platform.machine() != 'x86_64':
    print(json.dumps({'stdout':'','stderr':'','exitCode':None,'executionEvents':[],
                      'auditError':'Only Linux x86_64 is supported by this tracer'}))
    sys.exit(125)
libc = ctypes.CDLL(None, use_errno=True)
libc.ptrace.restype = ctypes.c_long
PTRACE_TRACEME=0; PTRACE_PEEKDATA=2; PTRACE_GETREGS=12
PTRACE_SYSCALL=24; PTRACE_SETOPTIONS=0x4200; PTRACE_GETEVENTMSG=0x4201
OPTIONS=1|2|4|8|16|0x100000  # TRACESYSGOOD, FORK/VFORK/CLONE/EXEC, EXITKILL
MAX_BYTES=1048576; MAX_EVENTS=4096; MAX_SYSCALL_STOPS=200000

class Registers(ctypes.Structure):
    _fields_=[(n,ctypes.c_ulonglong) for n in
      ('r15','r14','r13','r12','rbp','rbx','r11','r10','r9','r8','rax','rcx',
       'rdx','rsi','rdi','orig_rax','rip','cs','eflags','rsp','ss','fs_base',
       'gs_base','ds','es','fs','gs')]

def ptrace(request,pid,addr=0,data=0):
    ctypes.set_errno(0)
    a=ctypes.c_void_p(addr) if isinstance(addr,int) else addr
    d=ctypes.c_void_p(data) if isinstance(data,int) else data
    result=libc.ptrace(request,pid,a,d)
    err=ctypes.get_errno()
    if result == -1 and err:
        raise OSError(err,os.strerror(err),f'ptrace({request},{pid})')
    return result

def word(pid,address):
    return ptrace(PTRACE_PEEKDATA,pid,address) & 0xffffffffffffffff

def string(pid,address,limit=4096):
    if not address:return ''
    result=bytearray()
    while len(result)<limit:
        chunk=word(pid,address+len(result)).to_bytes(8,'little')
        if 0 in chunk:
            result.extend(chunk[:chunk.index(0)]);break
        result.extend(chunk)
    if len(result)>=limit:raise RuntimeError('exec string exceeds observation limit')
    return result.decode('utf-8','replace')

def argv(pid,address):
    args=[]
    for i in range(128):
        pointer=word(pid,address+8*i)
        if not pointer:break
        args.append(string(pid,pointer))
    else:raise RuntimeError('exec argv exceeds observation limit')
    return args

def readlink(path):
    try:return os.readlink(path)
    except OSError:return None

buffers={'stdout':bytearray(),'stderr':bytearray()}; overflow=[]
def drain(name,fd):
    while True:
        data=os.read(fd,65536)
        if not data:break
        remaining=MAX_BYTES-len(buffers[name])
        if remaining>0:buffers[name].extend(data[:remaining])
        if len(data)>remaining:overflow.append(name)
    os.close(fd)

out_r,out_w=os.pipe();err_r,err_w=os.pipe()
# Same-UID descendants must not be able to read/replace parent's trace envelope
# through /proc/<parent>/fd or /proc/<parent>/mem.
if libc.prctl(4,0,0,0,0)!=0:raise OSError(ctypes.get_errno(),'PR_SET_DUMPABLE')
root=os.fork()
if root==0:
    try:
        os.close(out_r);os.close(err_r)
        os.dup2(out_w,1);os.dup2(err_w,2)
        os.closerange(3,1048576)
        libc.prctl(4,1,0,0,0)  # allow this parent to trace the child
        ptrace(PTRACE_TRACEME,0)
        os.kill(os.getpid(),signal.SIGSTOP)
        os.execvpe(sys.argv[1],sys.argv[1:],os.environ)
    except BaseException as exc:
        os.write(2,('tracer child setup: '+repr(exc)+'\n').encode());os._exit(126)
os.close(out_w);os.close(err_w)
threads=[threading.Thread(target=drain,args=('stdout',out_r),daemon=True),threading.Thread(target=drain,args=('stderr',err_r),daemon=True)]
for thread in threads:thread.start()
filesystem=[];file_pending={}
events=[];pending={};live={root};root_exit=None;errors=[];stops=0
events_by_pid={};parents={root:os.getpid()};newborn=set()
try:
    _,status=os.waitpid(root,0)
    if not os.WIFSTOPPED(status):raise RuntimeError('child did not enter initial tracing stop')
    ptrace(PTRACE_SETOPTIONS,root,0,OPTIONS)
    ptrace(PTRACE_SYSCALL,root)
    while live:
        pid,status=os.waitpid(-1,0x40000000)  # __WALL for all ptraced descendants
        if os.WIFEXITED(status) or os.WIFSIGNALED(status):
            exit_code=os.WEXITSTATUS(status) if os.WIFEXITED(status) else 128+os.WTERMSIG(status)
            if pid==root:root_exit=exit_code
            for record in events_by_pid.get(pid,[]):
                record['exitCode']=exit_code
                record['terminationSignal']=os.WTERMSIG(status) if os.WIFSIGNALED(status) else None
                record['exitStatusScope']='final process status after last exec'
            live.discard(pid);pending.pop(pid,None);continue
        if not os.WIFSTOPPED(status):continue
        live.add(pid);stops+=1
        if stops>MAX_SYSCALL_STOPS:raise RuntimeError('syscall observation limit exceeded')
        sig=os.WSTOPSIG(status);event=status>>16
        deliver=0
        if event in (1,2,3):
            child=ctypes.c_ulonglong();ptrace(PTRACE_GETEVENTMSG,pid,0,ctypes.byref(child));live.add(child.value);parents[child.value]=pid;newborn.add(child.value)
        elif event==4:
            record=pending.pop(pid,None)
            if record is None:raise RuntimeError(f'exec event without entry record: {pid}')
            record['executable']=readlink(f'/proc/{pid}/exe')
            for previous in events_by_pid.get(pid,[]):previous['replacedByExec']=True
            record['success']=True;record['exitCode']=None;record['parentPid']=parents.get(pid)
            record['replacedByExec']=False
            events.append(record);events_by_pid.setdefault(pid,[]).append(record)
            if len(events)>MAX_EVENTS:raise RuntimeError('exec observation limit exceeded')
        elif sig==signal.SIGTRAP|0x80:
            registers=Registers();ptrace(PTRACE_GETREGS,pid,0,ctypes.byref(registers))
            number=registers.orig_rax
            result=ctypes.c_longlong(registers.rax).value
            if result==-errno.ENOSYS:
                observation=None
                if number in (40,275,326):
                    source=registers.rsi if number==40 else registers.rdi
                    destination=registers.rdi if number==40 else registers.rdx
                    target=readlink(f'/proc/{pid}/fd/{source}')
                    if target:observation={'action':'read','path':target,'destination':readlink(f'/proc/{pid}/fd/{destination}'),'destinationAction':'write'}
                elif number==9 and ctypes.c_longlong(registers.r8).value>=0:
                    target=readlink(f'/proc/{pid}/fd/{registers.r8}')
                    if target:observation={'action':'open_write' if registers.rdx & 2 and registers.r10 & 1 else 'read','path':target}
                elif number in (0,17,19,295,327,1,18,20,296,328,91,77):
                    target=readlink(f'/proc/{pid}/fd/{registers.rdi}')
                    action='read' if number in (0,17,19,295,327) else 'chmod' if number==91 else 'write'
                    if target:observation={'action':action,'path':target}
                elif number in (2,257,87,263,90,268,452,82,264,316,280,76):
                    is_at=number in (257,263,268,452,264,316,280)
                    argument=registers.rsi if is_at else registers.rdi
                    requested=string(pid,argument)
                    directory=ctypes.c_longlong(registers.rdi).value if is_at else -100
                    base=readlink(f'/proc/{pid}/cwd') if directory==-100 else readlink(f'/proc/{pid}/fd/{directory}')
                    if base:
                        target=os.path.realpath(requested if os.path.isabs(requested) else os.path.join(base,requested))
                        flags=registers.rdx if number==257 else registers.rsi
                        action=('open_write' if flags & (1|2|64|512) else 'open_read') if number in (2,257) else 'unlink' if number in (87,263) else 'chmod' if number in (90,268,452) else 'metadata' if number==280 else 'write' if number==76 else 'rename'
                        observation={'action':action,'path':target}
                        if action=='rename':
                            destination=string(pid,registers.rsi if number==82 else registers.r10)
                            target_directory=-100 if number==82 else ctypes.c_longlong(registers.rdx).value
                            target_base=readlink(f'/proc/{pid}/cwd') if target_directory==-100 else readlink(f'/proc/{pid}/fd/{target_directory}')
                            if target_base:observation['destination']=os.path.realpath(destination if os.path.isabs(destination) else os.path.join(target_base,destination))
                if observation and any(p=='/workspace' or p.startswith('/workspace/') for p in [observation['path'],observation.get('destination') or '']):
                    file_pending[pid]=dict(observation,pid=pid,syscall=number)
                else:file_pending.pop(pid,None)
            else:
                observation=file_pending.pop(pid,None)
                if observation and result>=0 and (observation['action'] not in ('read','write') or result>0):
                    observation['result']=result;filesystem.append(observation)
                    if observation.get('destination'):filesystem.append(dict(observation,path=observation['destination'],action=observation.get('destinationAction',observation['action'])))
                    if len(filesystem)>MAX_EVENTS:raise RuntimeError('filesystem observation limit exceeded')
            if registers.orig_rax in (59,322) and ctypes.c_longlong(registers.rax).value==-errno.ENOSYS:
                is_at=registers.orig_rax==322
                requested=string(pid,registers.rsi if is_at else registers.rdi)
                cwd=readlink(f'/proc/{pid}/cwd')
                dirfd=ctypes.c_longlong(registers.rdi).value if is_at else None
                relative_root=cwd if not is_at or dirfd==-100 else readlink(f'/proc/{pid}/fd/{dirfd}')
                if not os.path.isabs(requested) and relative_root is None:raise RuntimeError('Cannot resolve exec path')
                resolved=os.path.normpath(requested if os.path.isabs(requested) else os.path.join(relative_root,requested))
                pending[pid]={'pid':pid,'syscall':'execveat' if is_at else 'execve',
                    'path':resolved,'requestedPath':requested,
                    'argv':argv(pid,registers.rdx if is_at else registers.rsi),
                    'cwd':cwd,
                    'dirfd':dirfd,
                    'flags':registers.r8 if is_at else None}
        elif sig==signal.SIGSTOP and pid in newborn:newborn.discard(pid)
        else:deliver=sig
        try:ptrace(PTRACE_SYSCALL,pid,0,deliver)
        except OSError as exc:
            if exc.errno!=errno.ESRCH:raise
except BaseException as exc:
    errors.append(repr(exc))
    for pid in live:
        try:os.kill(pid,signal.SIGKILL)
        except OSError:pass
for thread in threads:thread.join(timeout=2)
result={'version':'ptrace-filesystem-v2','architecture':platform.machine(),
    'exitCode':root_exit,'stdout':buffers['stdout'].decode('utf-8','replace'),
    'stderr':buffers['stderr'].decode('utf-8','replace'),'executionEvents':events,'filesystemEvents':filesystem,
    'observationErrors':errors,'outputLimitExceeded':bool(overflow),'syscallStops':stops,
    'parentDumpable':0,'traceInheritedByCandidate':False}
if errors or overflow:result['auditError']='; '.join(errors+(['candidate output limit exceeded'] if overflow else []))
print(json.dumps(result,ensure_ascii=False,separators=(',',':')),flush=True)
sys.exit(0 if not errors and not overflow else 125)



