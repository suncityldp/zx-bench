import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {extractSubmittedCode} from './extract-next-original803-submitted-code-20261117.mjs';
import {runIsolatedJsonSuite} from '../execution/isolatedJson.js';
import {CONTAINER_IMAGES} from '../execution/containerRunner.js';

const [contractFile, answerFile, outputFile] = process.argv.slice(2);
const contract = JSON.parse(fs.readFileSync(contractFile, 'utf8'));
const answer = fs.readFileSync(answerFile, 'utf8');
const code = extractSubmittedCode(answer, 'javascript', 'setDeep');
let suite, imageId, infrastructureError;
if (code) {
  try {
    imageId = execFileSync('docker', ['image', 'inspect', contract.expectedImageId, '--format', '{{.Id}}'], {
      encoding: 'utf8', windowsHide: true,
    }).trim();
    if (imageId !== contract.expectedImageId) throw Error('PINNED_NODE_IMAGE_MISMATCH');
    CONTAINER_IMAGES.javascript = imageId;
    const temp = outputFile + '.execution/temp';
    fs.mkdirSync(temp, {recursive: true});
    process.env.TEMP = process.env.TMP = temp;
    const probe = fs.readFileSync(path.join(path.dirname(contractFile), contract.probeFile), 'utf8');
    suite = await runIsolatedJsonSuite(code + '\n' + probe, 'javascript', {
      protocol: 'isolated-json-v1', entrypoint: 'observe_case', cases: contract.cases,
    });
    infrastructureError = suite.infrastructureError;
  } catch (error) {
    infrastructureError = error.message;
  }
}
const businessObserved = !!suite && !infrastructureError && !suite.details.some(row => row.timedOut);
const score = businessObserved ? 100 * suite.passed / suite.total : null;
const state = businessObserved ? 'normal_scored' : code ? 'outcome_unknown' : 'unparseable_answer';
fs.writeFileSync(outputFile, JSON.stringify({
  sourceId: contract.sourceId, sourceVersion: contract.sourceVersion, state,
  businessObserved, businessFull: businessObserved ? score === 100 : null,
  businessScore: score, score, formatWeight: 0, parseSucceeded: !!code,
  environmentImageId: imageId, infrastructureError: infrastructureError ?? null, suite,
}, null, 2) + '\n', {flag: 'wx'});
