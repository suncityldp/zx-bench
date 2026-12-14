// Build a separate IF-CN-016 review packet. Replay and the 92/8 split stay frozen.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { hashScenarioShort } from '../packages/core/dist/contracts/canonicalize.js';
import { snapshotHash } from '../packages/core/dist/contracts/pack.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const id = 'NEXT-O803-IF-CN-016';
const version = '3.0.0-ledger-branch-snapshot-replay';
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
if (scenario.scenarioHash !== '87121133962f1e2b' || hashScenarioShort(scenario) !== scenario.scenarioHash)
  throw Error('Expected IF-CN-016 v2');
const req = scenario.requirements.selectedStructured;
const source = JSON.parse(read(req.binding)).sources.find(x => x.sourceId === id);
const messages = JSON.parse(read(source.messages));
const contract = JSON.parse(read(source.qualification));
const grade = source.requiredArtifacts.find(x => x.path.endsWith('/grade.py'));
const grader = read(grade);
const marker = "VERSION = '2.0.0-' + SLUG";
const keywords = "    present=isinstance(intro,str) and all(word in intro for word in ('副本','摘要','核对','共识'))";
const before = 'intro 为中文解释并使用“副本”“摘要”“核对”“共识”。';
const after = `intro 为课堂讲义的四个配对。用“副本”“摘要”“核对”“共识”作为对象的全部键，每个值是下面一个完整说明的编号字符串。四项全对得 8 分，余额和流水另计 92 分。选取各概念本身起到的作用。
A. 按参与方约定的规则确定共同认可的记录顺序或版本。
B. 让所有读者都能看到一个账户持有人的真实身份。
C. 检查交易授权和余额等条件是否满足规则。
D. 对交易内容加密，限制能阅读记录的人员。
E. 将前页内容的指纹写入后页，让前页的改动可以被发现。
F. 让不同参与方各自保有记录，便于相互比对和恢复。
`;
contract.intro = {'副本':'F', '摘要':'E', '核对':'C', '共识':'A'};
if (messages[0].content !== read(source.publicInput) || messages[0].content !== scenario.promptTemplate ||
    !scenario.promptTemplate.includes(before) || !grader.includes(marker) || !grader.includes(keywords) || snapshotHash(messages) !== req.messagesHash)
  throw Error('Unexpected ledger contract');
scenario.promptTemplate = messages[0].content = scenario.promptTemplate.replace(before, after);
scenario.scenarioVersion = source.sourceVersion = contract.sourceVersion = version;
scenario.reviewStatus = source.reviewStatus = 'candidate';
mkdirSync(root + dir, {recursive:true});
source.messages = save('messages.json', messages);
source.publicInput = save('task.txt', scenario.promptTemplate);
source.publicInputs = [source.publicInput];
const previous = source.qualification.path;
source.qualification = source.sourceScope = save('contract.json', contract);
const revisedGrader = save('grade.py', grader
  .replace(marker, "VERSION = '3.0.0-' + SLUG")
  .replace(keywords, "    present=intro==contract['intro']"));
source.requiredArtifacts = [revisedGrader, source.qualification];
source.graderCommand = source.graderCommand.map(p =>
  p === previous ? source.qualification.path : p === grade.path ? revisedGrader.path : p);
scenario.goldSource = source.qualification.path;
source.outputRoot = dir + '/runs';
req.messagesHash = snapshotHash(messages);
req.binding = save('selected-json.json', {sources:[source]});
scenario.scenarioHash = hashScenarioShort(scenario);
console.log(save('scenario.json', scenario));