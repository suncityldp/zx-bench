// Build the composed review candidate without editing the frozen release.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { hashScenarioShort } from '../packages/core/dist/contracts/canonicalize.js';
import { snapshotHash } from '../packages/core/dist/contracts/pack.js';
import { selectedPartHashes } from '../packages/core/dist/evaluationLab/selectedJson.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const id = 'NEXT-HR-CITATION-CLAIM-001';
const version = '3.0.1-release-evidence-fields';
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
assert.equal(scenario.scenarioHash, 'bf133a2fb8ce9683');
assert.equal(hashScenarioShort(scenario), scenario.scenarioHash);
const req = scenario.requirements.selectedStructured;
const registry = JSON.parse(read(req.binding)).sources;
const source = registry.find(s => s.sourceId === id);
const [doi, audit] = source.independentParts.map(key => registry.find(s => s.sourceId === key));
const contract = JSON.parse(read(audit.qualification));
const delivery = JSON.parse(read(source.qualification));
assert.deepEqual(delivery.independentParts, source.independentParts);
const text = read(audit.publicInput);
assert.equal(text, read(source.publicInputs[1]));
assert.equal(read(source.publicInput), scenario.promptTemplate);
assert(scenario.promptTemplate.endsWith(text));
const requests = JSON.parse(text.split('--- 05-current-request-records.json ---')[1].split('--- 06-price')[0]);
assert.equal(requests.length, 6);
for (const r of requests) assert.deepEqual(r.output_limit_fields, {});
assert.equal(contract.outcomes.f05.expected.fixedOutputLimitSent, null);
contract.outcomes.f05.expected.fixedOutputLimitSent = false;

const revised = text.replace('交付一份审核备忘录，回答：', '审核时考虑以下问题，只交付文末指定的 JSON 对象。')
  .replace(/评阅只看审核结论[^\n]+/, '按文末的八组字段分别判定。每组的字段和值都要正确，requestJoins.rows 顺序不限。')
  .replace('请把原任务的结论写成一个 JSON 对象。',
    'coverage 中的 rows、numeric、observedSources、missing 均按 02 索引统计。missing 是索引已有记录中缺少分数的条数。sortedVersionCounts 按 01 目录的版本计数。priceScoreDifference 取 05 中可配对的价格题分差绝对值。' +
    'requestJoins 用 05 关联 02，digest 填完整消息摘要。postJoinIndexCount 统计保留全部原索引行的关联结果。externalAddsToSelectedCatalog 填外部材料给原目录新增的单位数（整数）。' +
    'budgets 只考察 05 的请求。fixedOutputLimitSent 用布尔值表示是否发送了固定总输出限制字段，以 output_limit_fields 为准，空对象表示未发送。不要据此推断服务端的默认上限。' +
    'priceFinding.failedChecks 填失败检查项数。请把结论写成一个 JSON 对象。');
const parent = scenario.promptTemplate.slice(0, -text.length) + revised;
const messages = JSON.parse(read(source.messages));
const component = JSON.parse(read(audit.messages));
assert.equal(snapshotHash(messages), req.messagesHash);
assert.equal(messages[0].content, scenario.promptTemplate);
assert.equal(component[0].content, text);
messages[0].content = scenario.promptTemplate = parent;
component[0].content = revised;
audit.sourceVersion = '2.0.0-release-fields';
scenario.scenarioVersion = source.sourceVersion = delivery.sourceVersion = version;
scenario.reviewStatus = source.reviewStatus = audit.reviewStatus = 'candidate';
mkdirSync(root + dir + '/audit', {recursive:true});
audit.messages = save('audit/messages.json', component);
audit.publicInput = save('audit/task.txt', revised);
audit.publicInputs = [audit.publicInput];
const oldContract = audit.qualification.path;
audit.qualification = audit.sourceScope = save('audit/contract.json', contract);
const grade = audit.requiredArtifacts.find(ref => ref.path.endsWith('/grade.py'));
audit.requiredArtifacts = [save('audit/grade.py', read(grade)), audit.qualification];
audit.graderCommand = audit.graderCommand.map(arg =>
  arg === grade.path ? audit.requiredArtifacts[0].path : arg === oldContract ? audit.qualification.path : arg);
assert(audit.graderCommand.includes(audit.qualification.path));
audit.outputRoot = dir + '/audit/runs';
source.messages = save('messages.json', messages);
source.publicInput = save('task.txt', parent);
source.publicInputs[1] = audit.publicInput;
source.qualification = source.sourceScope = save('delivery-parts.json', delivery);
source.requiredArtifacts = [source.qualification];
source.outputRoot = dir + '/runs';
scenario.goldSource = source.qualification.path;
req.messagesHash = snapshotHash(messages);
req.binding = save('selected-json.json', {sources:[source, doi, audit]});
req.parts = selectedPartHashes(source.independentParts, req.binding);
scenario.scenarioHash = hashScenarioShort(scenario);
console.log(save('scenario.json', scenario));
