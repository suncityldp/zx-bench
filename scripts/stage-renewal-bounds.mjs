// Build a separate HR-COUNT-CLOCK-EXPOSURE review packet. The evidence, exact fractions, witnesses and weights stay frozen.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { hashScenarioShort } from '../packages/core/dist/contracts/canonicalize.js';
import { snapshotHash } from '../packages/core/dist/contracts/pack.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const id = 'NEXT-HR-COUNT-CLOCK-EXPOSURE-001';
const version = '1.1.0-renewal-ordered-bounds';
const dir = 'logs/review/' + id + '/' + version;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function read(ref) {
  const bytes = readFileSync(root + ref.path);
  if (hash(bytes) !== ref.sha256) throw Error('Changed source ' + ref.path);
  return bytes.toString('utf8');
}
function save(name, value) {
  const path = dir + '/' + name;
  const bytes = typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n';
  writeFileSync(root + path, bytes, {flag:'wx'});
  return {path, sha256:hash(bytes)};
}
const scenario = JSON.parse(readFileSync(root + 'data/scenarios/benchmark.json')).find(x => x.id === id);
if (scenario.scenarioHash !== 'bedc5f1c8b8dc61f' || hashScenarioShort(scenario) !== scenario.scenarioHash)
  throw Error('Expected HR-COUNT-CLOCK-EXPOSURE v168');
const req = scenario.requirements.selectedStructured;
const source = JSON.parse(read(req.binding)).sources.find(x => x.sourceId === id);
const messages = JSON.parse(read(source.messages));
read(source.qualification);

const grade = source.requiredArtifacts.find(x => x.path === source.graderCommand[5]);
const grader = read(grade);
const marker = "goals = rules['expected']";
const order = ['tailA2', 'AtoB3', 'CtoC3'];
const before = '率按小时，不能确定因果填 null。';
const after = '选出能计算两期出错率的一条记录，record 写编号。before 和 after 写每小时出错率，countDown 和 rateDown 分别用布尔值表示次数和出错率是否下降。不能确定因果填 null。bounds 可以是以 tailA2、AtoB3、CtoC3 为键的对象，或按此顺序给出的三项数组。';
if (messages[0].content !== read(source.publicInput) || messages[0].content !== scenario.promptTemplate ||
    !scenario.promptTemplate.includes(before) || !grader.includes(marker) || snapshotHash(messages) !== req.messagesHash)
  throw Error('Unexpected renewal task');
const revised = grader.replace(marker, `${marker}
if parsed and isinstance(actual.get('bounds'), list) and len(actual['bounds']) == 3:
    actual['bounds'] = dict(zip(${JSON.stringify(order)}, actual['bounds']))`);
scenario.promptTemplate = messages[0].content = scenario.promptTemplate.replace(before, after);
scenario.scenarioVersion = version + '+json-values-v3';
source.sourceVersion = version;
scenario.reviewStatus = source.reviewStatus = 'candidate';
// Keep the relative import path used by both executable Python modules.
const subdir = 'offline-scoring/' + id + '/';
mkdirSync(root + dir + '/' + subdir, {recursive:true});
source.messages = save('messages.json', messages);
source.publicInput = save('task.txt', scenario.promptTemplate);
source.publicInputs = [source.publicInput];
source.requiredArtifacts = source.requiredArtifacts.map(ref => {
  if (ref === grade) return save(subdir + 'grade-json-v3.py', revised);
  if (ref.path.endsWith('/grade_redesign_json_v3.py')) return save(subdir + 'grade_redesign_json_v3.py', read(ref));
  if (ref.path.endsWith('/json-value-comparison-v3.py')) return save('json-value-comparison-v3.py', read(ref));
  read(ref);
  return ref;
});
source.graderCommand[5] = dir + '/' + subdir + 'grade-json-v3.py';
source.outputRoot = dir + '/runs';
req.messagesHash = snapshotHash(messages);
req.binding = save('selected-json.json', {sources:[source]});
scenario.scenarioHash = hashScenarioShort(scenario);
console.log(save('scenario.json', scenario));
