import { describe, expect, it } from 'vitest';
import { selectLatestResultsByKey, selectLatestScenarioResults } from './resultSelection.js';

describe('selectLatestScenarioResults', () => {
  it('uses the latest completed retry even when its score is lower', () => {
    const rows = [
      { id: 'old', scenarioId: 'Q-1', totalScore: 96, finishedAt: new Date('2026-09-08T10:00:00Z') },
      { id: 'new', scenarioId: 'Q-1', totalScore: 42, finishedAt: new Date('2026-09-08T11:00:00Z') },
    ];

    expect(selectLatestScenarioResults(rows)).toEqual([rows[1]]);
  });

  it('does not revive an older success when the latest retry is an environment error', () => {
    const rows = [
      { id: 'old', scenarioId: 'Q-1', totalScore: 80, environmentError: false, finishedAt: '2026-09-08T10:00:00Z' },
      { id: 'new', scenarioId: 'Q-1', totalScore: 0, environmentError: true, finishedAt: '2026-09-08T11:00:00Z' },
    ];

    expect(selectLatestScenarioResults(rows)).toEqual([rows[1]]);
  });

  it('selects independently per scenario and is stable on timestamp ties', () => {
    const rows = [
      { id: 'a', scenarioId: 'Q-1', totalScore: 10, startedAt: '2026-09-08T09:00:00Z', finishedAt: '2026-09-08T10:00:00Z' },
      { id: 'b', scenarioId: 'Q-2', totalScore: 20, startedAt: '2026-09-08T09:00:00Z', finishedAt: '2026-09-08T10:00:00Z' },
      { id: 'c', scenarioId: 'Q-1', totalScore: 30, startedAt: '2026-09-08T09:30:00Z', finishedAt: '2026-09-08T10:00:00Z' },
    ];

    expect(selectLatestScenarioResults(rows).map((row) => row.id)).toEqual(['c', 'b']);
  });

  it('can select the latest attempt independently within each run', () => {
    const rows = [
      { runId: 'R-1', scenarioId: 'Q-1', totalScore: 90, finishedAt: '2026-09-08T10:00:00Z' },
      { runId: 'R-1', scenarioId: 'Q-1', totalScore: 40, finishedAt: '2026-09-08T11:00:00Z' },
      { runId: 'R-2', scenarioId: 'Q-1', totalScore: 70, finishedAt: '2026-09-08T12:00:00Z' },
    ];

    expect(selectLatestResultsByKey(rows, (row) => `${row.runId}:${row.scenarioId}`).map((row) => row.totalScore)).toEqual([40, 70]);
  });
});

describe('latest-result ordering properties', () => {
  const finish = ['invalid-date', '2026-09-08T10:00:00Z', '2026-09-08T11:00:00Z'];
  const start = [undefined, '2026-09-08T08:00:00Z', '2026-09-08T09:00:00Z'];
  const orders = finish.flatMap((finishedAt, f) => start.map((startedAt, s) => ({
    finishedAt, startedAt, rank: f * start.length + s,
  })));

  it('selects the same maximum on all 729 timestamp triples and every partition', () => {
    for (const a of orders) for (const b of orders) for (const c of orders) {
      const rows = [a, b, c].map((order, i) => ({
        ...order, id: String(i), scenarioId: 'Q', totalScore: 100 - i * 50, environmentError: i === 2,
      }));
      const compare = (left: typeof rows[number], right: typeof rows[number]) =>
        (left.rank * rows.length + Number(left.id)) - (right.rank * rows.length + Number(right.id));
      const expected = [...rows].sort(compare).at(-1);
      expect(selectLatestScenarioResults(rows), JSON.stringify(rows)).toEqual([expected]);
      expect(selectLatestScenarioResults([...rows].reverse())).toEqual([expected]);
      for (let cut = 0; cut <= rows.length; cut++) {
        const left = selectLatestScenarioResults(rows.slice(0, cut));
        const right = selectLatestScenarioResults(rows.slice(cut));
        expect(selectLatestScenarioResults([...left, ...right])).toEqual([expected]);
      }
      expect(selectLatestScenarioResults(selectLatestScenarioResults(rows))).toEqual([expected]);
    }
  });

  it('breaks a locale-equivalent ID tie even when both dates are missing or invalid', () => {
    const legacy = { scenarioId: 'Q', finishedAt: 'invalid', totalScore: 0 };
    const rows = [{ ...legacy, id: '\u00e9' }, { ...legacy, id: 'e\u0301', totalScore: 100 }];
    expect(rows[0].id.localeCompare(rows[1].id)).toBe(0);
    expect(selectLatestScenarioResults(rows)).toEqual([rows[0]]);
    expect(selectLatestScenarioResults([...rows].reverse())).toEqual([rows[0]]);
  });

  it('keeps an appended result for another run from replacing the same question', () => {
    for (const order of orders) {
      const rows = ['live', 'archive', 'other'].map((runId, id) => ({
        ...order, runId, id: String(id), scenarioId: 'Q', totalScore: 2 - id,
      }));
      const key = (row: typeof rows[number]) => JSON.stringify([row.runId, row.scenarioId]);
      expect(selectLatestResultsByKey(rows, key)).toEqual(rows);
    }
  });
});
