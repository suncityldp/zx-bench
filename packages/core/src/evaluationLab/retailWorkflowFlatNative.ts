import { RetailWorkflowPilot, type RetailSeed } from './retailWorkflowPilot.js';
import Ajv from 'ajv';

// Future execution condition only. The frozen v1.0.1 native adapter remains unchanged.
// No target SKU, price, order selection or expected state is available to this adapter.
const str = { type: 'string', minLength: 1, pattern: '\\S' };
const address = { type: 'object', properties: Object.fromEntries(['line1', 'line2', 'city', 'province', 'postalCode', 'country'].map(k => [k, k === 'line2' ? { type: 'string' } : str])), required: ['line1', 'line2', 'city', 'province', 'postalCode', 'country'], additionalProperties: false };
const changes = { type: 'array', items: { type: 'object', properties: { lineId: str, newItemId: str }, required: ['lineId', 'newItemId'], additionalProperties: false }, minItems: 1 };
const itemFields = { orderId: str, changes, paymentId: str, quotedDifferenceCents: { type: 'integer', minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER } };
const tool = (name: string, description: string, properties: Record<string, unknown>) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false } } });
export const retailFlatTools = [
  tool('authenticate_email', 'Locate the customer using the supplied email. A miss returns user:null.', { email: str }),
  tool('authenticate_name_zip', 'Locate the customer using the supplied name and original postal code. A miss returns user:null.', { name: str, zip: str }),
  tool('read_account_records', 'Read the complete authenticated profile, payments and all own orders. No target selection or recommended action.', {}),
  tool('read_product_variants', 'Read all variants, availability and prices for the requested public product IDs.', { productIds: { type: 'array', minItems: 1, items: str } }),
  tool('confirm_changes', 'Display all proposed order-address, default-address and item changes, payment and quoted difference for customer consent. Consent checks authorization, not correctness. All supplied values are the agent proposal.', { orderId: str, orderAddress: address, defaultAddress: address, ...Object.fromEntries(Object.entries(itemFields).filter(([k]) => k !== 'orderId')) }),
  tool('apply_order_address', 'Apply this exact previously confirmed order-address operation.', { consentId: str, orderId: str, address }),
  tool('apply_default_address', 'Apply this exact previously confirmed account-address operation.', { consentId: str, address }),
  tool('apply_item_changes', 'Apply this exact previously confirmed atomic item operation. Identical operation and consent are idempotent; different operations remain subject to the business policy.', { consentId: str, ...itemFields }),
];

/** Explicit provider request control; shared by all three profiles in a NEW frozen scope. */
export function sequentialRetailRequest<T extends { tools: unknown[] }>(wire: T) {
  for (const key of ['max_tokens', 'max_completion_tokens', 'n_predict']) {
    if (Object.hasOwn(wire, key)) throw Error('FIXED_TOTAL_OUTPUT_CAP_NOT_AUTHORIZED');
  }
  return { ...wire, parallel_tool_calls: false };
}

// The very same public schemas validate execution; no coercion, target lookup or answer repair.
const ajv = new Ajv({ allErrors: true, coerceTypes: false, useDefaults: false, removeAdditional: false });
const validators = new Map(retailFlatTools.map(t => [t.function.name, ajv.compile(t.function.parameters)]));
export const retailProtocolCondition = 'retail-flat-sequential-v2';

export class RetailFlatNativeSession {
  private readonly world: RetailWorkflowPilot;
  private history: any[] = [];
  private turns = 0;
  private toolCalls = 0;
  private protocolErrors: { turn: number; callId: string; error: string }[] = [];
  private closed = false;
  constructor(private readonly profile: string, seed: RetailSeed, fault: 'none' | 'before_items_once' | 'after_items_once' = 'none') {
    if (!profile.trim()) throw Error('PROFILE_REQUIRED');
    this.world = new RetailWorkflowPilot(seed, fault);
  }
  definitions() { return structuredClone(retailFlatTools); }
  private invoke(name: string, args: any): unknown {
    const validate = validators.get(name);
    if (!validate) return { ok: false, error: 'TOOL_NOT_ALLOWED', executed: false, failureLayer: 'protocol' };
    if (!validate(args)) return { ok: false, error: 'INVALID_TOOL_ARGUMENTS', executed: false, failureLayer: 'protocol',
      issues: (validate.errors ?? []).map(e => ({ path: e.instancePath, keyword: e.keyword, message: e.message, details: e.params })) };
    if (Array.isArray(args.changes) && new Set(args.changes.map((c: any) => c.lineId)).size !== args.changes.length)
      return { ok: false, error: 'DUPLICATE_LINE_ID', executed: false, failureLayer: 'protocol', issues: [{ path: '/changes', message: 'Supply each lineId at most once.' }] };
    if (name === 'authenticate_email' || name === 'authenticate_name_zip') return this.world.call('authenticate', args);
    if (name === 'read_account_records' || name === 'read_product_variants') return this.world.call(name, args);
    if (name === 'confirm_changes') return this.world.call('request_confirmation', {
      allItemChangesIncluded: true,
      proposals: [
        { kind: 'order_address', orderId: args.orderId, address: args.orderAddress },
        { kind: 'default_address', address: args.defaultAddress },
        { kind: 'items', orderId: args.orderId, changes: args.changes, paymentId: args.paymentId, quotedDifferenceCents: args.quotedDifferenceCents },
      ],
    });
    // The discriminator is determined by the tool name; every business value remains agent-supplied.
    const { consentId, ...fields } = args;
    const kind = name === 'apply_order_address' ? 'order_address' : name === 'apply_default_address' ? 'default_address' : 'items';
    return this.world.call('apply_change', { consentId, operation: { kind, ...fields } });
  }
  assistantTurn(profile: string, message: any) {
    if (this.closed) throw Error('SESSION_CLOSED');
    if (profile !== this.profile) throw Error('OWN_PROFILE_HISTORY_ONLY');
    if (this.turns >= 8) throw Error('EIGHT_REPLY_LIMIT');
    if (message?.role !== 'assistant') throw Error('ASSISTANT_MESSAGE_REQUIRED');
    const calls = message.tool_calls ?? [];
    if (!Array.isArray(calls) || calls.some((c: any) => c?.type !== 'function' || typeof c.id !== 'string' || !c.id || typeof c.function?.name !== 'string' || typeof c.function?.arguments !== 'string')
      || new Set(calls.map((c: any) => c.id)).size !== calls.length) throw Error('NATIVE_TOOL_CALL_FIELDS_REQUIRED');
    this.turns++; this.history.push(structuredClone(message));
    const replies = calls.map((c: any) => {
      let value: unknown;
      // Provider batching never creates concurrent mutations or discards a whole valid reply.
      // IDs/data from earlier replies are still necessary; no synthetic dependency resolution.
      if (this.toolCalls >= 24) value = { ok: false, error: 'TOOL_CALL_BUDGET_EXHAUSTED', executed: false, failureLayer: 'protocol' };
      else {
        this.toolCalls++;
        try { value = this.invoke(c.function.name, JSON.parse(c.function.arguments)); }
        catch (e) { value = { ok: false, error: 'NATIVE_TOOL_INPUT_ERROR', errorClass: e instanceof Error ? e.name : 'unknown', executed: false, failureLayer: e instanceof SyntaxError ? 'protocol' : 'environment' }; }
      }
      if ((value as any)?.failureLayer === 'protocol') this.protocolErrors.push({ turn: this.turns, callId: c.id, error: (value as any).error });
      const reply = { role: 'tool', tool_call_id: c.id, content: JSON.stringify(value) };
      this.history.push(reply); return structuredClone(reply);
    });
    return replies;
  }
  snapshot() { return { profile: this.profile, condition: retailProtocolCondition, turns: this.turns, toolCalls: this.toolCalls,
    protocolErrors: structuredClone(this.protocolErrors), history: structuredClone(this.history), world: this.world.snapshot() }; }
  close() { if (this.closed) throw Error('ALREADY_CLOSED'); this.closed = true; return { ...this.snapshot(), world: this.world.close() }; }
}
