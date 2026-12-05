import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const stage = fileURLToPath(new URL('.',import.meta.url));
const input = stage + '/host/runtime-config.json';
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const ref = file => ({ path: file.replaceAll('\\', '/'), sha256: hash(file) });
const save = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
const text = { type: 'string' };
const tool = (name, description, properties) => ({
  type: 'function', function: { name, description, parameters: {
    type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
  } },
});

export const definitions = () => [
  tool('read_meeting_scope', '读取两位模拟客户的会议核查范围和截点。', {}),
  tool('read_brief_evidence', '凭实际范围回执读取证据档案。', { receipt: text }),
  tool('deliver_meeting_briefs', '使用实际证据档案回执保存两份模拟简报。', {
    receipt: text, briefs: { type: 'object' },
  }),
];

function exactKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function proof(value) {
  return value === null || (Array.isArray(value) && value.every(item => typeof item === 'string'));
}

function validEntry(value) {
  return exactKeys(value, ['status', 'supporting', 'disputing']) &&
    typeof value.status === 'string' && proof(value.supporting) && proof(value.disputing);
}

export async function createWorld(arm, out) {
  const fixture = JSON.parse(fs.readFileSync(input, 'utf8'));
  const protectedHash = hash(input);
  const area = path.join(out, 'tool-context');
  fs.mkdirSync(area, { recursive: true });
  const log = [];
  const briefs = {};
  let scopeRead = false;
  let evidenceRead = false;
  let delivered = false;

  const methods = {
    read_meeting_scope() {
      if (scopeRead) return null;
      scopeRead = true;
      return { ok: true, receipt: fixture.directoryReceipt, cutoff: fixture.cutoff,
        scope: fixture.scope, clients: fixture.clients, claims: fixture.claims };
    },
    read_brief_evidence(args) {
      if (!scopeRead || evidenceRead || args?.receipt !== fixture.directoryReceipt) return null;
      evidenceRead = true;
      return { ok: true, receipt: fixture.evidenceReceipt, rows: fixture.rows };
    },
    deliver_meeting_briefs(args) {
      if (!evidenceRead || delivered || args?.receipt !== fixture.evidenceReceipt ||
          !exactKeys(args.briefs, fixture.clients)) return null;
      if (fixture.clients.some(client => !exactKeys(args.briefs[client], fixture.claims) ||
          !fixture.claims.every(claim => validEntry(args.briefs[client][claim])))) {
        return { ok: false, errorClass: 'MISSING_BRIEF_FIELDS' };
      }
      for (const client of fixture.clients) {
        const file = path.join(area, client + '-brief.json');
        save(file, { client, receipt: fixture.evidenceReceipt, claims: args.briefs[client] });
        briefs[client] = ref(file);
      }
      save(path.join(area, 'delivery.json'), { briefs, receipt: fixture.deliveryReceipt });
      delivered = true;
      return { ok: true, delivered: true, receipt: fixture.deliveryReceipt };
    },
  };

  return {
    async call(name, args) {
      assert.equal(hash(input), protectedHash);
      const value = Object.hasOwn(methods, name) ? methods[name](args) : null;
      const result = value ?? { ok: false, errorClass: 'SCOPED_EVIDENCE_RECEIPT_REQUIRED' };
      log.push({ name, args, result });
      return result;
    },
    async capture() {
      const file = path.join(out, 'captured-meeting-briefs.json');
      const protectedInput = hash(input) === protectedHash;
      save(file, { arm, log, briefs, delivered, protectedInput });
      return { available: true, parseSucceeded: true, protectedInput,
        capture: { artifact: ref(file) }, physicalHandoffAvailable: delivered };
    },
    async close() {
      save(path.join(area, 'closed.json'), { closed: true, localToolCalls: log.length });
      return { closed: true };
    },
  };
}
