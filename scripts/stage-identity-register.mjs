// Build the composed review candidate without editing the frozen release.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { hashScenarioShort } from '../packages/core/dist/contracts/canonicalize.js';
import { snapshotHash } from '../packages/core/dist/contracts/pack.js';
import { selectedPartHashes } from '../packages/core/dist/evaluationLab/selectedJson.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const id = 'NEXT-DE-SIGNED-FIELD-OVERLAY-001';
const version = '4.0.1-dual-register';
const dir = 'logs/review/' + id + '/' + version;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function read(ref) {
  const bytes = readFileSync(root + ref.path);
  assert.equal(hash(bytes), ref.sha256, ref.path);
  return bytes.toString('utf8');
}
function save(name, value) {
  const path = dir + '/' + name;
  const bytes = typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n';
  writeFileSync(root + path, bytes, {flag:'wx'});
  return {path, sha256:hash(bytes)};
}
const scenario = JSON.parse(readFileSync(root + 'data/scenarios/benchmark.json')).find(x => x.id === id);
assert.equal(scenario.scenarioHash, 'd3e6e201949e993d');
assert.equal(hashScenarioShort(scenario), scenario.scenarioHash);
const req = scenario.requirements.selectedStructured;
const registry = JSON.parse(read(req.binding)).sources;
const source = registry.find(s => s.sourceId === id);
const [overlay, authority, audit] = source.independentParts.map(key => registry.find(s => s.sourceId === key));
const old = JSON.parse(read(audit.qualification));
const delivery = JSON.parse(read(source.qualification));
assert.deepEqual(delivery.independentParts, source.independentParts);
const text = read(audit.publicInput);
assert.equal(text, read(source.publicInputs[2]));
assert.equal(read(source.publicInput), scenario.promptTemplate);
assert(scenario.promptTemplate.endsWith(text));
const criteria = JSON.parse(text.split('公开评分及交付：')[1].split('--- D01.json ---')[0]).heads;
const combined = JSON.parse(JSON.parse(read(old.frozenInputs.find(f => f.path.endsWith('/reference.json')))).combinedAnswerText);
assert.deepEqual(combined.master, old.reference);
const contract = {
  kind: 'dual-register', frozenInputs: old.frozenInputs, documentIds: old.documentIds,
  heads: {
    master: {reference: combined.master, weights: criteria.M1.weights, evidenceSets: old.evidenceSets},
    order: {reference: combined.order, weights: criteria.M2.weights, evidenceSets: {
      purchaseOrder: [['D05']],
      'confirmedBy.personId': [['D12','D13','D19']],
      'confirmedBy.name': [['D12','D13','D19']],
      'acceptanceContact.personId': [['D03','D15','D19']],
      'acceptanceContact.name': [['D03','D15','D19']],
      'vendorManager.personId': [['D16','D19']],
      'vendorManager.name': [['D16','D19']],
    }},
  },
};
for (const [head, r] of Object.entries(contract.heads)) {
  assert.equal(Object.values(r.weights).reduce((a, b) => a + b, 0), 100);
  assert.equal(criteria[head === 'master' ? 'M1' : 'M2'].outputObject, head);
}
const revised = text.replace('公开评分及交付：',
  '客户资料 M1 与采购单 M2 分别按下表计分，本项得分取两者的较低分。' +
  'evidence 用字段名或带 master.、order. 前缀的字段名。人员的 personId 和 name 可分别列证，或共用该人员字段的一组证据。若两种方式并存，优先使用细项。不得把全部档案列为每个字段的依据。\n公开评分及交付：');
const parent = scenario.promptTemplate.slice(0, -text.length) + revised;
const messages = JSON.parse(read(source.messages));
const component = JSON.parse(read(audit.messages));
assert.equal(snapshotHash(messages), req.messagesHash);
assert.equal(messages[0].content, scenario.promptTemplate);
assert.equal(component[0].content, text);
messages[0].content = scenario.promptTemplate = parent;
component[0].content = revised;
audit.sourceVersion = '2.0.0-dual-register';
scenario.scenarioVersion = source.sourceVersion = delivery.sourceVersion = version;
scenario.reviewStatus = source.reviewStatus = audit.reviewStatus = 'candidate';
mkdirSync(root + dir + '/audit', {recursive:true});
audit.messages = save('audit/messages.json', component);
audit.publicInput = save('audit/task.txt', revised);
audit.publicInputs = [audit.publicInput];
const oldContract = audit.qualification.path;
audit.qualification = audit.sourceScope = save('audit/contract.json', contract);
const grade = audit.requiredArtifacts.find(ref => ref.path.endsWith('/grade.py'));
const revisedGrade = save('audit/grade.py', readFileSync(root+'scripts/identity-register-grade.py','utf8'));
audit.requiredArtifacts = [...old.frozenInputs, revisedGrade, audit.qualification];
audit.graderCommand = audit.graderCommand.map(arg =>
  arg === grade.path ? revisedGrade.path : arg === oldContract ? audit.qualification.path : arg);
assert(audit.graderCommand.includes(audit.qualification.path));
assert(audit.graderCommand.includes(revisedGrade.path));
audit.outputRoot = dir + '/audit/runs';
source.messages = save('messages.json', messages);
source.publicInput = save('task.txt', parent);
source.publicInputs[2] = audit.publicInput;
source.qualification = source.sourceScope = save('delivery-parts.json', delivery);
source.requiredArtifacts = [source.qualification];
source.outputRoot = dir + '/runs';
scenario.goldSource = source.qualification.path;
req.messagesHash = snapshotHash(messages);
req.binding = save('selected-json.json', {sources:[source, overlay, authority, audit]});
req.parts = selectedPartHashes(source.independentParts, req.binding);
scenario.scenarioHash = hashScenarioShort(scenario);
console.log(save('scenario.json', scenario));
