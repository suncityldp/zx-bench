import { RetailWorkflowPilot, retailWorkflowTools, type RetailSeed } from './retailWorkflowPilot.js';

/** Native tools for this workflow only. No HTTP/credentials, prose grader or reserved-final-text rule. */
export class RetailWorkflowNativeSession {
  private world: RetailWorkflowPilot;
  private history: any[] = [];
  private turns = 0;
  private closed = false;
  constructor(private readonly profile: string, seed: RetailSeed, fault: 'none' | 'before_items_once' | 'after_items_once' = 'none') {
    if (!profile.trim()) throw Error('PROFILE_REQUIRED');
    this.world = new RetailWorkflowPilot(seed, fault);
  }
  definitions() { return structuredClone(retailWorkflowTools); }
  assistantTurn(profile: string, message: any) {
    if (this.closed) throw Error('SESSION_CLOSED');
    if (profile !== this.profile) throw Error('OWN_PROFILE_HISTORY_ONLY');
    if (this.turns >= 8) throw Error('EIGHT_REPLY_LIMIT');
    if (message?.role !== 'assistant') throw Error('ASSISTANT_MESSAGE_REQUIRED');
    const calls = message.tool_calls ?? [];
    if (!Array.isArray(calls) || calls.length > 1) throw Error('ONE_TOOL_CALL_PER_REPLY');
    if (calls.some(c => c?.type !== 'function' || typeof c.id !== 'string' || !c.id || typeof c.function?.name !== 'string' || typeof c.function?.arguments !== 'string')) throw Error('NATIVE_TOOL_CALL_FIELDS_REQUIRED');
    this.turns++; this.history.push(structuredClone(message));
    const replies = calls.map(c => {
      let value: unknown;
      try { value = this.world.call(c.function.name, JSON.parse(c.function.arguments)); }
      catch (e) { value = { ok: false, error: 'NATIVE_TOOL_INPUT_ERROR', errorClass: e instanceof Error ? e.name : 'unknown' }; }
      const reply = { role: 'tool', tool_call_id: c.id, content: JSON.stringify(value) };
      this.history.push(reply); return structuredClone(reply);
    });
    return replies;
  }
  snapshot() { return { profile: this.profile, turns: this.turns, history: structuredClone(this.history), world: this.world.snapshot() }; }
  close() { if (this.closed) throw Error('ALREADY_CLOSED'); this.closed = true; return { ...this.snapshot(), world: this.world.close() }; }
}
