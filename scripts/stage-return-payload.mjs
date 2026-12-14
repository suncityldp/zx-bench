// Score the returned row order and the payloads for the complete set of IDs independently.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { hashScenarioShort } from '../packages/core/dist/contracts/canonicalize.js';
import { snapshotHash } from '../packages/core/dist/contracts/pack.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const id = 'NEXT-O803-DE-CN-006';
const version = '1.0.2-return-context-export';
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
if (scenario.scenarioHash !== '5939271d8fa8cea5' || hashScenarioShort(scenario) !== scenario.scenarioHash)
  throw Error('Expected DE-CN-006 v1');
const req = scenario.requirements.selectedStructured;
const source = JSON.parse(read(req.binding)).sources.find(x => x.sourceId === id);
const messages = JSON.parse(read(source.messages));
read(source.qualification);

const grade = source.requiredArtifacts.find(x => x.path === source.graderCommand[5]);
const grader = read(grade).replaceAll('\r\n','\n');
const contractRef = source.requiredArtifacts.find(x => x.path === source.graderCommand[6]);
const contract = JSON.parse(read(contractRef));
const marker = `        payload_ok=identity_ok
        if identity_ok:
            for a,b in zip(rows,expected['rows']):`;
const replacement = `        payload_ok=(identity is not None and all(isinstance(x,str) for x in identity)
                    and sorted(identity)==sorted(expected_ids))
        if payload_ok:
            by_id={row['rowId']:row for row in rows}
            for b in expected['rows']:
                a=by_id[b['rowId']]`;
const numeric = '        if isinstance(v,(int,float)):';
const rating = `        if k=='final_rating' and isinstance(a,str) and a.strip().endswith('星'):
            ok=a.strip()[:-1].strip()==str(v)
        elif isinstance(v,(int,float)):`;
const loop = "    for expected in c['expected']['reports']:";
const ordered = `    # Only compare queries present exactly once, so an omission does not shift later scores.
    report_ids=[x.get('queryId') for x in reports if isinstance(x,dict)] if isinstance(reports,list) else []
    required=[q['queryId'] for q in c['expected']['reports'] if report_ids.count(q['queryId'])==1]
    submitted=[q for q in report_ids if q in required]
    misplaced={q for q,r in zip(required,submitted) if q!=r}
    for expected in c['expected']['reports']:`;
const identity = '        identity_ok=identity==expected_ids';
const record = "        fact(expected['queryId']+'.records',identity_ok,identity_weight,identity,expected_ids)";
const checks = [
  [marker, replacement],
  [numeric, rating],
  [loop, ordered],
  [identity, identity + " and expected['queryId'] not in misplaced"],
  [record, record + "\n        facts[-1]['queryOrderMismatch']=expected['queryId'] in misplaced"],
];
for (const report of contract.expected.reports) {
  const ids = report.rows.map(row => row.rowId);
  if (new Set(ids).size !== ids.length) throw Error('Ambiguous rowId in ' + report.queryId);
}
if (contract.sourceVersion !== source.sourceVersion || checks.some(([before]) => grader.split(before).length !== 2) ||
    snapshotHash(messages) !== req.messagesHash || messages.at(-1).content !== scenario.promptTemplate)
  throw Error('Unexpected refund task');
mkdirSync(root + dir, {recursive:true});
scenario.scenarioVersion = source.sourceVersion = contract.sourceVersion = version;
scenario.reviewStatus = source.reviewStatus = 'candidate';
const updated = save('grade.py', checks.reduce((code,[before,after]) => code.replace(before,after),grader));
const metadata = save('contract.json', contract);
source.requiredArtifacts = [metadata, updated];
source.graderCommand[5] = updated.path;
source.graderCommand[6] = metadata.path;
source.outputRoot = dir + '/runs';
req.binding = save('selected-json.json', {sources:[source]});
scenario.scenarioHash = hashScenarioShort(scenario);
console.log(save('scenario.json', scenario));
