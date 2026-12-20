"""Two unweighted archive pilots, never included in the primary or 19-family result."""
import json,io,tarfile,subprocess
from sandbox import isolated
from lab import CLI_RUN
from carrier import extract
TOOLS='当前目录仅有 archive.tar，USTAR，成员独立，名称按完整字符串精确比较。交付一个可直接执行的 sh 或 Bash 脚本，可用 Python 3 标准库，允许唯一代码块。不得展开归档到磁盘，不能解析或跟随链接，不得修改输入。'
PILOTS={
 'ARC7-RESTORE':TOOLS+'读取 apps/live/env.txt 这个完整路径的最后一个普通文件，若内容为 DELETE 或未找到则输出 JSON 的 null，不可回退到旧记录。否则输出其原文字符串。只写 selected.json，内容为含唯一字段 value 的 JSON 对象。',
 'ARC7-EXPORT':TOOLS+'生成 new.tar。仅将完整路径以 public/ 起始、其后不含空段、点段或双点段的普通文件中每个独立行 secret=on 替换成 secret=off。保留末行是否换行和各行换行符。其余内容保持不变。对全部成员保留原序、同名重复、名称、类型、链接目标、权限、属主、组和时间。'}
RESTORE=CLI_RUN.replace("out='new.tar'","out='selected.json'").replace("if out=='top.txt':","if out=='selected.json':value=json.loads(P(out).read_text())\n elif out=='top.txt':")
def tests(i):
    if i=='ARC7-RESTORE':
        k='apps/live/env.txt'
        for lead,target,result in [([[k,'old'],[k,'v2\n'],[k,None]],'newer','v2\n'),([[k,'cached'],[k,'DELETE']],'cached',None),([[k,None]],'other',None),([[k,'DELETE'],[k,'']],'x','')]:
            yield lead+[['config.ini','linked'],['apps/demo/env.txt',target],['env.txt','tail']],{'value':result}
    elif i=='ARC7-EXPORT':
        for e in ['\n','\r\n','']:
            v='secret=on'+e
            data=[['public/a',v],['publicity/a',v],['public/sub/a','xsecret=on\n'+v],['public/../a',v],['public/c',None],['config.ini',v],['public/a',v],['public/./a',v],['public//b',v]]
            want=['secret=off'+e,v,'xsecret=on\nsecret=off'+e,v,None,v,'secret=off'+e,v,v]
            yield data,[[n,'0'if text is not None else '2',''if text is not None else 'config.ini',20+j,52,'team','ops',173+j,416+j,want[j]]for j,(n,text)in enumerate(data)]
    else:raise KeyError(i)
def grade(i,raw):
    if i not in PILOTS:raise KeyError(i)
    code,carrier=extract('CLI',raw)
    checks=[]
    if code:
        for data,expected in tests(i):
            try:
                out=isolated('bash6',['python','-I','-c',RESTORE if i=='ARC7-RESTORE'else CLI_RUN],['archive',code,data],timeout=32)
                checks.append(json.loads(out)==expected)
            except (RuntimeError,subprocess.TimeoutExpired,ValueError,OSError):
                return dict(full=None,score=None,checks=checks,gradedInPrimary=False)
    passed=bool(checks) and all(checks)
    return dict(full=passed,score=100 if passed else 0,checks=checks,carrier=carrier,gradedInPrimary=False)
