import { OFFICE_COMPOSITE_URL, OFFICE_COMPOSITE_VERSION } from '@zxbench/types';
import { useEffect, useState } from 'react';

type Scope = 'latest' | 'best' | 'office-composite-v1';
interface Snapshot {
  rows: unknown[];
  excludedRunCount: number;
  received: number;
}

// Computing a full leaderboard can take longer than a polling interval. Readers
// of the same scoring scope share one request, including across route changes.
const refreshMs = 30_000;
const snapshots = new Map<Scope, Snapshot>();
const pending = new Map<Scope, Promise<Snapshot>>();

function readScores(scope: Scope) {
  const current = pending.get(scope);
  if (current) return current;
  const url = scope === 'office-composite-v1' ? OFFICE_COMPOSITE_URL : '/api/leaderboard?scope=' + scope;
  const request = fetch(url).then(async response => {
    const result = await response.json();
    if (!response.ok || !result.success || !Array.isArray(result.data) || (scope === 'office-composite-v1' && result.scoring !== OFFICE_COMPOSITE_VERSION)) throw new Error('Leaderboard unavailable');
    const snapshot = { rows: result.data, excludedRunCount: result.excludedRuns?.length ?? 0, received: Date.now() };
    snapshots.set(scope, snapshot);
    return snapshot;
  }).finally(() => pending.delete(scope));
  pending.set(scope, request);
  return request;
}

export function useLeaderboard<T>(scope: Scope) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ scope: Scope; snapshot?: Snapshot; error?: boolean }>(() => {
    const saved = snapshots.get(scope);
    return { scope, snapshot: saved && Date.now() - saved.received < refreshMs ? saved : undefined };
  });

  useEffect(() => {
    let disposed = false;
    let timer: number;
    let waiting = false;
    async function refresh() {
      window.clearTimeout(timer);
      if (document.hidden || waiting) return;
      waiting = true;
      const previous = snapshots.get(scope);
      try {
        const snapshot = previous && Date.now() - previous.received < refreshMs ? previous : await readScores(scope);
        if (disposed) return;
        setState(old => old.snapshot === snapshot ? old : { scope, snapshot });
        timer = window.setTimeout(refresh, Math.max(1, refreshMs - (Date.now() - snapshot.received)));
      } catch {
        if (disposed) return;
        setState(old => old.scope === scope && old.snapshot ? old : { scope, error: true });
        timer = window.setTimeout(refresh, refreshMs);
      } finally {
        waiting = false;
      }
    }
    void refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [scope, revision]);

  const snapshot = state.scope === scope ? state.snapshot : undefined;
  const error = state.scope === scope && state.error;
  return {
    data: (snapshot?.rows ?? []) as T[],
    excludedRunCount: snapshot?.excludedRunCount ?? 0,
    loading: !snapshot && !error,
    error,
    retry: () => {
      setState({ scope });
      setRevision(value => value + 1);
    },
  };
}
