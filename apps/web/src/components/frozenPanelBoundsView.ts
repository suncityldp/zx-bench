// Display projection only. It validates bookkeeping shape, never recomputes panel acceptance.
interface SourceBoundsRow { id: string; family: string; nonbasic: boolean; knownTrue: number; knownFalse: number; unknown: number; strictMixed: boolean; supportedMixed: boolean }
export function parseFrozenPanelBoundsView(value: unknown) {
  const r = value as any;
  if (r?.unit !== 'fixed source units / complete mother groups / selected profile cells') throw Error('请选择整卷边界报告 bounds.json');
  const integer = (x: unknown) => { if (!Number.isSafeInteger(x) || (x as number) < 0) throw Error('整卷报告包含无效计数'); return x as number; };
  const nonempty = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0;
  const t = r.targets, c = r.coverage;
  if (!t || !c || !Array.isArray(r.profiles) || r.profiles.length < 2 || !r.profiles.every(nonempty) || new Set(r.profiles).size !== r.profiles.length) throw Error('整卷范围或配置列表缺失');
  const targets = { sources: integer(t.sources), families: integer(t.families), nonbasic: integer(t.nonbasic),
    maxAllFullFamilies: integer(t.maxAllFullFamilies), minMixedNonbasic: integer(t.minMixedNonbasic) };
  if (!targets.sources || !targets.families || targets.families > targets.sources || targets.nonbasic > targets.sources
    || targets.maxAllFullFamilies > targets.families || targets.minMixedNonbasic > targets.nonbasic) throw Error('整卷目标分母无效');
  const coverage = { planned: integer(c.plannedCells), known: integer(c.knownCells), unresolved: integer(c.unresolvedCells),
    savedUnknown: c.savedUnknownCells === undefined ? null : integer(c.savedUnknownCells), unmeasured: c.unmeasuredCells === undefined ? null : integer(c.unmeasuredCells) };
  if (coverage.planned !== targets.sources * r.profiles.length || coverage.known + coverage.unresolved !== coverage.planned
    || (coverage.savedUnknown === null) !== (coverage.unmeasured === null)
    || coverage.savedUnknown !== null && coverage.savedUnknown + coverage.unmeasured! !== coverage.unresolved) throw Error('整卷覆盖计数不一致');
  const range = (x: any, denominator: number, target?: number) => {
    if (!x) throw Error('整卷观察边界缺失');
    const lower = integer(x.lower), upper = integer(x.upper);
    if (integer(x.denominator) !== denominator || lower > upper || upper > denominator) throw Error('整卷上下界或分母无效');
    if (target !== undefined && (integer(x.target) !== target || !['failed', 'satisfied', 'unresolved'].includes(x.status))) throw Error('整卷阈值或观察状态无效');
    return { lower, upper, denominator, target: target ?? null, status: target === undefined ? null : x.status as 'failed' | 'satisfied' | 'unresolved' };
  };
  const full = range(r.allFullFamilies, targets.families, targets.maxAllFullFamilies);
  const strictMixed = range(r.strictMixedNonbasic, targets.nonbasic,
    r.strictMixedNonbasic?.target === undefined ? undefined : targets.minMixedNonbasic);
  // This is a separate quality axis, not an additional 84-source acceptance gate.
  const supportedMixed = range(r.supportedMixedNonbasic, targets.nonbasic);
  const sources: SourceBoundsRow[] = Array.isArray(r.sourceDetails) ? r.sourceDetails.map((s: any) => {
    if (!nonempty(s?.sourceId) || !nonempty(s.familyId) || typeof s.nonbasic !== 'boolean') throw Error('整卷来源身份无效');
    const yes = integer(s.knownTrue), no = integer(s.knownFalse), unknown = integer(s.unknown);
    if (yes + no + unknown !== r.profiles.length || typeof s.strictMixed !== 'boolean' || typeof s.supportedMixed !== 'boolean') throw Error('来源配置计数无效');
    return { id: s.sourceId as string, family: s.familyId as string, nonbasic: s.nonbasic as boolean, knownTrue: yes, knownFalse: no, unknown,
      strictMixed: s.strictMixed as boolean, supportedMixed: s.supportedMixed as boolean };
  }) : [];
  if (sources.length && (sources.length !== targets.sources || new Set(sources.map((s: any) => s.id)).size !== targets.sources
    || new Set(sources.map((s: any) => s.family)).size !== targets.families || sources.filter((s: any) => s.nonbasic).length !== targets.nonbasic
    || sources.reduce((n: number, s: any) => n + s.knownTrue + s.knownFalse, 0) !== coverage.known)) throw Error('来源明细与整卷范围不一致');
  return { profiles: r.profiles as string[], targets, coverage, full, strictMixed, supportedMixed, sources,
    formalAcceptance: 'not_certified' as const, // A supplied satisfied observation is never promoted to formal acceptance.
    scope: typeof r.scope === 'string' ? r.scope : '仅为所选文件的观察边界；来源身份与独立确认以原收据为准。' };
}
