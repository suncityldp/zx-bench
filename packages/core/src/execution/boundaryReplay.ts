import { snapshotHash } from '../contracts/pack.js';

export interface BoundaryEvent {
  sequence: number;
  kind: 'model' | 'tool' | 'checkpoint';
  inputHash: string;
  outputHash: string;
  stateBeforeHash: string | null;
  stateAfterHash: string | null;
  schemaHash: string | null;
  artifactHashes: Record<string, string>;
  stopSource: string | null;
  previousHash: string | null;
  eventHash: string;
}
export type BoundaryDraft = Omit<BoundaryEvent, 'sequence' | 'previousHash' | 'eventHash'>;
const digest = (value: string) => /^[a-f0-9]{64}$/.test(value);
export function appendBoundary(events: readonly BoundaryEvent[], draft: BoundaryDraft): BoundaryEvent[] {
  validateBoundaries(events);
  const event = { ...structuredClone(draft), sequence: events.length + 1, previousHash: events.at(-1)?.eventHash ?? null };
  const result = [...events, { ...event, eventHash: snapshotHash(event) }];
  validateBoundaries(result);
  return result;
}
export function validateBoundaries(events: readonly BoundaryEvent[]): void {
  for (const [i, event] of events.entries()) {
    const { eventHash, ...body } = event;
    if (event.sequence !== i + 1 || event.previousHash !== (events[i - 1]?.eventHash ?? null)
      || eventHash !== snapshotHash(body) || !['model', 'tool', 'checkpoint'].includes(event.kind)
      || !digest(event.inputHash) || !digest(event.outputHash)
      || [event.stateBeforeHash, event.stateAfterHash, event.schemaHash].some(h => h !== null && !digest(h))
      || Object.values(event.artifactHashes).some(h => !digest(h))) throw Error(`BOUNDARY_INTEGRITY:${i + 1}`);
    const previous = events[i - 1];
    if (previous?.stateAfterHash && event.stateBeforeHash && previous.stateAfterHash !== event.stateBeforeHash)
      throw Error(`BOUNDARY_STATE_DISCONTINUITY:${i + 1}`);
  }
}

/** Full mocks inspect a recording only. A repair is validated only by a real boundary adapter. */
export async function replayBoundaries(events: readonly BoundaryEvent[], options: {
  fromSequence: number;
  mode: 'trace_inspection' | 'repair_verification';
  adapterKind: 'recorded' | 'real';
  unresolvedDependencies: string[];
  execute: (event: Readonly<BoundaryEvent>) => Promise<BoundaryDraft>;
}) {
  // An awaited adapter must not change the comparison record, verification
  // mode, or callback used by later boundaries through caller-owned objects.
  const frozenEvents = structuredClone(events);
  const { fromSequence, mode, adapterKind, execute } = options;
  const unresolvedDependencies = [...options.unresolvedDependencies];
  validateBoundaries(frozenEvents);
  if (!frozenEvents.length || !Number.isInteger(fromSequence) || fromSequence < 1 || fromSequence > frozenEvents.length)
    throw Error('BOUNDARY_REPLAY_RANGE');
  if (unresolvedDependencies.length) return { status: 'not_replayable', verified: false,
    firstDivergence: null, executed: 0, issues: unresolvedDependencies };
  if (mode === 'repair_verification' && adapterKind !== 'real') throw Error('MOCK_CANNOT_VERIFY_REPAIR');
  let executed = 0;
  for (const event of frozenEvents.slice(fromSequence - 1)) {
    let observed: BoundaryDraft;
    try {
      observed = await execute(structuredClone(event));
    } catch (error) {
      // No output was observed, so an adapter exception cannot establish an
      // output/state divergence or a candidate failure. Keep the failed boundary.
      const failure = { name: error instanceof Error ? error.name : 'NonErrorRejection',
        message: error instanceof Error ? error.message : String(error) };
      return { status: 'execution_failed', verified: false, firstDivergence: null,
        failedAtSequence: event.sequence, executed, attempted: executed + 1,
        adapterFailure: failure, issues: ['ADAPTER_EXECUTION_FAILED'] };
    }
    executed++;
    const { sequence: _, previousHash: __, eventHash: ___, ...expected } = event;
    const fields = Object.keys(expected) as (keyof BoundaryDraft)[];
    const different = fields.filter(key => snapshotHash({ value: expected[key] }) !== snapshotHash({ value: observed[key] }));
    if (different.length) return { status: 'diverged', verified: false, firstDivergence: event.sequence,
      fields: different, executed, issues: [] };
  }
  return { status: mode === 'repair_verification' ? 'repair_verified' : 'trace_inspected',
    verified: mode === 'repair_verification', firstDivergence: null, executed, issues: [] };
}
