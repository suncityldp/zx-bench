export interface CommunicationPatternCheck {
  id: string;
  acceptAny: string[];
  rejectAny?: string[];
  critical?: boolean;
}

/** Explicit prospective contract predicates, not a general semantic judge. */
export function compileCommunicationPatterns(value: unknown) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw Error('COMMUNICATION_CHECKS_NOT_ARRAY');
  const ids = new Set<string>();
  return value.map((item: CommunicationPatternCheck) => {
    if (!item || typeof item.id !== 'string' || !item.id.trim() || ids.has(item.id)
      || (item.critical !== undefined && typeof item.critical !== 'boolean')) throw Error('COMMUNICATION_CHECK_ID_OR_CRITICAL_INVALID');
    ids.add(item.id);
    const compile = (patterns: unknown, required: boolean) => {
      if (!Array.isArray(patterns) || required && patterns.length === 0
        || patterns.some(p => typeof p !== 'string' || !p.trim())) throw Error('COMMUNICATION_PATTERNS_INVALID');
      return patterns.map(p => new RegExp(p, 'iu'));
    };
    return {id:item.id, critical:item.critical === true,
      accept:compile(item.acceptAny,true), reject:compile(item.rejectAny ?? [],false)};
  });
}

export function checkCommunicationPatterns(text: string, checks: ReturnType<typeof compileCommunicationPatterns>) {
  const normalized = text.normalize('NFKC').replace(/[\s*`]/g,'');
  return checks.map(check => {
    const accepted = check.accept.some(pattern => pattern.test(normalized));
    const contradicted = check.reject.some(pattern => pattern.test(normalized));
    return {id:check.id, critical:check.critical, accepted, contradicted, passed:accepted && !contradicted};
  });
}
