export interface FreeboardRow {id:string;axes:Record<string,number>;observed?:boolean}
export interface FreeboardStudy {model:string;rows:FreeboardRow[];planned:number}
const stages=[
  ['selection','自由选点'],['prediction','预判反击'],['planning','原定续着'],['followup','反馈后续着'],
] as const;
export default function FreeboardResults({study}:{study:FreeboardStudy}){
  const measured=study.rows.filter(r=>r.axes.go_full_evidence===1);
  const corrected=study.rows.filter(r=>typeof r.axes.go_correction==='number');
  return <section aria-label="自由选点评分">
    <h3>{study.model} · 自由选点</h3>
    <p>四项均有有效证据 {measured.length}/{study.planned} 个母局面，整题满分 {measured.filter(r=>stages.every(([k])=>r.axes['go_'+k]===100)).length}/{measured.length||'—'}。
      可判分的纠错机会 {corrected.length} 次，其中改到等价好手 {corrected.filter(r=>r.axes.go_correction===100).length} 次。</p>
    <table style={{borderSpacing:'12px 4px',textAlign:'left'}}><thead><tr><th>局面</th><th>四项平均目损范围</th>{stages.map(([k,label])=><th key={k}>{label}</th>)}</tr></thead>
      <tbody>{study.rows.map(r=><tr key={r.id}><td>{r.id}</td><td>{r.axes.loss_low!==undefined?r.axes.loss_low.toFixed(2)+'～'+r.axes.loss_high.toFixed(2)+' 目':'—'}</td>{stages.map(([k])=>{
        const loss=r.axes['loss_'+k],points=r.axes['go_'+k];
        return <td key={k}>{typeof loss==='number'?loss.toFixed(2)+' 目':points===0?'非法着手':'—'}{typeof points==='number'?' · '+points+' 分'+(r.axes['cross_'+k]?'（跨档均分）':''):typeof loss==='number'?' · 分档待定':''}</td>;
      })}</tr>)}</tbody>
      <tfoot><tr><th colSpan={2}>平均目损（越低越好）</th>{stages.map(([k])=>{
        const losses=study.rows.flatMap(r=>typeof r.axes['loss_'+k]==='number'&&typeof r.axes['go_'+k]==='number'?[r.axes['loss_'+k]]:[]);
        return <td key={k}>{losses.length?(losses.reduce((s,v)=>s+v,0)/losses.length).toFixed(2)+' 目':'—'}</td>;
      })}</tr><tr><th colSpan={2}>各项满分 / 有效局面</th>{stages.map(([k])=>{
        const valid=study.rows.filter(r=>typeof r.axes['loss_'+k]==='number'&&typeof r.axes['go_'+k]==='number');
        return <td key={k}>{valid.length?valid.filter(r=>r.axes['go_'+k]===100).length+'/'+valid.length:'—'}</td>;
      })}</tr></tfoot></table>
    <p>表中目损采用 256 次访问估计，按独立局面等权平均，保留 3 目以上的实际差距。96 和 256 次访问均在 1 目以内得 100 分，均达 3 目失分得 0 分，两档均在中间得 50 分。按题目冻结的口径，跨档标为待定或取两档均分。目损范围由两档搜索给出。各模型依自己的首手进入后续分支。</p>
  </section>;
}
