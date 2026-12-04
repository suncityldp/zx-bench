/** Whole-panel bookkeeping only. Never grades an answer or infers a business error from a score. */
export interface FrozenPanelIdentity { version: string; inputSha256: string }
export interface FrozenPanelSource {
  id: string; familyId: string; nonbasic: boolean; identity: FrozenPanelIdentity;
}
export interface FrozenPanelCell {
  sourceId: string; profile: string; identity: FrozenPanelIdentity;
  state: 'measured' | 'unknown' | 'unmeasured'; full: boolean | null;
  normalEvidence: string | null;
}
export interface FrozenPanelContrast {
  sourceId: string; left: string; right: string;
  /** Existing substantive-error adjudication, not a new inference from score/strictPass. */
  substantive: boolean | null; evidence: string | null;
}
export interface FrozenPanelBoundsInput {
  sources: FrozenPanelSource[]; profiles: string[]; cells: FrozenPanelCell[];
  contrasts: FrozenPanelContrast[];
  targets: { sources: number; families: number; nonbasic: number; maxAllFullFamilies: number; minMixedNonbasic: number };
}
const same = (a: FrozenPanelIdentity, b: FrozenPanelIdentity) =>
  a.version === b.version && a.inputSha256 === b.inputSha256;
const present = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0;
const status = (lower: number, upper: number, threshold: number, direction: 'atMost' | 'atLeast') =>
  direction === 'atMost' ? lower > threshold ? 'failed' : upper <= threshold ? 'satisfied' : 'unresolved'
    : upper < threshold ? 'failed' : lower >= threshold ? 'satisfied' : 'unresolved';

export function frozenPanelBounds(input: FrozenPanelBoundsInput) {
  const { sources, profiles, cells, contrasts, targets } = input;
  if (profiles.length < 2 || new Set(profiles).size !== profiles.length || profiles.some(x => !present(x)))
    throw Error('At least two unique selected profiles required');
  const sourceMap = new Map(sources.map(s => [s.id, s]));
  if (sourceMap.size !== sources.length || sources.some(s => !present(s.id) || !present(s.familyId)
      || !present(s.identity.version) || !present(s.identity.inputSha256))) throw Error('Unique, identified source units required');
  const families = new Map<string, FrozenPanelSource[]>();
  for (const s of sources) families.set(s.familyId, [...(families.get(s.familyId) ?? []), s]);
  if (sources.length !== targets.sources || families.size !== targets.families
      || sources.filter(s => s.nonbasic).length !== targets.nonbasic) throw Error('Frozen denominator mismatch');
  if (![targets.sources, targets.families, targets.nonbasic, targets.maxAllFullFamilies, targets.minMixedNonbasic]
    .every(x => Number.isInteger(x) && x >= 0) || targets.maxAllFullFamilies > targets.families
    || targets.minMixedNonbasic > targets.nonbasic) throw Error('Invalid frozen targets');
  const byCell = new Map<string, FrozenPanelCell>();
  const key = (id: string, profile: string) => JSON.stringify([id, profile]);
  for (const c of cells) {
    if (!sourceMap.has(c.sourceId) || !profiles.includes(c.profile)) throw Error('Unplanned source/profile cell');
    const k = key(c.sourceId, c.profile);
    if (byCell.has(k)) throw Error('Duplicate source/profile observation; choose a frozen run, never the best score');
    byCell.set(k, c);
  }
  const verdict = (s: FrozenPanelSource, profile: string): boolean | null => {
    const c = byCell.get(key(s.id, profile));
    return c?.state === 'measured' && typeof c.full === 'boolean' && present(c.normalEvidence)
      && same(c.identity, s.identity) ? c.full : null;
  };
  const contrastMap = new Map<string, FrozenPanelContrast[]>();
  const seenContrasts = new Set<string>();
  for (const c of contrasts) {
    if (!sourceMap.has(c.sourceId) || !profiles.includes(c.left) || !profiles.includes(c.right)
        || c.left === c.right) throw Error('Unplanned contrast');
    const k = JSON.stringify([c.sourceId, ...[c.left, c.right].sort()]);
    if (seenContrasts.has(k)) throw Error('Duplicate unordered profile contrast');
    seenContrasts.add(k);
    contrastMap.set(c.sourceId, [...(contrastMap.get(c.sourceId) ?? []), c]);
  }
  const sourceDetails = sources.map(s => {
    const values = profiles.map(p => verdict(s, p));
    const knownTrue = values.filter(x => x === true).length;
    const knownFalse = values.filter(x => x === false).length;
    const unknown = values.filter(x => x === null).length;
    const strictMixed = knownTrue > 0 && knownFalse > 0;
    const strictMixedPossible = strictMixed || unknown > 0;
    const cs = contrastMap.get(s.id) ?? [];
    const corresponding = cs.filter(c => {
      const a = verdict(s, c.left), b = verdict(s, c.right);
      return a !== null && b !== null && a !== b;
    });
    const supportedMixed = strictMixed && corresponding.some(c => c.substantive === true && present(c.evidence));
    // A negative classification is exhaustive only when every possible true/false pair is known and covered.
    const pairCount = knownTrue * knownFalse;
    const fullyClassifiedNoCore = unknown === 0 && strictMixed && corresponding.length === pairCount
      && corresponding.every(c => c.substantive === false && present(c.evidence));
    const supportedMixedPossible = strictMixedPossible && !fullyClassifiedNoCore;
    return { sourceId: s.id, familyId: s.familyId, nonbasic: s.nonbasic,
      knownTrue, knownFalse, unknown, strictMixed, strictMixedPossible,
      supportedMixed, supportedMixedPossible, knownSubstantiveContrast: cs.some(c => c.substantive === true
        && present(c.evidence) && verdict(s, c.left) !== null && verdict(s, c.right) !== null) };
  });
  const bySource = new Map(sourceDetails.map(s => [s.sourceId, s]));
  const familyDetails = [...families].map(([familyId, members]) => {
    const ds = members.map(s => bySource.get(s.id)!);
    const allFull = ds.every(s => s.unknown === 0 && s.knownFalse === 0);
    const knownNotAllFull = ds.some(s => s.knownFalse > 0);
    return { familyId, sourceIds: members.map(s => s.id),
      status: allFull ? 'known_all_full' : knownNotAllFull ? 'known_not_all_full' : 'unresolved' };
  });
  const allFullLower = familyDetails.filter(f => f.status === 'known_all_full').length;
  const allFullUpper = familyDetails.filter(f => f.status !== 'known_not_all_full').length;
  const nonbasic = sourceDetails.filter(s => s.nonbasic);
  const strictLower = nonbasic.filter(s => s.strictMixed).length;
  const strictUpper = nonbasic.filter(s => s.strictMixedPossible).length;
  const mixedLower = nonbasic.filter(s => s.supportedMixed).length;
  const mixedUpper = nonbasic.filter(s => s.supportedMixedPossible).length;
  let savedUnknownCells = 0, unmeasuredCells = 0;
  for (const s of sources) for (const profile of profiles) if (verdict(s, profile) === null) {
    const c = byCell.get(key(s.id, profile));
    if (c && c.state !== 'unmeasured') savedUnknownCells++;
    else unmeasuredCells++;
  }
  return {
    unit: 'fixed source units / complete mother groups / selected profile cells', targets, profiles,
    coverage: { plannedCells: sources.length * profiles.length,
      knownCells: sourceDetails.reduce((n, s) => n + s.knownTrue + s.knownFalse, 0),
      savedUnknownCells, unmeasuredCells,
      unresolvedCells: sourceDetails.reduce((n, s) => n + s.unknown, 0) },
    allFullFamilies: { lower: allFullLower, upper: allFullUpper, denominator: families.size,
      target: targets.maxAllFullFamilies, status: status(allFullLower, allFullUpper, targets.maxAllFullFamilies, 'atMost') },
    strictMixedNonbasic: { lower: strictLower, upper: strictUpper, denominator: targets.nonbasic,
      target: targets.minMixedNonbasic, status: status(strictLower, strictUpper, targets.minMixedNonbasic, 'atLeast'),
      note: 'Original success/failure mixture criterion; not automatic substantive business error evidence or whole-panel certification.' },
    supportedMixedNonbasic: { lower: mixedLower, upper: mixedUpper, denominator: targets.nonbasic,
      target: null, status: null, separateFromOriginalMixedTarget: true,
      note: 'Substantive-error evidence quality axis only; no additional source-count acceptance gate.' },
    sourcesWithRecordedSubstantiveContrast: sourceDetails.filter(s => s.knownSubstantiveContrast).length,
    familiesWithRecordedSubstantiveContrast: new Set(sourceDetails.filter(s => s.knownSubstantiveContrast).map(s => s.familyId)).size,
    sourceDetails, familyDetails,
    scope: 'Bounds on the supplied identified observations only. This function does not certify panel adoption, a prospective protocol, independent confirmation, retained coverage, statistics or whole-project acceptance.',
  };
}
