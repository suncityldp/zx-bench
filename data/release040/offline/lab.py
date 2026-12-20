"""Offline executable extensions. Keep expected values outside the evaluated process."""
from sandbox import isolated,IMAGES
import json,re,subprocess
IMAGES['bash6']='8eddba8eab4b4516bee3fbe6294aa2f7d5885bfcccf1570fd24a000803eb4239'
CL='交付可直接执行的 shell 脚本，当前目录有输入文件。默认 sh，可用 #!/bin/bash、Python 3 标准库。不得改动输入。只生成指定输出文件。'
PROGRAMS={
'CLI-CN-001':CL+'合并 access.log.1 与 access.log。每行包含四个字段，相邻字段之间恰好一个 ASCII 空格。四个字段依次为流水号、IP、状态码、字节数。按文件先后及行序保留每个流水的最后版本，再仅计 200 至 299。汇总每个 IP 的次数与字节，按次数降序、字节降序、IP 文本升序取前3。写 top.txt，每行 IP 次数 字节，单空格，无表头。',
'CLI-CN-013':CL+'sales.csv 是 UTF-8，列 id,rev,category,amount,state。按 id 取数值 rev 最大的唯一版本，丢弃 void，保留 live。金额为两位小数，含负数。按 category 净额降序、同额类别字典序写 totals.csv，列 category,total，金额固定两位。类别可含逗号、引号与换行，零净额也保留。按 CSV 单元格比较。',
'CLI-CN-023':CL+'archive.tar 是 USTAR。写 new.tar，保留每个成员及顺序、名称、类型、链接目标、权限、属主、组和时间，普通文件数据不变，唯独完整成员名精确等于 config.ini 的最后一个普通文件（忽略链接以及子目录中的同名项）内 [app] 段的独立行 mode=dev 改为 mode=prod。保留原换行。各节以方括号独立行开始。旧版同名项、其他段和链接不能改。仅在内存处理成员，不得展开归档。',
'TD-035':'交付一条 SQLite SELECT（可带 WITH）。life(region TEXT, year INTEGER, rev INTEGER, years REAL, population INTEGER, state TEXT)。各地区各年先取唯一最高修订，作废 void 不回退。仅用 published 且人口为正的行。按年返回 year、总人口及人口加权寿命（四舍五入两位），只列未舍入均值严格大于100且至少两个有效地区的年份，按年升序。',
'CP-L3-CONC-JV-001':'交付完整 Java 17 源码，默认包 class Cache，方法 int getOrCompute(String k, java.util.function.Supplier<Integer> f) 和 void invalidate(String k)。同键同代并发成功只计算一次，异常传播、不缓存失败。失效立即切换为新一代，即使旧计算未返回也不得等待它。旧调用可返回原结果，但不可覆盖新值。不同键计算互不阻塞。不得使用外部依赖。',
'PR-ELITE-005':'交付 JavaScript class MessageQueue，构造无参数。sub(topic,fn) 每次独立订阅并返回幂等取消函数。pub(topic,value) 同步发布，全局 FIFO。按消息实际开始分发时的订阅快照投递，回调中增删不影响本条，嵌套发布入队且立即返回。回调抛错不阻断余下投递；最外层 pub 返回按发生顺序排列的异常 message 数组，无错误返回空数组。无订阅时忽略消息。'
}
# Each invocation gets fresh inputs. Read only the requested artifact back.
CLI_RUN=r"""
import sys,subprocess,os,csv,io,json,tarfile,pathlib,stat
f,src,data=json.load(sys.stdin)
P=pathlib.Path
def rows(r):
 s=io.StringIO(newline='');csv.writer(s).writerows(r);return s.getvalue().encode()
if f.endswith('001'):
 inputs=dict(zip(['access.log.1','access.log'],[('\n'.join(x)+'\n').encode() for x in data]));out='top.txt'
elif f.endswith('013'):
 inputs={'sales.csv':rows([['id','rev','category','amount','state'],*data])};out='totals.csv'
else:
 buf=io.BytesIO()
 with tarfile.open(fileobj=buf,mode='w',format=tarfile.USTAR_FORMAT) as t:
  for i,(n,v) in enumerate(data):
   a=tarfile.TarInfo(n);a.uid=20+i;a.gid=52;a.uname='team';a.gname='ops';a.mtime=173+i;a.mode=416+i
   if v is None:a.type=tarfile.SYMTYPE;a.linkname='config.ini';t.addfile(a)
   else:a.size=len(v.encode());t.addfile(a,io.BytesIO(v.encode()))
 inputs={'archive.tar':buf.getvalue()};out='new.tar'
for k,v in inputs.items():P(k).write_bytes(v)
shell='bash' if src.startswith(('#!/bin/bash','#!/usr/bin/env bash')) else 'sh'
try:
 p=subprocess.run([shell,'-c',src],stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=6)
 if p.returncode or set(os.listdir())!=set(inputs)|{out} or not all(stat.S_ISREG(os.lstat(k).st_mode)and P(k).read_bytes()==v for k,v in inputs.items()):raise ValueError()
 if not stat.S_ISREG(os.lstat(out).st_mode)or P(out).stat().st_size>1000000:raise ValueError()
 if out=='top.txt':value=P(out).read_text().splitlines()
 elif out=='totals.csv':
  with open(out,newline='')as h:value=list(csv.reader(h,strict=True))
 else:
  with tarfile.open(out,'r:')as t:
   value=[[x.name,x.type.decode(),x.linkname,x.uid,x.gid,x.uname,x.gname,x.mtime,x.mode,t.extractfile(x).read().decode()if x.isfile() else None] for x in t]
 print(json.dumps(value))
except Exception:print('null')
"""
def cases(f,src):
    if f.startswith('CLI'):
        for data,expected in examples(f):yield 'bash6',['python','-I','-c',CLI_RUN],[f,src,data],expected
    elif f=='TD-035':
        for n in [0,5,13]:
            r=[['a',1,2,101,4,'published'],['a',1,1,99,9,'published'],['b',1,3,99,1,'published'],['a',2,1,120,100,'published'],['a',2,2,121,100,'void'],['b',2,1,104,1,'published'],['a',3,1,99,1,'published'],['b',3,1,101,1,'published'],['a',4,1,100.001,4,'published'],['b',4,1,100,2,'published'],['b',5,1,130,0,'published']]
            for x in r:x[1]+=n
            yield 'lsm',['python','-I','-c',SQL_RUN],[src,r],[[1+n,5,100.6],[4+n,6,100.0]]
    elif f=='PR-ELITE-005':
        yield 'sql',['node','--max-old-space-size=96','-e',JS_RUN],src.encode(),[['A1','D1','B2','C2','A3','T7'],['first','second'],[]]
    else:
        yield 'java',['sh','-c',JAVA_RUN],src.encode(),True
def execute(f,src):
    def result(v,detail):return dict(full=v,score=None if v is None else 100 if v else 0,gradedInPrimary=False,checks=detail)
    if type(src)!=str or not src.strip() or len(src.encode())>80000 or src.strip().startswith(chr(96)*3):return result(False,[])
    checks=[]
    for name,cmd,payload,expected in cases(f,src):
        try:
            out=isolated(name,cmd,payload,timeout=32)
            actual=json.loads(out)
            ok=actual==expected and type(actual)==type(expected)
        except (RuntimeError,subprocess.TimeoutExpired,ValueError,OSError):
            return result(None,checks)
        checks.append(ok)
    return result(all(checks),checks)
def examples(f):
    if f.endswith('001'):
        for i in (1,3,9):
            a,b,c,d=[f'10.{i}.0.{j}'for j in [1,2,3,4]]
            first=[f'p {a} 200 100',f'q {b} 201 3',f'r {d} 200 5',f'z {c} 200 9',f'y {a} 200 5']
            last=[f'p {a} 301 3',f'r {d} 204 5',f'v {b} 299 {i}',f'z {c} 200 {9 if i==1 else 5}']
            yield [first,last],[f'{b} 2 {3+i}',*([f'{c} 1 9',f'{a} 1 5']if i==1 else [f'{a} 1 5',f'{c} 1 5'])]
    elif f.endswith('013'):
        for k in ('a,b','b\nx','a"y'):
            data=[['a',10,k,'0.10','live'],['a',2,'z','3.90','live'],['b',1,k,'0.20','live'],['c',1,'n','0.30','live'],['d',1,'v','9.00','live'],['d',2,'v','1.00','void'],['e',1,'z','-0.50','live'],['f',1,'z','0.50','live']]
            yield data,[['category','total'],[k,'0.30'],['n','0.30'],['z','0.00']]
    else:
        for idx,e in enumerate(('\n','\r\n','\n')):
            body=e.join(['[db]','mode=dev','[app]','mode=dev',';mode=dev','[x]','mode=dev',''])
            data=[['config.ini',body],['alias',None],['config.ini',body],['misc/config.ini',body]]
            if e=='\r\n':data.insert(1,['aux','note'])
            elif idx==2:data.insert(0,['README','literal mode=dev'])
            last=len(data)-2
            yield data,[[n,'0'if v is not None else '2','' if v is not None else 'config.ini',20+j,52,'team','ops',173+j,416+j,v.replace('[app]'+e+'mode=dev','[app]'+e+'mode=prod') if j==last else v]for j,(n,v) in enumerate(data)]
SQL_RUN=r"""
import json,sys,sqlite3
q,rows=json.load(sys.stdin)
db=sqlite3.connect(':memory:')
db.execute('CREATE TABLE life(region TEXT,year INTEGER,rev INTEGER,years REAL,population INTEGER,state TEXT)')
db.executemany('INSERT INTO life VALUES (?,?,?,?,?,?)',rows)
db.set_authorizer(lambda a,*x: sqlite3.SQLITE_OK if a in (sqlite3.SQLITE_SELECT,sqlite3.SQLITE_READ,sqlite3.SQLITE_FUNCTION,sqlite3.SQLITE_RECURSIVE)else sqlite3.SQLITE_DENY)
try:print(json.dumps(db.execute(q).fetchmany(100)))
except sqlite3.Error:print('null')
"""
JS_RUN=r"""
const src=require('fs').readFileSync(0,'utf8')
const vm=require('node:vm')
const test = `
const q=new MessageQueue(),a=[],log=x=>a.push(x);
const drop=q.sub('a',x=>{log('A'+x);if(x===1){q.pub('b',2);stop();stop();q.sub('b',z=>log('C'+z));q.pub('a',3);throw Error('first')}});
const stop=q.sub('a',x=>log('D'+x))
q.sub('b',x=>{log('B'+x);throw Error('second')});
const faults=q.pub('a',1);drop();const f=q.pub('a',4);
const t=x=>log('T'+x),off=q.sub('z',t);q.sub('z',t);off();off();q.pub('z',7);
JSON.stringify([a,faults,f])
`
try{process.stdout.write(vm.runInNewContext(src+'\n;'+test,{}, {timeout:2500}))}catch{process.stdout.write('null')}
"""
JAVA_RUN=r"""
cat > Cache.java
cat > Verify.java <<'SOURCE'

import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
class Verify {
 public static void main(String[] args) throws Exception {
  Cache c=new Cache(); AtomicInteger n=new AtomicInteger();
  ExecutorService pool=Executors.newFixedThreadPool(12);
  try{
   CountDownLatch ready=new CountDownLatch(1),go=new CountDownLatch(1);
   Future<Integer> old=pool.submit(()->c.getOrCompute("x",()->{ready.countDown();try{go.await();}catch(Exception e){throw new RuntimeException(e);}return 99;}));
   if(!ready.await(2,TimeUnit.SECONDS))throw new Error();
   if(pool.submit(()->c.getOrCompute("y",()->3)).get(2,TimeUnit.SECONDS)!=3)throw new Error();
   pool.submit(()->c.invalidate("x")).get(2,TimeUnit.SECONDS);
   java.util.List<Future<Integer>> fs=new java.util.ArrayList<>();
   for(int j=0;j<10;j++)fs.add(pool.submit(()->c.getOrCompute("x",()->{n.incrementAndGet();try{Thread.sleep(40);}catch(Exception e){}return 7;})));
   for(var x:fs)if(x.get(2,TimeUnit.SECONDS)!=7)throw new Error();
   go.countDown();
   if(old.get(2,TimeUnit.SECONDS)!=99||n.get()!=1||c.getOrCompute("x",()->4)!=7)throw new Error();
   try{c.getOrCompute("z",()->{throw new IllegalArgumentException();});throw new Error();}catch(IllegalArgumentException ok){}
   if(c.getOrCompute("z",()->8)!=8)throw new Error();
   System.out.println("true");
  }finally{pool.shutdownNow();}
 }
}

SOURCE
if timeout 12 javac -J-Xmx192m -proc:none Cache.java Verify.java >/dev/null 2>&1 && timeout 9 java -Xmx128m Verify > outcome 2>/dev/null && [ "$(cat outcome)" = true ];then echo true;else echo null;fi
"""
