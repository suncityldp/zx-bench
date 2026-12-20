"""Identify pure navigation by structure, not by a fixed title or a count of valid neighbours."""
import re
def navigation(lines,blocks):
    if blocks:return False
    # An incomplete operation (parameters, examples, error table, or method on its own line)
    # must still be assessed even if the heading sounds like an index.
    text='\n'.join(lines)
    if re.search(r'请求示例|响应示例|请求参数|参数表|错误码|返回示例|响应体|请求体|请求方法与路径',text):return False
    pattern=r'\b(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b'
    ops=0
    for line in lines:
        if not re.search(pattern,line):continue
        row=line.strip()
        if row.count('|')<2 and not re.match(r'^(?:[-*+]|\d+[.)])\s+',row):return False
        if not re.search(r'/(?:[^|\s\x60]*)',row):return False
        ops+=1
    return ops>0 and ('|'in text or ops>=2)
