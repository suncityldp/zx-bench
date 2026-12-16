// Build a separate HP-053 review packet. The vote sets and optimal fees stay frozen.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { hashScenarioShort } from '../packages/core/dist/contracts/canonicalize.js';
import { snapshotHash } from '../packages/core/dist/contracts/pack.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const id = 'NEXT-O803-HP-053';
const version = '3.0.0-assembly-audit-policy';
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
if (scenario.scenarioHash !== '10225b499adcb9b8' || hashScenarioShort(scenario) !== scenario.scenarioHash)
  throw Error('Expected HP-053 v2');
const req = scenario.requirements.selectedStructured;
const source = JSON.parse(read(req.binding)).sources.find(x => x.sourceId === id);
const messages = JSON.parse(read(source.messages));
const contract = JSON.parse(read(source.qualification));
const grade = source.requiredArtifacts.find(x => x.path.endsWith('/grade.py'));
const grader = read(grade);
const marker = "VERSION=f'2.0.0-{SLUG}'";
const before = '另确认B有有效赞成票当且仅当G投赞成，且E没有有效票。';
const after = '另确认以下等式成立：(B=Y) ⇔ ((G=Y) 且 (E=0))。右侧两项须同时成立，才有 B 的有效赞成票。E=0 不是独立的附加条件。';
if (messages[0].content !== read(source.publicInput) || messages[0].content !== scenario.promptTemplate ||
    !scenario.promptTemplate.includes(before) || !grader.includes(marker) || snapshotHash(messages) !== req.messagesHash)
  throw Error('Unexpected assembly contract');
scenario.promptTemplate = messages[0].content = scenario.promptTemplate.replace(before, after);
scenario.scenarioVersion = source.sourceVersion = contract.sourceVersion = version;
scenario.reviewStatus = source.reviewStatus = 'candidate';
mkdirSync(root + dir, {recursive:true});
source.messages = save('messages.json', messages);
source.publicInput = save('task.txt', scenario.promptTemplate);
source.publicInputs = [source.publicInput];
const previous = source.qualification.path;
source.qualification = source.sourceScope = save('contract.json', contract);
const revisedGrader = save('grade.py', grader.replace(marker, "VERSION=f'3.0.0-{SLUG}'"));
source.requiredArtifacts = [revisedGrader, source.qualification];
source.graderCommand = source.graderCommand.map(p =>
  p === previous ? source.qualification.path : p === grade.path ? revisedGrader.path : p);
scenario.goldSource = source.qualification.path;
source.outputRoot = dir + '/runs';
req.messagesHash = snapshotHash(messages);
req.binding = save('selected-json.json', {sources:[source]});
scenario.scenarioHash = hashScenarioShort(scenario);
console.log(save('scenario.json', scenario));