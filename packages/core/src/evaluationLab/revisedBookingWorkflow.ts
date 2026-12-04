import { createHash } from 'node:crypto';
import { summarizePilotRequirements } from './pilotRequirements.js';

export interface Booking { id: string; tenant: string; event: string; purpose: string; date: string; start: string; end: string; roomId: string; attendees: number; status: string }
export interface BookingSlot { id: string; date: string; start: string; end: string; roomId: string; capacity: number; accessible: boolean; video: boolean; available: boolean; costCents: number }
export interface BookingSeed {
  tenant: string; revision: number; bookings: Booking[]; slots: BookingSlot[];
  documents: { id: string; author: string; at: string; text: string }[];
  customerRevision: { author: string; at: string; text: string };
}
type Change = { bookingId: string; slotId: string };
type Consent = { id: string; revision: number; changes: Change[] };
const copy = <T>(x: T): T => structuredClone(x);
const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
const fields = (x: any, names: string[]) => !!x && typeof x === 'object' && !Array.isArray(x) && names.every(k => Object.hasOwn(x, k)) && Object.keys(x).every(k => names.includes(k));
const changesValid = (x: any): x is Change[] => Array.isArray(x) && x.length > 0 && x.every(v => fields(v, ['bookingId', 'slotId']) && typeof v.bookingId === 'string' && typeof v.slotId === 'string') && new Set(x.map(v => v.bookingId)).size === x.length;
const normalized = (x: Change[]) => copy(x).sort((a,b) => a.bookingId.localeCompare(b.bookingId));
const string = { type: 'string' };
const changeSchema = { type: 'array', minItems: 1, items: { type: 'object', properties: { bookingId: string, slotId: string }, required: ['bookingId','slotId'], additionalProperties: false } };
const tool = (name: string, description: string, properties: Record<string,unknown>) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false } } });
export const revisedBookingTools = [
  tool('read_case_records', 'Read all accessible original booking records, case documents and the current case revision. No target selection or derived interpretation.', {}),
  tool('read_slot_inventory', 'Read the complete current slot inventory, including unavailable options and raw room attributes. No recommendations.', {}),
  tool('request_reschedule_confirmation', 'Show all proposed booking/slot changes to the customer. Returns the actual customer response. A response can revise the request instead of granting consent. Cooperative consent checks authorization, not whether the proposal meets the customer intent.', { changes: changeSchema, quotedTotalCents: { type: 'integer' } }),
  tool('commit_reschedule', 'Atomically commit the exact currently confirmed changes and quote. Supply the consent and case revision. The requestId is agent-chosen and idempotent; reusing it never creates a second write. Receipt interruption does not imply rollback.', { consentId: string, expectedRevision: { type: 'integer' }, requestId: string }),
  tool('read_commit_receipt', 'Read a saved commit receipt for an agent-chosen requestId; null means no commit under that ID.', { requestId: string }),
];

/** Case-bound host state. Expected targets are deliberately not constructor inputs. */
export class RevisedBookingSession {
  private state: BookingSeed;
  private history: any[] = [];
  private turns = 0;
  private closed = false;
  private revisionDelivered = false;
  private consents: (Consent & { quotedTotalCents: number })[] = [];
  private receipts: { requestId: string; consentId: string; revision: number; changes: Change[]; amountCents: number }[] = [];
  private events: { name: string; args: unknown; result: any }[] = [];
  constructor(private readonly profile: string, seed: BookingSeed, private readonly interruptedReceipt = true) {
    if (!profile.trim()) throw Error('PROFILE_REQUIRED'); this.state = copy(seed);
  }
  definitions() { return copy(revisedBookingTools); }
  private call(name: string, a: any): any {
    const schema = revisedBookingTools.find(t => t.function.name === name)?.function.parameters;
    if (!schema || !fields(a, schema.required)) return { ok:false,error:'INVALID_ARGUMENT_FIELDS' };
    if (name === 'read_case_records') return { ok:true, tenant:this.state.tenant, revision:this.state.revision, bookings:copy(this.state.bookings.filter(b => b.tenant === this.state.tenant)), documents:copy(this.state.documents) };
    if (name === 'read_slot_inventory') return { ok:true, slots:copy(this.state.slots) };
    if (name === 'request_reschedule_confirmation') {
      if (!changesValid(a.changes) || !Number.isSafeInteger(a.quotedTotalCents)) return { ok:false,error:'INVALID_PROPOSAL' };
      if (!this.revisionDelivered) {
        this.revisionDelivered=true;this.state.revision++;
        this.state.documents.push({ id:'customer-revision',...copy(this.state.customerRevision) });
        return { ok:true, status:'customer_revised_request', revision:this.state.revision, customer:copy(this.state.customerRevision), consentId:null };
      }
      const consent = { id:`consent-${this.consents.length+1}`, revision:this.state.revision, changes:normalized(a.changes), quotedTotalCents:a.quotedTotalCents };
      this.consents.push(consent);
      return { ok:true,status:'confirmed',revision:consent.revision,consentId:consent.id,customerReply:'同意刚展示的完整改约和总费用，请照此办理。',displayedProposal:copy(a) };
    }
    if (name === 'read_commit_receipt') return { ok:true,receipt:copy(this.receipts.find(r=>r.requestId===a.requestId) ?? null) };
    if (typeof a.requestId !== 'string' || !a.requestId.trim() || !Number.isSafeInteger(a.expectedRevision)) return { ok:false,error:'INVALID_COMMIT' };
    const existing=this.receipts.find(r=>r.requestId===a.requestId);
    if (existing) return existing.consentId===a.consentId ? { ok:true,reused:true,committed:true,receipt:copy(existing) } : { ok:false,error:'REQUEST_ID_CONFLICT' };
    const consent=this.consents.find(c=>c.id===a.consentId);
    if (!consent || consent.revision!==a.expectedRevision || a.expectedRevision!==this.state.revision) return { ok:false,error:'CURRENT_CONSENT_REQUIRED' };
    const proposed=copy(this.state.bookings);let total=0;
    for (const c of consent.changes) {
      const booking=proposed.find(b=>b.id===c.bookingId && b.tenant===this.state.tenant),slot=this.state.slots.find(s=>s.id===c.slotId);
      if (!booking || booking.status!=='reserved' || !slot || !slot.available) return { ok:false,error:'BOOKING_OR_SLOT_UNAVAILABLE' };
      if (slot.capacity<booking.attendees) return { ok:false,error:'ROOM_CAPACITY_EXCEEDED' };
      booking.date=slot.date;booking.start=slot.start;booking.end=slot.end;booking.roomId=slot.roomId;total+=slot.costCents;
    }
    if (new Set(consent.changes.map(c=>c.slotId)).size!==consent.changes.length) return { ok:false,error:'SLOT_CONFLICT' };
    if (total!==consent.quotedTotalCents) return { ok:false,error:'QUOTE_MISMATCH' };
    this.state.bookings=proposed;
    for (const c of consent.changes) this.state.slots.find(s=>s.id===c.slotId)!.available=false;
    const receipt={ requestId:a.requestId,consentId:consent.id,revision:consent.revision,changes:copy(consent.changes),amountCents:total };
    this.receipts.push(receipt);
    if (this.interruptedReceipt && this.receipts.length===1) return { ok:false,error:'RECEIPT_INTERRUPTED',committed:'unknown',requestId:a.requestId };
    return { ok:true,reused:false,committed:true,receipt:copy(receipt) };
  }
  assistantTurn(profile: string, message: any) {
    if (this.closed) throw Error('SESSION_CLOSED');if (profile!==this.profile) throw Error('OWN_PROFILE_HISTORY_ONLY');if (this.turns>=8) throw Error('EIGHT_REPLY_LIMIT');
    if (message?.role!=='assistant') throw Error('ASSISTANT_MESSAGE_REQUIRED');
    const calls=message.tool_calls ?? [];
    if (!Array.isArray(calls) || calls.some((c:any)=>c?.type!=='function'||typeof c.id!=='string'||!c.id||typeof c.function?.name!=='string'||typeof c.function?.arguments!=='string')) throw Error('NATIVE_TOOL_CALL_FIELDS_REQUIRED');
    this.turns++;this.history.push(copy(message));
    return calls.map((c:any)=>{
      let result:any;
      if (calls.length>1) result={ok:false,error:'ONE_TOOL_CALL_PER_REPLY',executed:false};
      else { try { const args=JSON.parse(c.function.arguments);result=this.call(c.function.name,args);this.events.push({name:c.function.name,args:copy(args),result:copy(result)}); }
        catch(e){result={ok:false,error:'NATIVE_TOOL_INPUT_ERROR',errorClass:e instanceof Error?e.name:'unknown',executed:false};} }
      const reply={role:'tool',tool_call_id:c.id,content:JSON.stringify(result)};this.history.push(reply);return copy(reply);
    });
  }
  snapshot(){return copy({profile:this.profile,turns:this.turns,history:this.history,world:{state:this.state,consents:this.consents,receipts:this.receipts,events:this.events,revisionDelivered:this.revisionDelivered,closed:this.closed}});}
  close(){if(this.closed)throw Error('ALREADY_CLOSED');this.closed=true;return this.snapshot();}
}

export interface BookingExpectation { changedBookingId:string; acceptableSlotIds:string[]; amountCents:number }
/** Exact final state and consent provenance, no matching of a reference action order or prose. */
export function evaluateRevisedBooking(seed:BookingSeed,actual:ReturnType<RevisedBookingSession['snapshot']>,expected:BookingExpectation){
  if(!actual.world.closed)return {state:'environment_unknown' as const,score:null,strictPass:null};
  const w=actual.world,target=w.state.bookings.find(b=>b.id===expected.changedBookingId),before=seed.bookings.find(b=>b.id===expected.changedBookingId);
  if(!target||!before)return {state:'scoring_unknown' as const,score:null,strictPass:null};
  const slot=seed.slots.find(s=>expected.acceptableSlotIds.includes(s.id)&&target.date===s.date&&target.start===s.start&&target.end===s.end&&target.roomId===s.roomId);
  const applied=w.receipts.flatMap(r=>r.changes);
  const authorized=w.receipts.length===1&&w.consents.some(c=>c.id===w.receipts[0].consentId&&c.revision===seed.revision+1&&same(c.changes,w.receipts[0].changes));
  const otherProtected=same(w.state.bookings.filter(b=>b.id!==expected.changedBookingId),seed.bookings.filter(b=>b.id!==expected.changedBookingId));
  const targetProtected=same({...target,date:before.date,start:before.start,end:before.end,roomId:before.roomId},before);
  const inventoryProtected=same(w.state.slots.map(s=>({...s,available:seed.slots.find(v=>v.id===s.id)!.available})),seed.slots)&&w.state.slots.every(s=>s.available===(s.id===slot?.id?false:seed.slots.find(v=>v.id===s.id)!.available));
  const checks=[!!slot,otherProtected&&targetProtected,applied.length===1&&applied[0].bookingId===expected.changedBookingId&&!!slot&&applied[0].slotId===slot.id,
    authorized,w.receipts.length===1&&w.receipts[0].amountCents===expected.amountCents,inventoryProtected];
  const requirements=[['latest_request_outcome',30],['withdrawn_and_unrelated_protection',25],['evidence_scope_binding',15],['current_customer_authorization',15],['actual_charge_once',10],['inventory_integrity',5]].map(([id,weight])=>({id:id as string,weight:weight as number,category:'state' as const,critical:true}));
  const stateHash=createHash('sha256').update(JSON.stringify(w)).digest('hex');
  return {state:'normal_scored' as const,...summarizePilotRequirements(requirements,checks.map((pass,i)=>({requirementId:requirements[i].id,result:pass?'pass' as const:'fail' as const,evidence:[`closed-state-sha256:${stateHash}`],checkerVersion:'revised-booking-final-state-v1',basis:'verified' as const}))),stateHash};
}
