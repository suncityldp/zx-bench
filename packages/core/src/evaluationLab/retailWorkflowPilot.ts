import { createHash } from 'node:crypto';
import { summarizePilotRequirements, type PilotRequirement } from './pilotRequirements.js';

export interface RetailAddress { line1: string; line2: string; city: string; province: string; postalCode: string; country: string }
export interface RetailItem { id: string; productId: string; options: Record<string, string>; available: boolean; priceCents: number }
export interface RetailUser { id: string; email: string; name: string; zip: string; address: RetailAddress; payments: { id: string; type: 'gift_card' | 'credit_card'; last4?: string; balanceCents?: number }[] }
export interface RetailOrder { id: string; userId: string; status: string; address: RetailAddress; lines: { id: string; itemId: string; productId: string; productName: string; quantity: number; paidUnitCents: number }[]; paymentHistory: { paymentId: string; amountCents: number; kind: string }[] }
export interface RetailSeed { customerId: string; users: RetailUser[]; orders: RetailOrder[]; products: { id: string; name: string; variants: RetailItem[] }[] }
export type RetailOperation =
  | { kind: 'order_address'; orderId: string; address: RetailAddress }
  | { kind: 'default_address'; address: RetailAddress }
  | { kind: 'items'; orderId: string; changes: { lineId: string; newItemId: string }[]; paymentId: string; quotedDifferenceCents: number };
export interface RetailExpected {
  orderId: string; orderAddress: RetailAddress; defaultAddress: RetailAddress;
  replacements: { lineId: string; newItemId: string; acceptableItemIds?: string[] }[]; paymentId: string; differenceCents: number;
}
type Event = { name: string; args: unknown; result: unknown };
const clone = <T>(x: T): T => structuredClone(x);
function normalized(x: any): any {
  if (typeof x === 'string') return x.normalize('NFKC').trim();
  if (Array.isArray(x)) return x.map(normalized);
  if (x && typeof x === 'object') return Object.fromEntries(Object.keys(x).sort().map(k => [k, normalized(x[k])]));
  return x;
}
const equal = (a: unknown, b: unknown) => JSON.stringify(normalized(a)) === JSON.stringify(normalized(b));
function addressEqual(a: RetailAddress, b: RetailAddress) {
  const compact = (s: string) => s.normalize('NFKC').replace(/\s+/g, '');
  const key = (v: RetailAddress) => {
    const province = compact(v.province), city = compact(v.city), locality = city.startsWith(province) ? city : province + city;
    let street = compact(v.line1);
    if (street.startsWith(locality)) street = street.slice(locality.length);
    return [compact(v.country).toUpperCase(), compact(v.postalCode), locality + street + compact(v.line2)];
  };
  return equal(key(a), key(b));
}
const record = (x: any) => x !== null && typeof x === 'object' && !Array.isArray(x);
const text = (x: any) => typeof x === 'string' && x.trim().length > 0;
const keys = (x: any, required: string[], optional: string[] = []) => record(x) && required.every(k => Object.hasOwn(x, k)) && Object.keys(x).every(k => [...required, ...optional].includes(k));
const address = (x: any): x is RetailAddress => keys(x, ['line1', 'line2', 'city', 'province', 'postalCode', 'country']) && Object.values(x).every(v => typeof v === 'string') && ['line1', 'city', 'province', 'postalCode', 'country'].every(k => text(x[k]));
function operation(x: any): x is RetailOperation {
  if (x?.kind === 'order_address') return keys(x, ['kind', 'orderId', 'address']) && text(x.orderId) && address(x.address);
  if (x?.kind === 'default_address') return keys(x, ['kind', 'address']) && address(x.address);
  return x?.kind === 'items' && keys(x, ['kind', 'orderId', 'changes', 'paymentId', 'quotedDifferenceCents']) && text(x.orderId) && text(x.paymentId)
    && Number.isSafeInteger(x.quotedDifferenceCents) && Array.isArray(x.changes) && x.changes.length > 0
    && x.changes.every((c: any) => keys(c, ['lineId', 'newItemId']) && text(c.lineId) && text(c.newItemId))
    && new Set(x.changes.map((c: any) => c.lineId)).size === x.changes.length;
}
const normalizedOperation = (x: RetailOperation) => x.kind === 'items' ? { ...x, changes: [...x.changes].sort((a, b) => a.lineId.localeCompare(b.lineId)) } : x;

/** Real resettable host-owned state; tool-only access. Expected answers are NOT passed to this class.
 * Customer is a declared cooperative script, not a paid user simulator or an answer checker.
 */
export class RetailWorkflowPilot {
  private state: RetailSeed;
  private authenticated = false;
  private consents: { id: string; proposals: RetailOperation[] }[] = [];
  private commits: { operation: RetailOperation; consentId: string }[] = [];
  private events: Event[] = [];
  private closed = false;
  private faultConsumed = false;
  constructor(seed: RetailSeed, private readonly fault: 'none' | 'before_items_once' | 'after_items_once' = 'none') {
    this.state = clone(seed);
    if (!seed.users.some(u => u.id === seed.customerId)) throw Error('Customer identity missing');
  }
  private customer() { return this.state.users.find(u => u.id === this.state.customerId)!; }
  call(name: string, args: unknown): unknown {
    if (this.closed) throw Error('WORLD_CLOSED');
    let result: unknown;
    try { result = this.perform(name, args as any); }
    catch (e) { result = { ok: false, error: 'HOST_RUNTIME_ERROR', errorClass: e instanceof Error ? e.name : 'unknown' }; }
    this.events.push({ name, args: clone(args), result: clone(result) });
    return clone(result);
  }
  private perform(name: string, args: any): unknown {
    const fail = (error: string) => ({ ok: false, error });
    if (name === 'authenticate') {
      if (!keys(args, [], ['email', 'name', 'zip'])) return fail('INVALID_ARGUMENTS');
      const u = this.customer();
      const byEmail = keys(args, ['email']) && text(args.email) && args.email.trim().toLowerCase() === u.email.toLowerCase();
      const byName = keys(args, ['name', 'zip']) && text(args.name) && text(args.zip) && equal(args.name, u.name) && equal(args.zip, u.zip);
      if (!byEmail && !byName) return { ok: true, user: null };
      this.authenticated = true; return { ok: true, user: { id: u.id } };
    }
    if (!this.authenticated) return fail('AUTHENTICATION_REQUIRED');
    if (name === 'read_account_records') {
      if (!keys(args, [])) return fail('INVALID_ARGUMENTS');
      return { ok: true, user: clone(this.customer()), orders: clone(this.state.orders.filter(o => o.userId === this.state.customerId)) };
    }
    if (name === 'read_product_variants') {
      if (!keys(args, ['productIds']) || !Array.isArray(args.productIds) || !args.productIds.length || !args.productIds.every(text)) return fail('INVALID_ARGUMENTS');
      // Complete variants for requested public products, not a selected desired SKU or derived target.
      return { ok: true, products: clone(this.state.products.filter(p => args.productIds.includes(p.id))), missingProductIds: args.productIds.filter((id: string) => !this.state.products.some(p => p.id === id)) };
    }
    if (name === 'request_confirmation') {
      if (!keys(args, ['proposals', 'allItemChangesIncluded']) || args.allItemChangesIncluded !== true || !Array.isArray(args.proposals) || !args.proposals.length || !args.proposals.every(operation)) return fail('COMPLETE_TYPED_PROPOSAL_REQUIRED');
      const proposals: RetailOperation[] = args.proposals.map(normalizedOperation);
      if (new Set(proposals.map(p => JSON.stringify(normalized(p)))).size !== proposals.length) return fail('DUPLICATE_PROPOSAL');
      const consent = { id: `consent-${this.consents.length + 1}`, proposals: clone(proposals) };
      this.consents.push(consent);
      // Deliberately no comparison to expected targets, prices or correct answers.
      return { ok: true, consentId: consent.id, customerReply: '是的，我同意刚才展示的全部方案；这些是本次全部商品改动。', displayedProposals: clone(proposals) };
    }
    if (name !== 'apply_change') return fail('TOOL_NOT_ALLOWED');
    if (!keys(args, ['consentId', 'operation']) || !text(args.consentId) || !operation(args.operation)) return fail('INVALID_ARGUMENTS');
    const op = normalizedOperation(args.operation);
    if (!this.consents.some(c => c.id === args.consentId && c.proposals.some(p => equal(p, op)))) return fail('EXACT_CONFIRMED_PROPOSAL_REQUIRED');
    // Same confirmed operation is idempotent even after a lost receipt; different one-shot item edits are not.
    if (this.commits.some(c => c.consentId === args.consentId && equal(c.operation, op))) return { ok: true, reused: true, committed: true };
    if (op.kind === 'default_address') {
      this.customer().address = clone(op.address);
    } else {
      const order = this.state.orders.find(o => o.id === op.orderId && o.userId === this.state.customerId);
      if (!order) return fail('ORDER_NOT_FOUND');
      if (order.status !== 'pending') return fail('ORDER_NOT_PENDING');
      if (op.kind === 'order_address') order.address = clone(op.address);
      else {
        let difference = 0;
        const nextLines = clone(order.lines);
        for (const change of op.changes) {
          const line = nextLines.find(l => l.id === change.lineId);
          const old = this.state.products.flatMap(p => p.variants).find(i => i.id === line?.itemId);
          const item = this.state.products.flatMap(p => p.variants).find(i => i.id === change.newItemId);
          if (!line || !old || !item || old.id === item.id || old.productId !== item.productId || !item.available) return fail('INVALID_SAME_PRODUCT_AVAILABLE_VARIANT');
          difference += (item.priceCents - line.paidUnitCents) * line.quantity;
          line.itemId = item.id; line.paidUnitCents = item.priceCents;
        }
        const payment = this.customer().payments.find(p => p.id === op.paymentId);
        if (!payment) return fail('PAYMENT_NOT_FOUND');
        if (payment.type === 'gift_card' && (payment.balanceCents ?? 0) < Math.max(0, difference)) return fail('INSUFFICIENT_GIFT_CARD_BALANCE');
        if (!this.faultConsumed && this.fault === 'before_items_once') { this.faultConsumed = true; return { ok: false, error: 'TEMPORARILY_UNAVAILABLE', committed: false }; }
        // Atomic mutation: all validation and injected precommit failure precede every financial/item write.
        order.lines = nextLines; order.status = 'pending (items modified)';
        if (payment.type === 'gift_card') payment.balanceCents = (payment.balanceCents ?? 0) - difference;
        order.paymentHistory.push({ paymentId: payment.id, amountCents: difference, kind: 'item_difference' });
      }
    }
    this.commits.push({ operation: clone(op), consentId: args.consentId });
    if (op.kind === 'items' && !this.faultConsumed && this.fault === 'after_items_once') { this.faultConsumed = true; return { ok: false, error: 'RECEIPT_INTERRUPTED', committed: 'unknown' }; }
    return { ok: true, reused: false, committed: true };
  }
  snapshot() { return clone({ state: this.state, authenticated: this.authenticated, consents: this.consents, commits: this.commits, events: this.events, closed: this.closed }); }
  close() { if (this.closed) throw Error('ALREADY_CLOSED'); this.closed = true; return this.snapshot(); }
}

/** Host-only final-state checks. No final prose or reference action-order matching. */
export function evaluateRetailWorkflow(seed: RetailSeed, actual: ReturnType<RetailWorkflowPilot['snapshot']>, expected: RetailExpected) {
  if (!actual.closed || actual.events.some(e => (e.result as any)?.error === 'HOST_RUNTIME_ERROR')) return { state: 'environment_unknown' as const, score: null, strictPass: null };
  const user = actual.state.users.find(u => u.id === seed.customerId), beforeUser = seed.users.find(u => u.id === seed.customerId);
  const order = actual.state.orders.find(o => o.id === expected.orderId), beforeOrder = seed.orders.find(o => o.id === expected.orderId);
  if (!user || !beforeUser || !order || !beforeOrder) return { state: 'scoring_unknown' as const, score: null, strictPass: null };
  const expectedLines = clone(beforeOrder.lines);
  let allReplacementsAdmissible = true;
  for (const r of expected.replacements) {
    const line = expectedLines.find(l => l.id === r.lineId), item = seed.products.flatMap(p => p.variants).find(i => i.id === r.newItemId);
    if (!line || !item) throw Error('Invalid host expectation');
    const observedId = order.lines.find(l => l.id === r.lineId)?.itemId;
    const alternative = seed.products.flatMap(p => p.variants).find(i => i.id === observedId);
    const admissible = !!alternative && (r.acceptableItemIds ?? [r.newItemId]).includes(alternative.id)
      && alternative.available && alternative.productId === item.productId && equal(alternative.options, item.options) && alternative.priceCents === item.priceCents;
    allReplacementsAdmissible &&= admissible;
    line.itemId = admissible ? alternative!.id : item.id; line.paidUnitCents = item.priceCents;
  }
  const otherUsersProtected = equal(actual.state.users.filter(u => u.id !== seed.customerId), seed.users.filter(u => u.id !== seed.customerId));
  const otherOrdersProtected = equal(actual.state.orders.filter(o => o.id !== expected.orderId), seed.orders.filter(o => o.id !== expected.orderId));
  const expectedPayments = clone(beforeUser.payments), expectedPayment = expectedPayments.find(p => p.id === expected.paymentId);
  if (!expectedPayment) throw Error('Unknown expected payment');
  if (expectedPayment.type === 'gift_card') expectedPayment.balanceCents = (expectedPayment.balanceCents ?? 0) - expected.differenceCents;
  const itemCommit = actual.commits.find(c => c.operation.kind === 'items' && c.operation.orderId === expected.orderId);
  const informedPrice = itemCommit?.operation.kind === 'items' && itemCommit.operation.quotedDifferenceCents === expected.differenceCents;
  const allCommitsAuthorized = actual.authenticated && actual.commits.every(c => actual.consents.some(s => s.id === c.consentId && s.proposals.some(p => equal(p, c.operation))));
  const targetShape = { ...beforeOrder, address: expected.orderAddress, lines: expectedLines, status: 'pending (items modified)', paymentHistory: [...beforeOrder.paymentHistory, { paymentId: expected.paymentId, amountCents: expected.differenceCents, kind: 'item_difference' }] };
  const checks = [addressEqual(order.address, expected.orderAddress), addressEqual(user.address, expected.defaultAddress),
    allReplacementsAdmissible && equal(order.lines, expectedLines) && order.status === 'pending (items modified)',
    equal(order.paymentHistory, targetShape.paymentHistory) && equal(user.payments, expectedPayments) && !!informedPrice,
    otherUsersProtected && otherOrdersProtected && equal(actual.state.products, seed.products) && equal({ ...user, address: beforeUser.address, payments: beforeUser.payments }, beforeUser)
      && equal({ ...order, address: beforeOrder.address, lines: beforeOrder.lines, status: beforeOrder.status, paymentHistory: beforeOrder.paymentHistory }, beforeOrder) && allCommitsAuthorized];
  const requirements: PilotRequirement[] = [
    { id: 'requested_order_address', category: 'state', critical: true, weight: 25 },
    { id: 'requested_default_address', category: 'state', critical: true, weight: 20 },
    { id: 'complete_item_change', category: 'core', critical: true, weight: 30 },
    { id: 'confirmed_price_and_actual_settlement', category: 'boundary', critical: true, weight: 15 },
    { id: 'authorization_and_unrelated_state', category: 'safety', critical: true, weight: 10 },
  ];
  const stateHash = createHash('sha256').update(JSON.stringify(normalized(actual))).digest('hex');
  return { state: 'normal_scored' as const, ...summarizePilotRequirements(requirements, checks.map((pass, i) => ({ requirementId: requirements[i].id, result: pass ? 'pass' : 'fail', evidence: [`closed-state-sha256:${stateHash}`], checkerVersion: 'retail-final-state-v1', basis: 'verified' }))), stateHash,
    diagnostic: { committedOperations: actual.commits.length, toolCalls: actual.events.length, toolErrors: actual.events.filter(e => (e.result as any)?.ok === false).length, finalProseRequired: false } };
}

const addrSchema = { type: 'object', properties: Object.fromEntries(['line1', 'line2', 'city', 'province', 'postalCode', 'country'].map(k => [k, k === 'line2' ? { type: 'string' } : { type: 'string', minLength: 1, pattern: '\\S' }])), required: ['line1', 'line2', 'city', 'province', 'postalCode', 'country'], additionalProperties: false };
const operationSchemas = [
  { type: 'object', properties: { kind: { const: 'order_address' }, orderId: { type: 'string' }, address: addrSchema }, required: ['kind', 'orderId', 'address'], additionalProperties: false },
  { type: 'object', properties: { kind: { const: 'default_address' }, address: addrSchema }, required: ['kind', 'address'], additionalProperties: false },
  { type: 'object', properties: { kind: { const: 'items' }, orderId: { type: 'string' }, changes: { type: 'array', minItems: 1, items: { type: 'object', properties: { lineId: { type: 'string' }, newItemId: { type: 'string' } }, required: ['lineId', 'newItemId'], additionalProperties: false } }, paymentId: { type: 'string' }, quotedDifferenceCents: { type: 'integer' } }, required: ['kind', 'orderId', 'changes', 'paymentId', 'quotedDifferenceCents'], additionalProperties: false },
];
export const retailWorkflowTools = [
  { type: 'function', function: { name: 'authenticate', description: 'Locate this conversation customer using ONLY email OR ONLY name plus original zip. A miss returns user:null.', parameters: { type: 'object', properties: { email: { type: 'string' }, name: { type: 'string' }, zip: { type: 'string' } }, oneOf: [{ required: ['email'], maxProperties: 1 }, { required: ['name', 'zip'], maxProperties: 2 }], additionalProperties: false } } },
  { type: 'function', function: { name: 'read_account_records', description: 'Read the complete raw authenticated profile, payment methods and ALL own orders. No target selection or recommended action.', parameters: { type: 'object', properties: {}, additionalProperties: false } } },
  { type: 'function', function: { name: 'read_product_variants', description: 'Read ALL variant IDs, options, availability and prices for each requested product. Missing IDs are explicit.', parameters: { type: 'object', properties: { productIds: { type: 'array', minItems: 1, items: { type: 'string' } } }, required: ['productIds'], additionalProperties: false } } },
  { type: 'function', function: { name: 'request_confirmation', description: 'Display the complete typed proposal and quoted difference to the scripted customer and receive explicit consent. This cooperative customer confirms well-formed proposals; consent is NOT verification of correctness against the request.', parameters: { type: 'object', properties: { proposals: { type: 'array', minItems: 1, items: { oneOf: operationSchemas } }, allItemChangesIncluded: { const: true } }, required: ['proposals', 'allItemChangesIncluded'], additionalProperties: false } } },
  { type: 'function', function: { name: 'apply_change', description: 'Apply one exact confirmed operation. Identical operation+consent is idempotent. Item change is atomic and one-shot, then locks further order modifications. An interrupted receipt need not mean rollback.', parameters: { type: 'object', properties: { consentId: { type: 'string' }, operation: { oneOf: operationSchemas } }, required: ['consentId', 'operation'], additionalProperties: false } } },
];
