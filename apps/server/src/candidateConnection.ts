// A connection refusal is an endpoint failure, not a timeout or an HTTP response.
export const CANDIDATE_CONNECTION_REFUSED = 'CANDIDATE_CONNECTION_REFUSED';
const legacyRefusal = /^Model request failed: fetch failed \(ECONNREFUSED: connect ECONNREFUSED [^\r\n]+\)$/;

export function isCandidateConnectionRefused(error: unknown): boolean {
  if (!(error instanceof Error) || !error.message.startsWith('Model request failed: ')) return false;
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const cause = current as { code?: string; cause?: unknown; errors?: {code?:string}[] };
    if (Array.isArray(cause.errors) && cause.errors.length) {
      return cause.errors.every(e => e?.code === 'ECONNREFUSED');
    }
    if (cause.code === 'ECONNREFUSED') return true;
    current = cause.cause;
  }
  return false;
}
export function isCapturedCandidateRefusal(message: unknown): boolean {
  return typeof message === 'string' && legacyRefusal.test(message);
}

type SavedCandidateAttempt = {
  scenarioId: string; environmentError?: boolean | null; graderVersion?: string | null;
  modelOutput?: string | null; reasoningContent?: string | null; outputMetadata?: string | null;
};

/** Only reopen IDs with no answer, reasoning, grade or other kind of attempt. */
export function recoverableCandidateRefusalIds(rows: readonly SavedCandidateAttempt[]): Set<string> {
  const eligible = new Set<string>();
  const protectedIds = new Set<string>();
  for (const row of rows) {
    let refusal = false;
    if (row.environmentError && row.graderVersion === 'n/a' &&
        !row.modelOutput?.trim() && !row.reasoningContent?.trim() && row.outputMetadata) {
      try {
        const meta = JSON.parse(row.outputMetadata);
        refusal = meta.hadPartialOutput === false && meta.finishReason === 'error' &&
          meta.outputTokens === 0 && isCapturedCandidateRefusal(meta.error);
      } catch { /* Unknown rows are protected. */ }
    }
    (refusal ? eligible : protectedIds).add(row.scenarioId);
  }
  for (const id of protectedIds) eligible.delete(id);
  return eligible;
}

// Historical evidence is diagnostic only; it does not authorize a retry.
export function hasRecordedCandidateRefusal(row: {
  environmentError?: boolean | null; outputMetadata?: string | null; evidence?: string | null;
}): boolean {
  if (!row.environmentError) return false;
  try {
    if (row.outputMetadata && isCapturedCandidateRefusal(JSON.parse(row.outputMetadata)?.error)) return true;
  } catch { /* Try the independently stored evidence. */ }
  try {
    const evidence: unknown = row.evidence ? JSON.parse(row.evidence) : null;
    return Array.isArray(evidence) && evidence.some(entry => typeof entry === 'string'
      && entry.startsWith('Evaluation failed: ') && isCapturedCandidateRefusal(entry.slice('Evaluation failed: '.length)));
  } catch { return false; }
}
