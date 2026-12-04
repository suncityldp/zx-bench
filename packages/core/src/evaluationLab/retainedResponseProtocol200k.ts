/** Prospective 40-minute/200k condition. The historical 98k constructor remains unchanged. */
import { retainedSingleResponseRequest as historicalRequest, type RetainedProfile } from './retainedResponseProtocol.js';
export { retainedProfiles, claimRetainedRequest, retainedGenerationReady, type RetainedProfile } from './retainedResponseProtocol.js';

export const independentThinkingBudgetTokens = 200000;
export const modelResponseMilliseconds = 2400000;

export function retainedSingleResponseRequest(profile: RetainedProfile, messages: unknown[]) {
  const wire = historicalRequest(profile, messages);
  if (profile === 'qwen') wire.thinking_budget = independentThinkingBudgetTokens;
  if (profile === 'qwen36_35b') {
    wire.thinking_budget_tokens = independentThinkingBudgetTokens;
    wire.reasoning_budget_tokens = independentThinkingBudgetTokens;
  }
  // DeepSeek exposes enabled/max here; do not invent a numeric budget field.
  return wire;
}
