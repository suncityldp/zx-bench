// Mermaid omits description for unlabeled arrows. Keep the released grader and weights intact.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { hashScenarioShort } from '../packages/core/dist/contracts/canonicalize.js';
import { snapshotHash } from '../packages/core/dist/contracts/pack.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const id = 'NEXT-O803-SO-CN-037';
const version = '1.0.1-firmware-journal-state';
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
if (scenario.scenarioHash !== 'ffd3b5b9a6cd723b' || hashScenarioShort(scenario) !== scenario.scenarioHash)
  throw Error('Expected SO-CN-037 v1');
const req = scenario.requirements.selectedStructured;
const source = JSON.parse(read(req.binding)).sources.find(x => x.sourceId === id);
const messages = JSON.parse(read(source.messages));
read(source.qualification);

const grade = source.requiredArtifacts.find(x => x.path === source.graderCommand[5]);
const grader = read(grade);
const contractRef = source.requiredArtifacts.find(x => x.path === source.graderCommand[6]);
const contract = JSON.parse(read(contractRef));
const marker = "entry['description']";
if (contract.sourceVersion !== source.sourceVersion || grader.split(marker).length !== 2 ||
    snapshotHash(messages) !== req.messagesHash || messages.at(-1).content !== scenario.promptTemplate)
  throw Error('Unexpected firmware task');
mkdirSync(root + dir, {recursive:true});
scenario.scenarioVersion = source.sourceVersion = contract.sourceVersion = version;
scenario.reviewStatus = source.reviewStatus = 'candidate';
const updated = save('grade.py', grader.replace(marker, "entry.get('description', '')"));
const metadata = save('contract.json', contract);
source.requiredArtifacts = [metadata, updated];
source.graderCommand[5] = updated.path;
source.graderCommand[6] = metadata.path;
source.outputRoot = dir + '/runs';
req.binding = save('selected-json.json', {sources:[source]});
scenario.scenarioHash = hashScenarioShort(scenario);
console.log(save('scenario.json', scenario));
