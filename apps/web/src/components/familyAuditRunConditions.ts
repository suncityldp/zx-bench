// Whitelisted metadata only. Never project answers, reasoning, raw requests or arbitrary detail objects.
const object = (v: unknown): Record<string, any> => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, any> : {};
const text = (v: unknown): string | null => typeof v === 'string' && v.trim() ? v : null;
const hash = (v: unknown): string | null => typeof v === 'string' && /^[a-f0-9]{64}$/i.test(v) ? v : null;
function thinking(details: Record<string, any>) {
  const wire = object(details.actualThinkingWire ?? details.actualThinkingRequest ?? details.thinkingWire);
  const template = object(wire.chat_template_kwargs), mode = object(wire.thinking).type;
  const enabled = typeof wire.enable_thinking === 'boolean' ? wire.enable_thinking : typeof template.enable_thinking === 'boolean' ? template.enable_thinking : mode === 'enabled' ? true : mode === 'disabled' ? false : null;
  const budgets = [...new Set([wire.thinking_budget, wire.thinking_budget_tokens, wire.reasoning_budget_tokens]
    .filter((v): v is number => Number.isSafeInteger(v) && v > 0))];
  const effort = ['none','minimal','low','medium','high','xhigh','max','ultra'].includes(wire.reasoning_effort) ? wire.reasoning_effort as string : null;
  const preserve = typeof wire.preserve_thinking === 'boolean' ? wire.preserve_thinking : typeof template.preserve_thinking === 'boolean' ? template.preserve_thinking : null;
  return { enabled, requestedBudgets: budgets, effort, preserveRequested: preserve };
}
export function projectAuditRunConditions(report: Record<string, any>) {
  const unmatched = new Set((Array.isArray(report.unmatchedRuns) ? report.unmatchedRuns : []).map((r: any) => r?.runId ?? r?.id));
  const seen = new Set<string>();
  return (Array.isArray(report.rawRuns) ? report.rawRuns : []).flatMap((value: unknown) => {
    const r = object(value), id = text(r.id), model = text(r.modelId);
    if (!id || !model || ![report.plan?.left,report.plan?.right].includes(model)) return [];
    if (seen.has(id)) throw Error('执行条件含重复运行ID，不能静默合并'); seen.add(id);
    const c = object(r.conditions), configuration = object(r.configuration), cost = object(r.cost);
    return [{ id, model, question: text(r.questionId), version: text(r.questionVersion),
      executionClass: ['local','cloud'].includes(configuration.executionClass) ? configuration.executionClass as string : null,
      modelVersion: text(r.modelVersion), configurationId: text(configuration.id),
      repetition: Number.isSafeInteger(r.repetition) && r.repetition >= 0 ? r.repetition as number : null,
      thinking: thinking(object(c.details)), elapsedMs: typeof r.elapsedMs === 'number' && Number.isFinite(r.elapsedMs) && r.elapsedMs >= 0 ? r.elapsedMs : null,
      cost: typeof cost.amount === 'number' && Number.isFinite(cost.amount) && cost.amount >= 0 && typeof cost.currency === 'string' && /^[A-Z]{3}$/.test(cost.currency)
        ? { amount: cost.amount as number, currency: cost.currency as string } : null,
      promptHash: hash(c.promptHash), budgetHash: hash(c.budgetHash), toolsHash: hash(c.toolsHash), environmentHash: hash(c.environmentHash), samplingHash: hash(c.samplingHash),
      evidence: text(configuration.evidence), unmatched: unmatched.has(id) }];
  });
}
