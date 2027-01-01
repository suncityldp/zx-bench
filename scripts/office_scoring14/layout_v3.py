"""Deterministic layout-aware secondary checks for OFFICE2 history.
Consumes recalculated value/formula flags. No model or receipt identity is accepted.
Existing unrelated criteria (render, preflight, formula validity) pass through verbatim.
"""
import re,collections,itertools
from openpyxl.utils.cell import column_index_from_string,get_column_letter
def numeric(v):return isinstance(v,(int,float))and not isinstance(v,bool)
def fmt(v):return format(v,'g')if numeric(v)else str(v)
def near(x,y):return numeric(x)and numeric(y)and abs(x-y)<1e-5
class Book:
 def __init__(self,data):
  self.data=data; self.table={};self.fields=[]
  for s,ws in data.items():
   gr=self.table[s]={}
   for a,(v,f)in ws.items():
    c,n=re.fullmatch('([A-Z]+)([0-9]+)',a).groups()
    gr[int(n),column_index_from_string(c)]=(v,f,s+'!'+a+'='+fmt(v)[:50])
   rr=collections.defaultdict(list);cc=collections.defaultdict(list)
   for (i,j),(t,_,_)in gr.items():
    rr[i].append((j,t));cc[j].append((i,t))
   for (n,c),(v,f,where)in gr.items():
    if not f or re.search(r'流水|审计|留档|原件|备份|核改|核对更正|原始快照',s):continue
    row=[(j,t)for j,t in rr[n] if isinstance(t,str)and len(t)<=48]
    col=[(i,t)for i,t in cc[c] if 0<i<n and isinstance(t,str)and len(t)<=28]
    ahead=' '.join(t for j,t in row if j<c)
    header=' '.join(t for i,t in col if not re.search('^[-+0-9.]+$',t))[-45:]
    left=' '.join(t for j,t in row if j!=c)
    numbers=[(val,gr.get((n0,j),('',False,''))[0])for j,val in rr[n] if j!=c and numeric(val)and val in (1,2,6,7)for n0 in range(max(1,n-7),n)]
    dates=' '.join(str(int(vv))+'日' for vv,h in numbers if re.search(r'日|日期|班次|自然日',str(h)))
    self.fields.append((v,where,s,header,ahead,left,dates,n,c))
 def find(self,num=None,entity='',role='',day='',unique=False,test=None):
  matches=[]
  for v,w,s,h,a,r,d,n,c in self.fields:
   if num!=None and not near(v,num):continue
   if test and not test(v):continue
   if entity:
    er=bool(re.search(entity,r));eh=bool(re.search(entity,h))
    if not (er or eh):continue
    if entity in ('甲','乙','甲库','乙库','阿许','阿梁'):
     other={'甲':'乙','乙':'甲','甲库':'乙库','乙库':'甲库','阿许':'阿梁','阿梁':'阿许'}[entity]
     if (not er or other in r)and(not eh or other in h):continue
   if role and not re.search(role,' '.join([h,r,s])): continue
   if day and not re.search(day,' '.join([d,h,r])):continue
   matches.append(w)
  return matches[:1]
 def number(self,n):return self.find(n)
 def sequence(self,items):
  hits=[]
  # A sequence must consist of consecutive formula results in one row or column.
  for sh,g in self.table.items():
   if re.search('流水|规则|留档',sh):continue
   for (i,j),(value,f,w) in g.items():
    if not f or not isinstance(value,str):continue
    val=re.sub(r'[\s\-\u2014→，,>、|]','',value)
    if ''.join(items) in val and len(value)<80:hits.append([w])
    if value!=items[0]:continue
    for dr,dc in ((1,0),(0,1)):
     vec=[g.get((i+k*dr,j+k*dc),(None,False,''))for k in range(len(items))]
     if all(t[1]for t in vec)and [t[0]for t in vec]==items:hits.append([t[2]for t in vec])
     if dc:
      row=[t for (n,c),t in g.items()if n==i and c>=j and t[1]and t[0]in ('莲','槐','榆')]
      if [t[0]for t in row]==items:hits.append([t[2]for t in row])
  return hits[0]if hits else []
 def schedules(self):
  # Accept a row per permutation or a block of three rows with a repeated batch header.
  candidates={};sums={}
  for sh,g in self.table.items():
   if not re.search('排|穷举|方案|顺序|计算|汇总',sh):continue
   for n in sorted(set(i for i,c in g)):
    row=sorted((c,*v)for(i,c),v in g.items()if i==n)
    colrs=[(c,v)for c,v,f,w in row if v in ('红','蓝','白')]
    head=lambda c:next((str(g[i,c][0])for i in range(n-1,0,-1) if (i,c)in g and isinstance(g[i,c][0],str) and re.search('完工|完成|迟交|延期|迟到|延迟',str(g[i,c][0]))and len(str(g[i,c][0]))<26),'')
    def metric(c):
     label=head(c)
     if '最迟'in label or '未迟交'in label or '按期'in label or '是否'in label:return ''
     if re.search('完工|完成',label):return 'end'
     if re.search('迟交|延期|迟到|延迟',label):return 'total' if re.search('合计|总|累计',label)else 'late'
     return ''
    order=''.join(v for c,v in colrs)
    if not order:
     order=next((t for c,v,f,w in row if isinstance(v,str)for t in [re.sub('[^红蓝白]','',v)]if len(t)==3 and len(set(t))==3),'')
    if len(order)==3 and len(set(order))==3:
     nums={k:[(c,v,w)for c,v,f,w in row if f and numeric(v)and metric(c)==k]for k in ('end','late','total')}
     if nums['total']:sums[order]=nums['total'][0][1:]
     if len(nums['end'])>=3 and len(nums['late'])>=3:
      def ordered(vals):
       vc={head(c)[0]:(v,w) for c,v,w in vals if head(c)and head(c)[0]in '红蓝白'}
       return [vc[t]for t in order] if len(vc)==3 else [t[1:]for t in vals[:3]]
      candidates[order]=(ordered(nums['end']),ordered(nums['late']))
    for j,v in colrs:
     if not all((n+off,j)in g for off in range(3)):continue
     colors=[g[n+off,j][0]for off in range(3)]
     if set(colors)!=set('红蓝白'):continue
     key=''.join(colors)
     # start only at the first position of a three-row block
     if not any(near(g.get((n,c),[None])[0],1) and near(g.get((n+1,c),[None])[0],2)and near(g.get((n+2,c),[None])[0],3)for c in range(max(j-2,1),j+2)):continue
     seq=[]
     for t in ('end','late'):
      num=next((c for c,vv,f,w in row if j<c<j+9 and f and numeric(vv) and metric(c)==t),None)
      if num and all(g.get((n+off,num),[None,False])[1]for off in range(3)):
       seq.append([(g[n+off,num][0],g[n+off,num][2])for off in range(3)])
     if len(seq)==2:
      candidates[key]=tuple(seq)
      tail=[x for (i,c),x in g.items()if i==n+3 and j-1<=c<j+8]
      if any('总迟交'in str(x[0]) for x in tail):
       found=next((x for x in tail if x[1]and numeric(x[0])),None)
       if found:sums[key]=(found[0],found[2])
  return {k:{'end':a,'late':b,'total':sums.get(k,(None,''))}for k,(a,b)in candidates.items()}

def score(task,old,original,changed=None):
 """Returns criteria, audit trails and flags. Inputs contain no product metadata."""
 b=Book(original);m=Book(changed)if changed else None
 ret=dict(old);trail={};k=int(task.rsplit('-',1)[1])
 def setcheck(name,*groups,hard=False):
  if name not in old:raise KeyError(name)
  ok=all(groups)
  # A partial layout match may not revoke a positive check without direct counter-evidence.
  if ok or hard:ret[name]=bool(ok)
  trail[name]={'old':old[name],'new':ret[name],'method':'结构化复验'if ok or hard else '保留原验收，未定位全部必要字段','cells':[g[:12]for g in groups]}
 def us(z,num,zone):return z.find(num,zone)
 def total(z,num):return z.find(num,role='合计|总|汇总|应付|核对|最低|全组|成本|班组|账|结算|预算|费用')
 def transit(z,a):
  return z.find(a,role='在途|未签收|盘点') or z.find(test=lambda v:isinstance(v,str)and bool(re.search(r'(?:在途|未签收).{0,18}(?<!\d)'+str(a)+r'(?!\d)',v)))
 def bind(z,num,person,day=None,total=False):
  matches=[]
  for v,w,s,h,a,r,d,i,c in z.fields:
   if not near(v,num)or re.search('核对更正|更正|流水|现场记录|输入|原始|留档|网格|时段|备份',s):continue
   if person not in r and person not in h:continue
   if day and not re.search(f'{day}日|日{day}|第{day}天',r+' '+d+' '+h):continue
   if re.search('序号|日期|自然日|编号|核对差|上一日|原始|未去重|覆盖|影响|登记|剔除|重复|开始|结束|优先扣减',h[-12:]):continue
   if k==20 and not re.search('日报|汇总|合计|计时|核定|总|可记|班组|工时|主动|待命|折算',s+h+r):continue
   if k==20 and num==1 and day and not re.search('主动|作业|现场|核定',h):continue
   if k==20 and num==.75 and not re.search('待命|折算',h):continue
   if total and not re.search('合计|总|可记|累计|整日|两日|核定|班组|工时',h+' '+r+' '+s):continue
   rank=5*bool(day and '日报'in s)+6*bool(total and re.search('累计|两日|总|合计',h+r))+6*bool(total and '汇总'in s)+3*bool('核定'in h or '可记'in h)+3*bool('明细'not in s)
   if total and re.search('当日',h)and not re.search('合计',r):rank-=10
   matches.append((rank,w))
  return [max(matches)[1]] if matches else []
 def category(z,num,person,day):return bind(z,num,person,day)
 def net(z,num):return z.find(num,role='平台|扣|票款|净额|收入|收益')
 def costs(z,num):return z.find(num,role='合计|总|费用|预算|核算|成本|金额')
 def uniq(z,num):
  return [w for v,w,s,h,a,r,d,n,c in z.fields if near(v,num)and re.search('(?:最低|最优|并列).{0,10}(?:数量|方案数|个数|个方案)|唯一.{0,4}数量',r)][:2]
 def cap(z,num,match):
  return [a for s,ws in z.table.items()for (n,c),(v,f,a)in ws.items()if near(v,num)and any(i==n and re.search(match,str(vv))for(i,j),(vv,ff,aa)in ws.items())][:1]
 if k==1:
  for tag,zone,target,diff,who,opposed,kname in [('jia','甲库',79,-1,'发货班','收货班','jia_owner_shipping_team'),('yi','乙库',64,1,'收货班','发货班','yi_owner_receiving_team')]:
   setcheck(tag+'_expected_and_diff',us(b,target,zone),us(b,diff,zone))
   # Explicit ownership may be static text. Exclude lines reciting both branches of the rule.
   def owner(label):
    for sh,g in b.table.items():
     if re.search('来源|规则|更正|流水',sh):continue
     for (i,j),(v,f,a) in g.items():
      if not isinstance(v,str) or label not in v or len(v)>45 or ('发货班'in v and '收货班'in v):continue
      if not f and not re.fullmatch('(甲库|乙库)?(发货班|收货班)(复查|追查)?',v):continue
      direct=[vv for(n,c),(vv,_,_)in g.items() if i==n and c!=j and vv in ('甲库','乙库')]
      owner_down=next((g[n,j][0]for n in range(i-1,0,-1)if(n,j)in g and g[n,j][0]in ('甲库','乙库')),None)
      declared=next((t for t in ('甲库','乙库')if v.startswith(t)),None)
      zone_in_record=direct[0]if len(direct)==1 else owner_down or declared
      if zone_in_record==zone and (not declared or declared==zone):return [a]
    return []
   yes=owner(who);no=owner(opposed)
   # Competing ownership in the same business table is unsafe.
   setcheck(kname,yes if not no else [],hard=bool(no))
  setcheck('intransit_and_total_physical',transit(b,4),b.find(147,role='实物|合计|总计'))
  if m:setcheck('counterfactual_recalc',us(m,89,'甲库'),us(m,-11,'甲库'),us(m,66,'乙库'),us(m,-1,'乙库'),transit(m,2),m.find(145,role='实物|合计|总计'))
 elif k==18:
  alternatives=[b.number(t)for t in (3480,3690,3820,4030)]
  setcheck('unique_lowest_selected',*alternatives,uniq(b,1),b.find(3480,role='最低|最优|最终|选择|推荐|方案'))
  over=[a for sh,g in b.table.items()for(i,j),(v,f,a)in g.items()if near(v,2120) and f and any(n==i and re.search('不可行|不合规|超支|超限|超预算|-20',str(vv)) for(n,c),(vv,_,_)in g.items())]
  setcheck('fixed_fare_and_cap_traceable',cap(b,280,'固定|车费'),cap(b,2100,'上限|预算'),over)
  if m:setcheck('counterfactual_recalc',m.number(1950),m.number(1730),m.number(3680))
 elif k==20:
  def hour(z,v,team):
   return bind(z,v,team,total=True)
  overlap=[w for v,w,s,h,a,r,d,n,c in b.fields if numeric(v)and near(abs(v),1)and '甲'in r and re.search('重复|重叠|交叉|重合|冲抵|重计',h)and '待命'not in h][:1]
  explicit_zero=[w for v,w,s,h,a,r,d,n,c in b.fields if near(v,0)and '甲'in r and re.search('重复登记扣减|主动重复扣减',h)and re.search('汇总',s)][:1]
  a1=category(b,2,'甲',1);a2=category(b,3,'甲',2)
  setcheck('team_a_day1_2h',a1)
  setcheck('team_a_day2_3h_overlap_1h',a2,overlap,hard=bool(explicit_zero))
  if explicit_zero and not overlap:trail['team_a_day2_3h_overlap_1h']['counterexample']=explicit_zero
  setcheck('team_a_total_5h',hour(b,5,'甲'))
  b2=[category(b,n,'乙',2)for n in (1,.75,1.75)]
  setcheck('team_b_day2_active_1h_standby_075',*b2)
  setcheck('team_b_total_175',hour(b,1.75,'乙'))
  setcheck('grand_total_675_daily_split',b.number(6.75),a1,a2,*b2)
  if m:setcheck('counterfactual_recalc',category(m,4,'甲',1),hour(m,7,'甲'),m.number(8.75))
 elif k==21:
  setcheck('axu_day6_645',category(b,645,'阿许',6))
  setcheck('axu_day7_160_total_805',category(b,160,'阿许',7),b.find(805,'阿许'))
  setcheck('aliang_day6_400_day7_190',category(b,400,'阿梁',6),category(b,190,'阿梁',7))
  setcheck('aliang_total_590',b.find(590,'阿梁'))
  setcheck('grand_total_1395_once_rules',b.number(1395),category(b,45,'阿许',6),category(b,30,'阿梁',7))
  if m:setcheck('counterfactual_recalc',category(m,745,'阿许',6),m.find(905,'阿许'),m.number(1495))
 elif k==22:
  setcheck('platform_fee_480_net_15320',b.find(480,role='平台'),net(b,15320))
  setcheck('cash_net_increase_19520',b.find(19520,role='现金|调节|净增加'))
  setcheck('unearned_1800_deposit_2400',b.find(1800,role='未履约|下月|预收'),b.find(2400,role='押金'))
  if m:setcheck('counterfactual_recalc',m.find(17800,role='票款|收入'),net(m,17320),m.find(21520,role='现金|调节|净增加'))
 elif k==25:
  z=b.schedules()
  def tuplecheck(seq,attr,nums):
   vals=z.get(seq,{}).get(attr,[])
   if attr=='total':vals=[vals]if vals else []
   return [w for v,w in vals]if len(vals)==len(nums)and all(near(v,q)for(v,w),q in zip(vals,nums))else []
  rb='红蓝白';end=lambda s,*t:tuplecheck(s,'end',t);late=lambda s,*t:tuplecheck(s,'late',t);tot=lambda s,t:tuplecheck(s,'total',[t])
  hard=len(z)==6 and all(numeric(v['total'][0]) for v in z.values())
  setcheck('rbw_completions_45_90_140',end(rb,45,90,140),hard=hard)
  setcheck('rbw_tardiness_0_5_25_total_30',late(rb,0,5,25),tot(rb,30),hard=hard)
  setcheck('rwb_completions_45_80_125_total_40',end('红白蓝',45,80,125),tot('红白蓝',40),hard=hard)
  setcheck('brw_completions_30_90_125_total_40',end('蓝红白',30,90,125),tot('蓝红白',40),hard=hard)
  totals=[tot(s,t)for s,t in zip(('红蓝白','红白蓝','蓝红白','蓝白红','白红蓝','白蓝红'),(30,40,40,65,60,80))]
  setcheck('no_zero_tardiness_in_six_orders',*totals,hard=hard)
  # A six-row candidate list is insufficient. Bind choice to an explicit output label
  # or to a calculated winner marker in the same candidate row as the verified total.
  marker=[];contradictions=[]
  rowToOrder={}
  for seq,q in z.items():
   if q['total'][1]:
    sheet,cell=q['total'][1].split('=')[0].rsplit('!',1)
    n=int(re.search('[0-9]+',cell).group())
    rowToOrder.setdefault((sheet,n),[]).append(seq)
  for sh,g in b.table.items():
   for (i,j),(v,f,w)in g.items():
    if not isinstance(v,str):continue
    left=' '.join(str(t[0])for(n,c),t in g.items()if i==n and c<j and isinstance(t[0],str))
    # Only allow a single sequence immediately associated with an actual output.
    seqs=re.findall(r'[红蓝白](?:[ →>\-—、,，→⇒/]*[红蓝白]){2}',v)
    seqs=[re.sub('[^红蓝白]','',a)for a in seqs]
    winnerLabel=r'最优.{0,10}(?:顺序|排程|解|序列|方案)|推荐(?:顺序|方案|排程)?|最少的顺序|最小总迟交顺序|选择顺序'
    if len(seqs)==1 and (re.search(winnerLabel,v)or (re.search(winnerLabel,left)and len(v)<36)):
     if seqs[0]!=rb:contradictions.append(w)
     elif f:marker.append(w)
    if not f:continue
    anchors=rowToOrder.get((sh,i),[])
    if len(anchors)!=1:continue
    header=next((str(g[n,j][0])for n in range(i-1,max(0,i-9),-1)if(n,j)in g and isinstance(g[n,j][0],str)and '最优'in str(g[n,j][0])),'')
    flag=re.fullmatch(r'[\s★◀]*?(?:唯一)?最优(?:解)?[\s★◀]*',v)or (v in ('是','是（唯一）')and re.search('最优(?:解|判定|标记)?$',header))
    if flag:
     if anchors[0]==rb:marker.append(w)
     else:contradictions.append(w)
  setcheck('unique_optimal_rbw',*totals,marker if not contradictions else [],hard=hard or bool(contradictions))
  if contradictions:trail['unique_optimal_rbw']['counterexample']=contradictions
  if m:
   q=m.schedules().get(rb,{}).get('total',(None,''));setcheck('counterfactual_recalc',[q[1]]if near(q[0],38)else [],hard=numeric(q[0]))
 elif k==27:
  setcheck('box_sequence_lian_yu_lian_huai',b.sequence(list('莲榆莲槐')))
  def end_stock(z,t,n):return [w for v,w,s,h,a,r,d,i,c in z.fields if t in r and '期末'in h and (near(v,n)or n is None and numeric(v))][:1]
  setcheck('ending_avail_9_11_4',*[end_stock(b,t,v)for t,v in zip('莲槐榆',[9,11,4])],hard=all(end_stock(b,t,None)for t in '莲槐榆'))
  if m:setcheck('counterfactual_recalc',end_stock(m,'槐',14),m.find(5,'莲','缺口|分配|未覆盖'))
 elif k==28:
  setcheck('budget_30_84_9_total_123',b.find(30,role='开机'),b.find(84,role='印'),b.find(9,role='改投|调拨|转'),costs(b,123))
  if m:setcheck('counterfactual_recalc',m.find(10,'西坊','短缺|增印|新印|缺口|补印|缺量|缺|改投|印量'),m.find(25,role='增印|新印|合计|总计|印量|印刷|缺口'),costs(m,99))
 else:raise ValueError(task)
 return ret,trail
