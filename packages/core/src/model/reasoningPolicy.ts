import type { EvalRunConfig, ModelConfig } from '@zxbench/types';

export function assertNextInferenceProtocol(config: EvalRunConfig): void {
  if (config.inferenceProtocolVersion !== 1) throw Error('INFERENCE_PROTOCOL_CHANGED: create a new next run; historical requests must not silently resume under a different budget or prompt policy');
}

export function resolveReasoningPrompt(dimension: string, model: ModelConfig, prompt: string, policy: EvalRunConfig['reasoningPolicy'] = 'preserve'): string {
  if (!['preserve', 'disable', 'legacy-dimension-no-think-v1'].includes(policy)) throw Error('INVALID_REASONING_POLICY');
  if (policy === 'disable') return '/no_think\n' + prompt;
  if (policy === 'legacy-dimension-no-think-v1' && dimension === 'structured_output' && /localhost|127\.0\.0\.1/.test(model.baseUrl)) return '/no_think\n' + prompt;
  return prompt;
}
