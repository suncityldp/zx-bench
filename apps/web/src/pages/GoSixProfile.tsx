import type { sixProfile } from '../../../server/src/go/sixProfile';
export type SixDimensions=ReturnType<typeof sixProfile>;
const stateFields:Record<string,string>={blackLost:'被提的原黑子',whiteLost:'被提的原白子',sameColorReoccupied:'被提后由原色回填的位置',certain:'确定保留标记',conditional:'视棋谱而定',fresh:'确定没有标记'};
const format=(v:number|null)=>v===null?'未测':Number(v.toFixed(1)).toString();
const arms:Record<string,string>={'draft-audit':'审查初始方案','fact-update':'按新事实更新',policy:'按进攻分别反击',counter:'全盘反击',refutation:'检验备用防线','attack-a':'进攻首手 A','attack-b':'进攻首手 B',guarantee:'保住最差收益',opportunity:'控制最大机会损失','history-a':'历史 A','history-b':'历史 B',protect:'保住原子',capture:'优先提子',equivalent:'等价变式',commit:'预先规划',reply:'识别反击',audit:'复查提案',history:'只给历史',snapshot:'给定棋盘',primary:'关键分支',objective0:'目标一',objective1:'目标二',
  free:'自由选点',review:'交互审查',base:'原局',rotation:'旋转',changed:'单子变式'};
function RepairRates({dimension}:{dimension:SixDimensions[number]}) {
  const corrected=dimension.revisionOutcomes??[];
  if(corrected.length){
    const needed=corrected.filter(r=>r.needed), retained=corrected.filter(r=>!r.needed);
    return <p>按模型实际提交的首手统计。{needed.length>0&&<>原着需要调整的 {needed.length} 个更正中，成功修正 {needed.filter(r=>r.correct).length} 个。</>}{retained.length>0&&<>原着仍然适用的 {retained.length} 个更正中，误改为较差着法 {retained.filter(r=>!r.correct).length} 个。</>}</p>;
  }
  const steps=dimension.mothers.flatMap(m=>m.conditions.map(c=>c.steps)).filter(s=>s?.go_repair_complete===100);
  if(!steps.length)return null;
  const initialErrors=steps.filter(s=>s!.go_first<100&&s!.go_evidence_update!==1), initialCorrect=steps.filter(s=>s!.go_first===100&&s!.go_evidence_update!==1);
  const updated=steps.filter(s=>s!.go_evidence_update===1);
  const prompted=steps.filter(s=>s!.go_feedback!==undefined);
  const ratio=(n:number,d:number)=>d?n+'/'+d:'无适用样本';
  return <p>在完整交付的复查中，自主修正原错 {ratio(initialErrors.filter(s=>s!.go_review===100).length,initialErrors.length)}，
    将原有满分答卷改错 {ratio(initialCorrect.filter(s=>s!.go_review<100).length,initialCorrect.length)}，
    获得线索后修正 {ratio(prompted.filter(s=>s!.go_feedback===100).length,prompted.length)}。{updated.length>0?'事实更新后的复查正确 '+ratio(updated.filter(s=>s!.go_review===100).length,updated.length)+'。':''}</p>;
}
function TransferRates({dimension}:{dimension:SixDimensions[number]}) {
  const groups=dimension.mothers.flatMap(m=>{
    const base=m.conditions.find(c=>c.arm==='base');
    const equivalent=m.conditions.find(c=>c.arm==='equivalent'||c.arm==='rotation');
    const changed=m.conditions.find(c=>c.arm==='changed');
    if(!equivalent||!changed||equivalent.points===null||changed.points===null||equivalent.format===false||changed.format===false)return [];
    return [{base:base?.points==null||base.format===false?null:base.points===100,
      equivalent:equivalent.points===100,changed:changed.points===100,targetMean:(equivalent.points+changed.points)/2}];
  });
  const joint=dimension.mothers.flatMap(m=>{
    if(m.points===null)return [];
    const targets=m.conditions.flatMap(c=>c.format===true?(c.branchLosses??[]).filter(v=>v.mode):[]);
    return targets.length?[targets]:[];
  });
  if(!groups.length&&!joint.length)return null;
  const withBase=groups.filter(g=>g.base!==null),solved=withBase.filter(g=>g.base),retained=solved.filter(g=>g.equivalent);
  const rate=(n:number,d:number)=>d?n+'/'+d:'无适用样本';
  const targets=joint.flat(),keep=targets.filter(t=>t.mode==='keep'),change=targets.filter(t=>t.mode==='switch');
  return <>
    {joint.length>0&&<p>在 {joint.length} 个独立母局面中，适合沿用范例着法的目标准确数为 {rate(keep.filter(t=>t.loss===0).length,keep.length)}，
      必须换着的目标准确数为 {rate(change.filter(t=>t.loss===0).length,change.length)}。全部目标都答对的母局面有 {rate(joint.filter(t=>t.every(v=>v.loss===0)).length,joint.length)}。</p>}
    {groups.length>0&&<p>在两个目标变式均有有效答卷的 {groups.length} 个局面中，等价变式答对 {rate(groups.filter(g=>g.equivalent).length,groups.length)}，
      必须换着的变式答对 {rate(groups.filter(g=>g.changed).length,groups.length)}，两者均答对 {rate(groups.filter(g=>g.equivalent&&g.changed).length,groups.length)}。
      两变式等权均分 {format(groups.reduce((sum,g)=>sum+g.targetMean,0)/groups.length)}。</p>}
    {withBase.length>0&&<p>原局答对 {rate(solved.length,withBase.length)}。在原局答对的局面中，等价变式仍答对 {rate(retained.length,solved.length)}。
      在前两项均答对的局面中，需要换策略时也答对 {rate(retained.filter(g=>g.changed).length,retained.length)}。</p>}
  </>;
}
function TierScores({dimension}:{dimension:SixDimensions[number]}) {
  if (!dimension.mothers.length) return null;
  const rate=(count:number,n:number)=>n?count+'/'+n+'（'+format(100*count/n)+'%）':'—';
  return <div style={{overflowX:'auto'}}><table aria-label={dimension.name+'分档成绩'}>
    <thead><tr>{['难度档','有效母局','均分','满分率','90 分及以上','关键决策命中率','最大实测损失'].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
    <tbody>{[...new Set(dimension.mothers.map(m=>m.tier))].map(tier=>{
      const group=dimension.mothers.filter(m=>m.tier===tier);
      const valid=group.filter(m=>m.points!==null&&m.conditions.every(c=>c.format===true));
      const scores=valid.map(m=>m.points!);
      const conditions=valid.flatMap(m=>m.conditions);
      let hits=0,decisions=0;
      const stones:number[]=[],area:number[]=[],area256:number[]=[];
      for(const c of conditions){
        if(c.branchLosses?.length){
          for(const v of c.branchLosses){decisions++;hits+=Number(v.hit??(v.loss===0));if(v.loss!==null)(c.lossUnit==='areaPoints'?(v.hit===undefined?area:area256):stones).push(v.loss);}
        }else if(c.decisions?.length){
          for(const v of c.decisions){decisions++;hits+=Number(v.gap===0&&!v.outside);if(v.gap!==null&&c.lossUnit!=='points')stones.push(v.gap);}
        }else if(c.hits!=null&&c.targets!=null){hits+=c.hits;decisions+=c.targets;}
        if(c.areaLoss?.length)area.push(...c.areaLoss.map(v=>v.delta));
        else if(typeof c.loss==='number')area.push(c.loss);
      }
      const losses=[stones.length?format(Math.max(...stones))+' 子':'',area.length?format(Math.max(...area))+' 目':'',area256.length?format(Math.max(...area256))+' 目（256 访问）':''].filter(Boolean);
      return <tr key={tier}><th scope="row">{tier==='开发题'?'开发题（难度待定）':tier}</th><td>{valid.length}/{group.length}</td>
        <td>{scores.length?format(scores.reduce((a,b)=>a+b,0)/scores.length):'—'}</td><td>{rate(scores.filter(n=>n===100).length,scores.length)}</td>
        <td>{rate(scores.filter(n=>n>=90).length,scores.length)}</td><td>{rate(hits,decisions)}</td><td>{losses.join(' / ')||'—'}</td></tr>;
    })}</tbody></table></div>;
}
function StateContrast({dimension}:{dimension:SixDimensions[number]}) {
  const paired=dimension.mothers.filter(m=>m.points!==null&&m.conditions.some(c=>c.arm==='snapshot'));
  if(!paired.length)return null;
  const difference=paired.reduce((sum,m)=>sum+m.conditions.find(c=>c.arm==='snapshot')!.points!-m.points!,0)/paired.length;
  return <p>在 {paired.length} 个配对局面中，给定快照减去只给历史的平均分差为 {format(difference)} 分。</p>;
}
export default function GoSixProfile({dimensions,title}:{dimensions:SixDimensions;title:string}){
  return <section aria-label="围棋六维成绩" style={{margin:'18px 0'}}>
    <h3>{title} · 围棋六维成绩</h3>
    <p>各维度满分 100，同一维度内按基础局面等权。点击维度可查看难度、评分标准和每个对照条件。完整覆盖后显示维度成绩。</p>
    {dimensions.map(d=><details key={d.axis} style={{padding:'7px 0',borderBottom:'1px solid #ddd'}}>
      <summary><strong>{d.name}　{format(d.score)}</strong>　{d.measured}/{d.planned} 个局面
        {d.score===null&&d.observed!==null?' · 已测均分 '+format(d.observed):''}</summary>
      <p>{d.rule}</p><TierScores dimension={d}/>
      {d.oppositionLoss&&<p>在可计算损失的 {d.oppositionLoss.count}/{d.planned} 个母局面中，每条应对分支平均比最优防守多损失 {format(d.oppositionLoss.mean)} 枚原白子。各母局面等权。</p>}
      {d.axis==='repair' && <RepairRates dimension={d}/>}
      {d.fieldRepair?.length>0 && <p>自由选点纠错单列观察。{d.fieldRepair.map(r=>r.id+' '+(!r.complete?'证据不足':r.points===null?'无可判纠错机会':format(r.points)+' 分')).join('，')}。模型自己的首手决定是否有纠错机会。</p>}
      {d.axis==='transfer' && <TransferRates dimension={d}/>}
      {d.axis==='state' && <StateContrast dimension={d}/>}
      <ul>{d.mothers.map(m=><li key={m.id}>{m.id} · {m.tier} · {format(m.points)}　{m.conditions.map(c=>{
        const s=c.steps;
        return (arms[c.arm]??c.arm)+' '+format(c.points)+(typeof c.loss==='number'?'（'+format(c.loss)+' 目损）':'')+(c.uncertain?'（引擎分档不一致，未计分）':c.format===false?'（字段缺失或格式无效）':'')+(c.hits!==null?' ('+c.hits+'/'+c.targets+')':'')+
          (s?'〔初答 '+format(s.go_first??null)+'，自主复查 '+format(s.go_review??null)+'，线索后 '+(s.go_feedback!==undefined?format(s.go_feedback):s.go_review===100?'无需提示':'未交付')+'〕':'');
      }).join(' / ')} <small>{m.conditions.map(c=>c.id).filter(Boolean).join(' · ')}</small>
        {m.conditions.filter(c=>c.submission).map(c=><details key={c.id+'-'+c.arm}>
          <summary>{arms[c.arm]??c.arm} · 查看答卷</summary>
          {c.decisions?.filter(x=>x.outside||!c.areaLoss?.length).map(x=><p key={x.phase+x.index}>
            {x.attack?('对 '+x.attack+' 的反击'):({first:'初答',review:'自主复查',feedback:'线索后交付'}[x.phase]+(x.index===1?'续着':'着法'))} · {x.outside?'超出合法候选':('距最优收益 '+format(x.gap)+(c.lossUnit==='points'?' 个整目档（最高记 4）':' 子'))}
          </p>)}
          {c.stateCounts?.map(v=><p key={v.key}>{stateFields[v.key]??v.key} · 漏报 {v.missed} 个，误报 {v.extra} 个</p>)}
          {c.branchLosses?.filter(v=>!c.stateCounts?.some(s=>s.key===v.key)&&!c.openBranches?.some(b=>b.reply===v.key)).map(v=><p key={v.key}>{v.mode?('目标 '+v.key+(v.mode==='keep'?'（沿用范例）':'（须换着）')):v.key==='policy'?'整套观察与应对策略':v.key==='move'?'选着':v.key==='mean'?'期望收益':v.key==='floor'?'最差收益':'分支 '+v.key} · {v.loss===null?'所选着法超出合法范围':'距最优收益 '+format(v.loss)+(c.lossUnit==='areaPoints'?' 目':' 子')}</p>)}
          {c.areaEvidence?.map(line=><p key={line}>{line}</p>)}
          {c.range&&<p>按已确定的分支，这份答卷的可能得分为 {format(c.range.min)} 至 {format(c.range.max)}。整题仍列为未定分。</p>}
          {c.openBranches?.map(b=><p key={b.reply}>{b.reply} 后提交 {b.move} · {b.points===null?'引擎分档不一致':format(b.points)+' 分'}</p>)}
          {c.areaLoss?.length? <p>KataGo 目损 {c.areaLoss.map(x=>x.visits+' 访问 '+format(x.delta)+' 目').join('，')}</p>:null}
          {c.stateJudgment!==undefined&&<p>棋局状态判断{c.stateJudgment===1?'正确':'错误'}</p>}
          <small>题目指纹 {c.scenarioHash}</small>
          <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:320,overflow:'auto'}}>{c.submission}</pre>
        </details>)}</li>)}</ul>
    </details>)}
    <p>基础、进阶、挑战是按局面结构设置的设计难度。旋转、目标切换和复查不会增加独立局面数。六维成绩反映模型在此围棋任务中的表现。</p>
  </section>;
}
