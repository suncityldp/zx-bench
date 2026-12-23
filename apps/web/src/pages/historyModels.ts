import type { RunOverview } from '@zxbench/types'

export type Review = {
  model: string; current: number; reuse: number; coverage: number; general: number; office: number
  before: number; post: number; judge: string; applied: number; corrections: number
  after?: { general: number; office: number; dimensions: Record<string, number>; composite: { averageScore: number }; unmeasured: number }
}
export type HistoryRun = RunOverview & { source?: string; batch?: string; detail?: string; review?: Review; live?: boolean }

export function combineHistory(archived: HistoryRun[], current: RunOverview[]) {
  const runs = new Map(archived.map(run => [run.id, run]))
  for (const run of current) {
    const saved = runs.get(run.id)
    runs.set(run.id, { ...saved, ...run, summary: run.summary ?? saved?.summary, live: true })
  }
  return [...runs.values()]
}

export function modelGroups(runs: HistoryRun[]) {
  const groups = new Map<string, HistoryRun[]>()
  for (const run of runs) {
    // Keep distinct model IDs, quantizations and aliases separate. The spelling of a model ID can matter.
    const key = run.modelConfig?.name?.trim() || run.id
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(run)
  }
  return Array.from(groups, ([key, items]) => {
    items.sort((a,b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    const reviewed = items.find(r => r.review?.after)
    const completed = items.filter(r => r.status === 'completed' && r.summary?.averageScore != null)
    const bestCoverage = Math.max(...completed.map(r => r.summary?.completedScenarios ?? 0))
    const main = reviewed ?? completed.find(r => (r.summary?.completedScenarios ?? 0) === bestCoverage) ?? items[0]
    const active = items.find(r => r.live && ['running','pending'].includes(r.status))
    const score = main.review?.after?.composite.averageScore ?? main.summary?.averageScore ?? null
    const title = items.find(r => r.review)?.review?.model || key
    return { key, title, main, items, active, score, latest: items[0], speed: main.summary?.avgTokensPerSecond }
  }).sort((a,b) => Date.parse(b.latest.createdAt) - Date.parse(a.latest.createdAt))
}
