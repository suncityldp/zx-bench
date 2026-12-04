import type { summarizeGo } from '../../../server/src/go/iter17Metrics';

export type GoReadingStudy = { model: string; groups: ReturnType<typeof summarizeGo> };
type Group = GoReadingStudy['groups'][number];
const rate = (n: number, d: number) => d ? (100*n/d).toFixed(1) + '% (' + n + '/' + d + ')' : '— (0/0)';
const mean = (sum: number, n: number) => n ? (sum/n).toFixed(2) + ' 子 (' + n + ' 项)' : '— (0 项)';

export default function GoReadingProfile({ studies }: { studies: GoReadingStudy[] }) {
  const columns = studies.flatMap(s => s.groups.map(group => ({ model:s.model, group })));
  const measures: [string, (g: Group) => string][] = [
    ['已计量局面 / 计划局面', g => g.measured + '/' + g.scheduled],
    ['可解析答卷 / 已计量局面', g => rate(g.parsed, g.measured)],
    ['整题满分 / 已计量局面', g => rate(g.full, g.measured)],
    ['首手最优率', g => rate(g.best, g.parsed)],
    ['首手平均少提目标子数', g => mean(g.loss, g.picks)],
    ['分支收益预测正确率', g => rate(g.exact, g.branches)],
    ['收益预测平均绝对误差', g => mean(g.absoluteError, g.estimates)],
    ['找到对手最强应手', g => rate(g.optimalReply, g.branches)],
    ['整条路线符合题目且合法', g => rate(g.legal, g.branches)],
    ['整条路线双方逐手最优', g => rate(g.optimalLine, g.branches)],
    ['所报收益与所写路线终点一致', g => rate(g.agreement, g.comparable)],
    ['首手与自己的四项估值一致', g => rate(g.coherent, g.ranked)],
  ];
  return <section aria-label="围棋局部推演能力" style={{margin:'16px 0'}}>
    <h3>围棋局部推演能力</h3>
    <p>每个局面给出四个候选首手。收益按对手最佳应对下能保证提取的目标子数计算。三手、五手使用不同局面，各列独立统计。</p>
    <div style={{overflowX:'auto'}}><table style={{width:'100%',textAlign:'left',borderSpacing:'8px'}}>
      <thead><tr><th scope="col">指标</th>{columns.map(c=><th key={c.model+c.group.depth} scope="col">{c.model}<br/>{c.group.depth} 手</th>)}</tr></thead>
      <tbody>{measures.map(([name, show])=><tr key={name}><th scope="row">{name}</th>{columns.map(c=><td key={c.model+c.group.depth}>{show(c.group)}</td>)}</tr>)}</tbody>
    </table></div>
    <p>首手正确率按可解析局面计，分支正确率按这些局面的全部候选计，漏答计错。少提子数只统计有效首手，绝对误差只统计整数估值，越低越好。两项一致率分别要求有完整合法路线和整数估值，或有有效首手和四项整数估值。</p>
    <p>环境错误、未完成计量和参考版本不匹配的局面仅计入计划数。破损答卷若已计量，计入整题满分率的分母。每题的四个分支属于同一个局面。各指标用于解释本次成绩，不另行加权。</p>
  </section>;
}
