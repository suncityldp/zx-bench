export const endpoint: 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions';
export function qwen38Request(messages: unknown[], tools?: unknown[]): {
  model: 'qwen3.8-flash'; messages: unknown[]; enable_thinking: true;
  thinking_budget: number; preserve_thinking: true; stream: true;
  stream_options: {include_usage: true}; tools?: unknown[]; tool_choice?: 'auto';
};
export interface Qwen38FunctionCall {id: string; type: 'function'; function: {name: string; arguments: string}}
export function qwen38Assistant(message: {content?: unknown; tool_calls?: Qwen38FunctionCall[]; reasoning_content?: string}): {
  role: 'assistant'; content: unknown; tool_calls?: Qwen38FunctionCall[]; reasoning_content?: string;
};
export function decodeQwen38EventStream(raw: string): {
  message: {role: 'assistant'; content: string; reasoning_content: string; tool_calls?: Qwen38FunctionCall[]};
  usage: Record<string, unknown> | null; finishReason: string | null; returnedModels: string[];
};
