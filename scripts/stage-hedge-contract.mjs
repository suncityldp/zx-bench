// Build one isolated review candidate without changing the shared selected-json registry.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { hashScenarioShort } from '../packages/core/dist/contracts/canonicalize.js';
import { snapshotHash } from '../packages/core/dist/contracts/pack.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const id = 'NEXT-O803-RM-CN-003';
const version = '20.0.0-hedge-period-index';
const dir = 'logs/review/' + id + '/' + version;
const hash = data => createHash('sha256').update(data).digest('hex');
function checked(ref) {
  const bytes = readFileSync(root + ref.path);
  if (hash(bytes) !== ref.sha256) throw Error('Frozen input changed: ' + ref.path);
  return bytes;
}
function save(name, data) {
  const path = dir + '/' + name;
  const bytes = typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data, null, 2) + '\n';
  writeFileSync(root + path, bytes, {flag: 'wx'});
  return {path, sha256: hash(bytes)};
}
const scenario = JSON.parse(readFileSync(root + 'data/scenarios/benchmark.json')).find(row => row.id === id);
if (scenario.scenarioHash !== '33892a7f929f376d' || hashScenarioShort(scenario) !== scenario.scenarioHash)
  throw Error('Expected frozen RM-CN-003 v19');
const req = scenario.requirements.selectedStructured;
const source = JSON.parse(checked(req.binding)).sources.find(row => row.sourceId === id);
const messages = JSON.parse(checked(source.messages));
const contract = JSON.parse(checked(source.qualification));
const probe = source.requiredArtifacts.find(ref => ref.path.endsWith('/' + contract.probeFile));
const probeBytes = checked(probe);
const task = checked(source.publicInput).toString('utf8');
if (snapshotHash(messages) !== req.messagesHash || messages[0].content !== task ||
    source.sourceVersion !== contract.sourceVersion || source.graderCommand[2] !== source.qualification.path)
  throw Error('Inconsistent hedge binding');
const note = '\n输入约定：instruments 和 worlds 均为数组。每份合约的 flows[w][t] 对应 worlds[w] 第 t 期的净现金流。世界索引 w 和付款期索引 t 均从 0 开始。签约、扣费和冻结发生在第 0 期到账之前。每个世界的 release 是以合约 ID 为键的对象，值 t 表示第 t 期付款完成后释放，0 表示第一笔付款后释放。键缺失与值为 null 都表示本轮不释放。';
scenario.promptTemplate += note;
messages[0].content += note;
scenario.scenarioVersion = source.sourceVersion = contract.sourceVersion = version;
scenario.reviewStatus = source.reviewStatus = 'candidate';
mkdirSync(root + dir, {recursive:true});
const old = source.qualification.path;
source.messages = save('messages.json', messages);
source.publicInput = save('task.txt', messages[0].content);
source.publicInputs = [source.publicInput];
source.qualification = source.sourceScope = save('contract.json', contract);
const copiedProbe = save(contract.probeFile, probeBytes);
source.requiredArtifacts = source.requiredArtifacts.map(ref =>
  ref.path === old ? source.qualification : ref.path === probe.path ? copiedProbe : ref);
source.graderCommand[2] = scenario.goldSource = source.qualification.path;
source.outputRoot = dir + '/runs';
req.messagesHash = snapshotHash(messages);
req.binding = save('selected-json.json', {sources:[source]});
scenario.scenarioHash = hashScenarioShort(scenario);
console.log(save('scenario.json', scenario));