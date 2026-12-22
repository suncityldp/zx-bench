import { expect, it } from 'vitest'
import { combineHistory, modelGroups, type HistoryRun } from './historyModels'

function run(id:string, name:string, count:number, score:number) {
  return {id,createdAt:'2026-01-0'+id,status:'completed',modelConfig:{name},
    summary:{completedScenarios:count,averageScore:score}} as HistoryRun
}

it('merges live IDs, keeps distinct aliases and never promotes a small retry over a full run',()=>{
  const full=run('1','Model',100,71)
  const small=run('2','Model',1,100)
  const all=combineHistory([full,small],[small,run('3','model',50,55)])
  const groups=modelGroups(all)
  expect(groups).toHaveLength(2)
  expect(groups[1].items).toHaveLength(2)
  expect(groups[1].score).toBe(71)
  const reviewed={...full,review:{after:{composite:{averageScore:73}}}} as HistoryRun
  expect(modelGroups(combineHistory([reviewed],[full,small]))[0].score).toBe(73)
})
