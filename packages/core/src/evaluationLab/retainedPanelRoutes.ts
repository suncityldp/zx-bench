/** Retained v6 sources only. This builds bindings; it authorizes no inference or regrading. */
export interface PanelArtifact { path: string; sha256: string }
export interface RetainedPanelManifestRow {
  ordinal: number; originalSourceId: string; candidateSourceId: string; candidateVersion: string;
  motherGroupId: string; nonbasicOriginalUnit: boolean; disposition: string;
  candidateInput: PanelArtifact; originalSourceSnapshot: PanelArtifact;
}
export interface RetainedPanelEntry {
  originalSourceId: string; kind: string; entry: PanelArtifact;
  candidateInput: PanelArtifact; export?: string; key?: string;
  historicalTimeAllowanceMs: number; qualificationReceipt?: PanelArtifact;
}
export interface RetainedPanelCoverageRow {
  originalSourceId: string; candidateVersion: string; candidateInput: PanelArtifact;
  currentSelectedProfiles: { profile: string; state: string }[];
}
export interface RetainedPanelRoute {
  sourceId: string; candidateVersion: string; ordinal: number; motherGroupId: string;
  nonbasicOriginalUnit: boolean; originalPrompt: PanelArtifact; originalScenario: PanelArtifact;
  evaluator: { kind: 'structured_contract_v2' | 'instruction_revision_v1' | 'seven_exact_frozen_helper'; artifact: PanelArtifact; export: string; key: string | null };
  qualification: PanelArtifact | null; responseMilliseconds: number;
  unmeasuredProfiles: string[];
}
const kinds = ['structured_contract_v2', 'instruction_revision_v1', 'seven_exact_frozen_helper'] as const;
const sameArtifact = (a: PanelArtifact, b: PanelArtifact) => a.path === b.path && a.sha256 === b.sha256;

export function retainedPanelRoutes(manifest: RetainedPanelManifestRow[], entries: RetainedPanelEntry[],
  coverage: RetainedPanelCoverageRow[], profiles: string[]) {
  if (new Set(manifest.map(r => r.originalSourceId)).size !== manifest.length
    || new Set(entries.map(r => r.originalSourceId)).size !== entries.length
    || new Set(coverage.map(r => r.originalSourceId)).size !== coverage.length)
    throw Error('Duplicate frozen source binding');
  if (new Set(profiles).size !== profiles.length || profiles.length < 2) throw Error('Explicit unique profile roster required');
  const entryMap = new Map(entries.map(e => [e.originalSourceId, e]));
  const coverageMap = new Map(coverage.map(e => [e.originalSourceId, e]));
  const routes: RetainedPanelRoute[] = [];
  const separate: { sourceId: string; kind: string | null; reason: string }[] = [];
  for (const row of manifest) {
    const entry = entryMap.get(row.originalSourceId), observed = coverageMap.get(row.originalSourceId);
    if (!entry || !observed) throw Error('Missing source execution or coverage binding: ' + row.originalSourceId);
    if (!sameArtifact(row.candidateInput, entry.candidateInput)
      || !sameArtifact(row.candidateInput, observed.candidateInput)
      || observed.candidateVersion !== row.candidateVersion) throw Error('Stale version/input binding: ' + row.originalSourceId);
    if (row.disposition !== 'retain_literal_frozen_source_no_retest' || !kinds.includes(entry.kind as typeof kinds[number])) {
      separate.push({ sourceId: row.originalSourceId, kind: entry.kind,
        reason: 'Keep the dedicated revised-source scope or closed-result reuse route; never send through retained-source grading.' });
      continue;
    }
    const roster = observed.currentSelectedProfiles;
    if (roster.length !== profiles.length || new Set(roster.map(p => p.profile)).size !== profiles.length
      || roster.some(p => !profiles.includes(p.profile))) throw Error('Coverage profile roster mismatch');
    // Saved unknown is an actual prior first, not permission to complete or retry that cell.
    const unmeasuredProfiles = roster.filter(p => p.state === 'no_current_cohort_first_in_bound_index').map(p => p.profile);
    if (!Number.isFinite(entry.historicalTimeAllowanceMs) || entry.historicalTimeAllowanceMs <= 0)
      throw Error('Original source response allowance unavailable');
    const kind = entry.kind as RetainedPanelRoute['evaluator']['kind'];
    const exported = kind === 'seven_exact_frozen_helper' ? 'gradeRevisedSeven'
      : kind === 'instruction_revision_v1' ? 'instructionRevisionEvaluator' : 'structuredContractV2Evaluator';
    if (kind === 'seven_exact_frozen_helper' && !['gateway', 'price', 'inventory'].includes(entry.key ?? ''))
      throw Error('Unapproved seven-helper retained source');
    routes.push({ sourceId: row.originalSourceId, candidateVersion: row.candidateVersion, ordinal: row.ordinal,
      motherGroupId: row.motherGroupId, nonbasicOriginalUnit: row.nonbasicOriginalUnit,
      originalPrompt: row.candidateInput, originalScenario: row.originalSourceSnapshot,
      evaluator: { kind, artifact: entry.entry, export: exported, key: entry.key ?? null },
      qualification: entry.qualificationReceipt ?? null,
      responseMilliseconds: entry.historicalTimeAllowanceMs, unmeasuredProfiles });
  }
  return { routes, separate, retainedSources: routes.length,
    unmeasuredCells: routes.reduce((n, r) => n + r.unmeasuredProfiles.length, 0),
    newDispatchAuthorized: false, oldQualificationReexecuted: false };
}

/** Called before a fresh normal: an exact approved source/profile must still be unmeasured. */
export function requireRetainedPanelCell(route: RetainedPanelRoute, sourceId: string, profile: string,
  scope: { routesSha256: string; pairs: { sourceId: string; profile: string }[] },
  approval: { approved: boolean; scopeSha256: string }, scopeSha256: string, routesSha256: string) {
  if (!approval.approved || approval.scopeSha256 !== scopeSha256 || scope.routesSha256 !== routesSha256)
    throw Error('Exact future scope approval required');
  if (route.sourceId !== sourceId || !route.unmeasuredProfiles.includes(profile)
    || scope.pairs.filter(p => p.sourceId === sourceId && p.profile === profile).length !== 1)
    throw Error('Source/profile absent, previously observed, or duplicated in the approved scope');
}
