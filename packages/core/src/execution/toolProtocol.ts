import { createHash } from 'node:crypto';
import type { ModelToolCall, ModelToolDefinition, ModelChatMessage, ModelResponse, ModelConfig } from '@zxbench/types';
import type { WorldTool } from './toolWorld.js';

/** DeepSeek's tools API requires replaying provider-origin reasoning with its
 * assistant turn. Do not inject this provider-specific field into other APIs. */
export function nativeAssistantMessage(response: ModelResponse, config: ModelConfig): ModelChatMessage {
  const message: ModelChatMessage = {role:'assistant',content:response.content || null,
    ...(response.toolCalls?.length ? {tool_calls:structuredClone(response.toolCalls)} : {})};
  let official = false;
  try { const url = new URL(config.baseUrl); official = url.protocol === 'https:' && url.hostname === 'api.deepseek.com'; } catch { /* unsupported endpoint */ }
  if (official && typeof response.reasoningContent === 'string') message.reasoning_content = response.reasoningContent;
  return message;
}

/** Stable provider-safe names; no heuristic parsing or model-specific XML adapters. */
export function nativeToolName(name: string): string {
  return `zx_${name.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 40)}_${createHash('sha256').update(name).digest('hex').slice(0, 12)}`;
}

export function worldToolDefinitions(tools: WorldTool[]): ModelToolDefinition[] {
  return tools.map(tool => ({ type: 'function', function: {
    name: nativeToolName(tool.name), description: `${tool.name}: ${tool.description ?? '操作当前任务环境'}`,
    parameters: { type: 'object', properties: Object.fromEntries(Object.entries(tool.requiredArgs ?? {})
      .map(([key, type]) => [key, type === 'any' ? {} : type === 'array' ? { type, items: {} } : { type }])),
      required: Object.keys(tool.requiredArgs ?? {}), additionalProperties: false },
  } }));
}

export function validateToolArguments(tool: WorldTool, args: unknown): asserts args is Record<string, unknown> {
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw Error('INVALID_CALL_ARGS');
  const values = args as Record<string, unknown>;
  for (const [key, type] of Object.entries(tool.requiredArgs ?? {})) {
    const value = values[key];
    const valid = Object.hasOwn(values, key) && (type === 'any' || type === 'array' && Array.isArray(value)
      || type === 'object' && value !== null && typeof value === 'object' && !Array.isArray(value)
      || type === 'number' && typeof value === 'number' && Number.isFinite(value)
      || ['string', 'boolean'].includes(type) && typeof value === type);
    if (!valid) throw Error(`INVALID_ARG_${key}`);
  }
  if (Object.keys(values).some(key => !Object.hasOwn(tool.requiredArgs ?? {}, key))) throw Error('UNKNOWN_ARG');
}

export function decodeNativeCalls(calls: ModelToolCall[], tools: WorldTool[]): Array<{ tool: string; args: Record<string, unknown>; id: string }> {
  const ids = new Set<string>();
  return calls.map(call => {
    if (!call || call.type !== 'function' || typeof call.id !== 'string' || !call.id || ids.has(call.id)
      || typeof call.function?.name !== 'string' || typeof call.function?.arguments !== 'string') throw Error('INVALID_NATIVE_TOOL_CALL');
    ids.add(call.id);
    const tool = tools.find(item => nativeToolName(item.name) === call.function.name);
    if (!tool) throw Error('TOOL_NOT_ALLOWED');
    let args: unknown;
    try { args = JSON.parse(call.function.arguments); } catch { throw Error('INVALID_CALL_JSON'); }
    validateToolArguments(tool, args);
    return { tool: tool.name, args, id: call.id };
  });
}

export function hasTextToolInvocation(text: string): boolean {
  return /^\s*(?:CALL\s|<tool_call>|<function(?:\s|=|>)|<invoke(?:\s|>))/m.test(text);
}

/** The API name is opaque. Never reconstruct it from the business tool name. */
export function nativeToolCatalog(definitions: ModelToolDefinition[]): string {
  return ['API函数名必须逐字使用下列名称（包括前缀和后缀），不得改写或自行生成名称；操作示例中的业务名称只用于说明。',
    ...definitions.map(({function: fn}) => `API函数 ${fn.name}；参数schema ${JSON.stringify(fn.parameters)}`),
  ].join('\n');
}

/** Diagnose text-only attempts, without repairing names or executing their arguments. */
export function nativeTextProtocolError(text: string, definitions: ModelToolDefinition[]): string {
  const names = [...text.matchAll(/<function=([^>\s]+)>|"name"\s*:\s*"([^"\r\n]+)"|^\s*CALL\s+([\w.-]+)/gm)]
    .map(match => match[1] ?? match[2] ?? match[3]);
  const allowed = new Set(definitions.map(tool => tool.function.name));
  return names.some(name => !allowed.has(name)) ? 'TEXT_TOOL_NOT_ALLOWED' : 'NATIVE_TOOL_CALL_REQUIRED';
}
