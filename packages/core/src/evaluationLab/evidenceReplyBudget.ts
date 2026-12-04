/** Prospective text-evidence protocol. No HTTP, grading, extra replies or historical migration. */
export interface EvidenceReplyBudget {
  version: 'evidence-reserved-final-v1';
  maximumReplies: number;
  publicNotice: string;
}

export function evidenceReplyBudget(maximumReplies: number): EvidenceReplyBudget {
  if (!Number.isSafeInteger(maximumReplies) || maximumReplies < 2) throw Error('At least two finite replies required');
  return {
    version: 'evidence-reserved-final-v1', maximumReplies,
    publicNotice: `本任务总共最多${maximumReplies}轮助手回复，其中前${maximumReplies - 1}轮可调用资料工具；最后一轮只提交自然语言答案，不能再调用工具。可以提前作答。该安排不增加总轮次或总时限。`,
  };
}

/** Use only after this notice and policy have been frozen in a new source's initial user message.
 * Preserves the provider's own message/reasoning fields and thinking/output controls verbatim.
 * This changes the last reply's tool permission, so it is NOT comparable to an old eight-tool-reply run.
 */
export function prepareEvidenceReply<T extends { messages: any[]; tools?: unknown[]; tool_choice?: unknown }>(
  wire: T, policy: EvidenceReplyBudget, replyNumber: number,
): { wire: T; phase: 'research_or_answer' | 'answer_only'; toolsAllowed: boolean; replyNumber: number; policyVersion: string } {
  const canonical = evidenceReplyBudget(policy.maximumReplies);
  if (policy.version !== canonical.version || policy.publicNotice !== canonical.publicNotice) throw Error('Frozen public policy required');
  if (!Number.isSafeInteger(replyNumber) || replyNumber < 1 || replyNumber > policy.maximumReplies) throw Error('Reply budget exhausted or invalid');
  // A late reminder in a tool result or an assistant message is not prior disclosure.
  const initialUser = wire.messages.find(x => x?.role === 'user');
  if (typeof initialUser?.content !== 'string' || !initialUser.content.includes(policy.publicNotice)) throw Error('Policy missing from initial public user input');
  const body = structuredClone(wire), toolsAllowed = replyNumber < policy.maximumReplies;
  if (!toolsAllowed) {
    body.tool_choice = 'none';
    body.messages.push({ role: 'user', content: '这是预算内的最后一轮回复。请根据已经取得的材料提交答案；本轮不再调用工具。' });
  }
  return { wire: body, phase: toolsAllowed ? 'research_or_answer' : 'answer_only', toolsAllowed, replyNumber, policyVersion: policy.version };
}

/** Run before executing returned tools. A violated provider protocol is not a scored business failure. */
export function assertEvidenceReplyToolPermission(prepared: { toolsAllowed: boolean }, message: { tool_calls?: unknown[] }) {
  if (!prepared.toolsAllowed && message.tool_calls?.length) throw Error('PROVIDER_RETURNED_TOOL_CALLS_IN_ANSWER_ONLY_REPLY');
}
