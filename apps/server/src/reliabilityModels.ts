import type { ModelConfig, ModelParams } from '@zxbench/types';
import { selectedCloudModelParams } from '@zxbench/core';

/** Shared by ordinary self-report and study calls so their budgets cannot drift. */
export function reliabilityModelParams(model: ModelConfig, baseParams: ModelParams) {
  const endpoint = model.baseUrl.replace(/\/$/, '');
  const aliEndpoint = ['https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1',
    'https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1'].includes(endpoint);
  const aliDeepSeek = ['deepseek-v4.1-flash', 'deepseek-v4.1-flash-1017'].includes(model.name)
    && aliEndpoint;
  const aliQwen = model.name === 'qwen3.8-flash' && aliEndpoint;
  const nativeProfile = model.name === 'Xing4.1-Preview-261104' && endpoint === 'https://api-maas.teleai.com.cn/v1'
    || model.name === 'hy4-flash' && endpoint === 'https://tokenhub.tencentmaas.com/plan/v3'
    || model.name === 'glm-5.3-flash' && ['https://tokenhub.tencentmaas.com/v1', 'https://tokenhub.tencentmaas.com/plan/v3',
      'https://ark.cn-beijing.volces.com/api/coding/v3'].includes(endpoint);
  const isCloudProfile = aliDeepSeek || aliQwen || nativeProfile
    || model.name === 'deepseek-flash' && endpoint === 'https://api.deepseek.com';
  const extra = { ...baseParams.extra, enable_thinking: true, reasoning_effort: 'max' };
  for (const field of ['thinking_budget', 'thinking', 'max_tokens', 'max_completion_tokens', 'n_predict']) delete (extra as Record<string, unknown>)[field];
  const params: ModelParams = aliQwen ? { ...baseParams, extra: { ...baseParams.extra, enable_thinking: true, thinking_budget: 200000, preserve_thinking: true },
    maxTokens: undefined, outputLimitPolicy: 'provider-context', timeout: 2_400_000, hardTimeoutMs: 2_400_000, retryCount: 0, reasoningBudgetManagedByProvider: true }
    : aliDeepSeek ? { ...baseParams, extra, maxTokens: undefined, outputLimitPolicy: 'provider-context',
    timeout: 2_400_000, hardTimeoutMs: 2_400_000, retryCount: 0, reasoningBudgetManagedByProvider: true }
    : nativeProfile ? { ...baseParams, maxTokens: undefined, outputLimitPolicy: 'provider-context', timeout: 2_400_000,
      hardTimeoutMs: 2_400_000, retryCount: 0, reasoningBudgetManagedByProvider: true }
    : isCloudProfile ? { ...selectedCloudModelParams(model, baseParams, 2_400_000), maxTokens: undefined, outputLimitPolicy: 'provider-context' }
      : { ...baseParams, timeout: 2_400_000, outputLimitPolicy: 'provider-context' };
  return { params, isCloudProfile, aliDeepSeek };
}
