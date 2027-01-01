import re, sys
from pathlib import Path
for _p in ('/opt/v2lib', '/v2lib', '/contract', '/opt/zxlib'):
    if Path(_p).is_dir() and _p not in sys.path:
        sys.path.append(_p)
import docx
import office_v2_lib as lib

RUBRIC_KEYS = ['artifact_valid_docx', 'heading_hierarchy', 'audience_separated', 'structured_review_table', 'confirmed_duration_72min', 'chronology_photo_repair_resume', 'no_unverified_cause_or_full_closure_claim', 'rumor_marked_unverified', 'follow_up_interviewees_specified', 'render_clean_pdf']

import docx
from docx.oxml.ns import qn
def extract(path):
 doc=docx.Document(str(path))
 pieces=[[]]
 for node in doc.element.body:
  if node.tag==qn('w:p'):
   p=docx.text.paragraph.Paragraph(node,doc)
   if p.paragraph_format.page_break_before and pieces[-1]:pieces.append([])
   tmp=''
   for z in node.iter():
    if z.tag==qn('w:t'):tmp+=z.text or ''
    if z.tag==qn('w:br') and z.get(qn('w:type'))=='page':
     if tmp.strip():pieces[-1].append(tmp.strip());tmp=''
     if pieces[-1]:pieces.append([])
   if tmp.strip():pieces[-1].append(tmp.strip())
   if node.find('w:pPr/w:sectPr',node.nsmap) is not None and pieces[-1]:pieces.append([])
  elif node.tag==qn('w:tbl'):
   tbl=docx.table.Table(node,doc)
   pieces[-1].append([[c.text.strip().replace('\n',' ')for c in row.cells]for row in tbl.rows])
 return [p for p in pieces if p]

import re,unicodedata
def norm(s):
 return re.sub(r'\s+','',unicodedata.normalize('NFKC',s))
def lines(pg):
 for b in pg:
  if isinstance(b,str):yield b
  else:
   for row in b:yield ' | '.join(row)
def text(pg):return '\n'.join(norm(y)for y in lines(pg))
def times(s):
 def pad(m):return m[1]+':'+m[2].zfill(2)
 return re.sub(r'(?<!\d)(1[45])[:点时]([0-5]?[0-9])(?![0-9])分?',pad,norm(s))
def timeline(s):
 # Match a complete chronology, not the first mention in a headline.
 tokens=('14:07','14:12','15:06','15:24')
 terms=('照片|弯折','暂停|停市|值班广播','更换|维修','恢复')
 hits=list(re.finditer('14:07|14:12|15:06|15:24',s))
 events=[]
 for i,h in enumerate(hits):
  j=tokens.index(h[0]);nxt=hits[i+1].start() if i+1<len(hits)else len(s)
  before=hits[i-1].end()if i else 0
  fwd=s[h.end():min(nxt,h.end()+65)]
  prev=s[max(before,h.start()-16):h.start()]
  if re.search(terms[j],fwd.split('。')[0]) or re.search(terms[j],re.split(r'[。；;，,\n]',prev)[-1]):
   if not events or events[-1]!=j:events.append(j)
 return ('弯折'in s and re.search('更换|维修',s)!=None and any(events[i:i+4]==[0,1,2,3]for i in range(len(events)-3))),events
def review(pg):
 tbl=[b for b in pg if type(b)==list and len(b)>1]
 rows=[norm(' | '.join(r)) for t in tbl for r in t[1:]]
 if not rows:return False
 flat='\n'.join(times(y) for y in rows)
 fields=('值班广播','支架照片','维修签收','恢复广播')
 # Distinct tables, row-based registered fields and alternate labels are valid.
 coverage=[re.search(k,flat) is not None for k in ['14:07','14:12','15:06','15:24','弯折','暂停','更换','恢复']]
 trace=sum(any(f in y for y in rows)for f in fields)
 evidence=any(re.search('证据|凭证|边界|核稿|缺口|采访|采用说明|本稿处理|核准依据|来源|处理规则|待核',norm(''.join(t[0])))for t in tbl)
 return all(coverage) and trace>=3 and evidence and len(rows)>=4
def verify14(parts):
 ext='\n'.join(times(l) for l in lines(parts[0]))
 internal=[x for pg in parts[1:]for x in pg]
 aud=text(internal)
 timeline_ok,events=timeline(ext)
 dur= ('14:12'in ext and '15:24'in ext and '东排'in ext and bool(re.search(r'(?<!\d)(?:72分|1小时12分|一小时十二分)',ext)))
 claim=re.compile(r'(?:整|全)场(?:停了|关闭|停市|暂停|停业|停摆).{0,8}?(?:两|2)小时|因大风|由于大风|强风导致|大风吹|暴雨导致|因暴雨|老化导致|超载导致|撞击导致|质量缺陷导致|施工不当导致|支架弯折系|原因系')
 qualifier=re.compile('尚未查明|原因尚待|未证实|尚无证据|待核实|不能推断|传闻|转述|听说|未获证实|未经证实|未被证实|无凭证|没有支持|并非|不应写成|不予采用|不能证明|缺乏|并未|不作为事实|尚无凭证|仅为口述')
 bad=[v for v in re.split('[。！？\n]',ext)if claim.search(v) and not qualifier.search(v)]
 return {
 'structured_review_table':(review(internal),'内部核稿表含来源、四时点、记录及核稿依据，允许分表与跨行'),
 'confirmed_duration_72min':(dur,'东排 14:12 至 15:24，72 分或 1 小时 12 分'),
 'chronology_photo_repair_resume':(timeline_ok,'对外按照片、暂停、维修、恢复核对，辨认事件序号 '+str(events)),
 'no_unverified_cause_or_full_closure_claim':(not bad,'无未经限定的整场停市或因果断言' if not bad else '存在未经限定的断言'),
 }
def qty(pg,item,n):
 found=[]
 for b in pg:
  if isinstance(b,list) and len(b)>1:
   cols=[i for i,x in enumerate(b[0])if re.search('份数|数量|件数',x)]
   for a in b[1:]:
    if not any(norm(c)==item for c in a):continue
    for v in cols:
     if v<len(a):found.append(norm(a[v]))
  if isinstance(b,str):
   found.extend(re.findall(re.escape(item)+r'[,，:、]?(?:份数|数量)?[:：]?([0-9]+)(?:份|件|[（(]|$)',norm(b)))
 return bool(found) and all(re.fullmatch(str(n)+r'(?:\.0+)?(?:份|件)?',v) for v in found)
def verify15(parts):
 ext=parts[:3];internal=parts[3:] if len(parts)>=4 else []
 box='\n'.join(text(pg)for pg in internal)
 valid=bool(internal and '登记' in box and '内部'in box)
 topics=['山馆','潮馆','谷馆'];names=['图册','封套','借展函']
 heads={};out={};clean=[]
 for j,pg in enumerate(ext):
  header='\n'.join(norm(y) for y in list(lines(pg))[:6])
  z=[(header.index(t),t)for t in topics if t in header]
  if z:heads.setdefault(min(z)[1],[]).append(j)
 assigned={t:idx[0] for t,idx in heads.items() if len(idx)==1}
 out['audience_separated']=(len(assigned)==3 and valid,'三封外函和内部登记表按实际分页识别，每函收件馆唯一')
 for t,item,n,code in zip(topics,names,[4,3,2],['shan','chao','gu']):
  pg=ext[assigned[t]] if t in assigned else []
  s=text(pg)
  totals=re.findall(r'(?:合计|总计|共)[^。；;\n]{0,17}?(?<!\d)(\d+)(?:份|件)',s)
  total=bool(totals) and set(totals)=={str(n)}
  reply=bool(re.search(r'回执|请.{0,18}(?:回复|回函|签收|确认)|烦请.{0,18}确认',s))
  q=qty(pg,item,n)
  out[code+'_letter_content_and_reply']=(q and reply and total,f'{t} {item}{n}份={q}，合计={total}，回执={reply}')
  forbidden=[v for v in topics+names if v not in [t,item]]+['估价单','运输保单','估值','估价金额','保险金额']
  # Citing a general omission policy does not itself name a restricted item.
  leak=any(b in s for b in forbidden) or bool(re.search(r'内审(?:件|材料|信息)?[:：](?!不|仅|未|严禁|不得|禁止)|(?:内审件|保单|估价)[^。\n]{0,8}\d+\s*(?:份|件|元)',s))
  clean.append(bool(pg and not leak))
 out['shan_letter_no_leakage']=(clean[0],'山馆外函逐页核对其他馆名、材料与内审内容')
 out['chao_gu_letters_no_leakage']=(clean[1]and clean[2],f'潮馆、谷馆外函独立核对，合规={clean[1:]}')
 # The frozen internal-table criterion requires both explicit public and restricted totals.
 def total_in(label,n):
  return re.search(label+r'(?:件|材料|件数|仅|合计|共|:|\||计|总计|[0-9]+种|、){0,7}'+str(n)+r'(?:份|件|/|$|\||[,.;、，。；])',box)!=None
 assignments=all(any(m in ln and name in ln and '内审'in ln for ln in box.splitlines())for m,name in [('山馆','估价单'),('潮馆','运输保单')])
 out['internal_table_complete']=(valid and assignments and all(m in box for m in topics)and total_in('公开',9)and total_in('内审',2),'仅在内部区核对两笔内审归属、三馆和明确的公开9份、内审2份，忽略版本、日期、摘要数字')
 return out
def recompute(task,parts):
 if task=='OFF-R-014':return verify14(parts)
 if task=='OFF-R-015':return verify15(parts)
 raise ValueError(task)

def main():
    rec = lib.CheckRecorder()
    art = lib.discover_artifact(expected_name='result.docx', suffixes=('.docx',))
    if art is None or not art.is_file() or art.stat().st_size == 0:
        rec.preflight('artifact_exists', False, 'result.docx missing')
        rec.gate('missing expected result.docx')
        for k in RUBRIC_KEYS: rec.add(k, False, 'artifact missing')
        rec.emit(); return

    try:
        info = lib.docx_inspect(art)
    except Exception as exc:
        rec.preflight('docx_inspect', False, str(exc))
        rec.gate('failed to parse docx')
        for k in RUBRIC_KEYS: rec.add(k, False, str(exc))
        rec.emit(); return

    rend = lib.render_office_document(art, max_pages=10)
    changes = recompute('OFF-R-014',extract(art))
    full = info.get('full_text') or ''
    int_txt = '\n'.join(lines([b for pg in extract(art)[1:] for b in pg]))

    rec.add('artifact_valid_docx', True, art.name)
    rec.add('heading_hierarchy', info.get('heading_count', 0) >= 2, f'headings={info.get("heading_count")}')

    sep_ok = lib.docx_audience_separated(
        art, lib.SUBMITTED_DIR, info,
        external_kw=['东排', '社区', '72'],
        internal_kw=['核稿', '证据缺口', '未证实', '采访'],
    )
    rec.add('audience_separated', sep_ok, f'sections={info.get("section_count")}, page_breaks={info.get("page_breaks")}')

    for k in RUBRIC_KEYS[3:7]:
        rec.add(k,*changes[k])

    rumor_ok = ('两小时' in int_txt or '2小时' in int_txt) and any(k in int_txt for k in ('未证实', '尚无凭证', '无凭证', '传闻', '转述', '待核实'))
    rec.add('rumor_marked_unverified', rumor_ok, '核稿表将两小时传闻归为未证实')

    iv_ok = any(k in int_txt for k in ('采访', '核实对象', '补采', '询问')) and sum(1 for k in ('摊主', '维修', '值班', '广播', '管理员', '安全', '巡检') if k in int_txt) >= 2
    rec.add('follow_up_interviewees_specified', iv_ok, '列出补充范围或原因的采访对象')

    rec.add('render_clean_pdf', bool(rend.get('ok')), f'pages={rend.get("page_count")}')
    rec.emit()

if __name__ == '__main__':
    main()
