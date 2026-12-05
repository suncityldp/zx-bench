import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {extractSubmittedCode} from './extract-next-original803-submitted-code-20261117.mjs';
import {runIsolatedJsonSuite} from '../execution/isolatedJson.js';
import {CONTAINER_IMAGES} from '../execution/containerRunner.js';

const [contractFile, answerFile, outputFile] = process.argv.slice(2);
const contract = JSON.parse(fs.readFileSync(contractFile, 'utf8'));
const code = extractSubmittedCode(fs.readFileSync(answerFile, 'utf8'), 'python', 'review_retention');
let suite, imageId, infrastructureError;
if (code) {
  try {
    imageId = execFileSync('docker', ['image', 'inspect', contract.expectedImageId, '--format', '{{.Id}}'], {
      encoding: 'utf8', windowsHide: true,
    }).trim();
    if (imageId !== contract.expectedImageId) throw new Error('PINNED_PYTHON_IMAGE_MISMATCH');
    CONTAINER_IMAGES.python = imageId;
    const temp = outputFile + '.execution/temp';
    fs.mkdirSync(temp, {recursive: true});
    process.env.TEMP = process.env.TMP = temp;
    const probe = fs.readFileSync(path.join(path.dirname(contractFile), contract.probeFile), 'utf8');
    suite = await runIsolatedJsonSuite(code + '\n' + probe, 'python', {
      protocol: 'isolated-json-v1', entrypoint: 'replay_delivery', cases: contract.cases,
    });
    infrastructureError = suite.infrastructureError;
  } catch (error) {
    infrastructureError = error.message;
  }
}
const businessObserved = !!suite && !infrastructureError && !suite.details.some(row => row.timedOut);
const axis = {records: 0, report: 0};
if (businessObserved) {
  const same = (left, right) => {
    if (left === right) return true;
    if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return false;
    const leftKeys = Object.keys(left);
    return leftKeys.length === Object.keys(right).length &&
      leftKeys.every(key => Object.hasOwn(right, key) && same(left[key], right[key]));
  };
  for (let i = 0; i < contract.cases.length; i++) {
    const detail = suite.details[i], gold = contract.cases[i].expected[0];
    let observed;
    try {
      observed = JSON.parse(detail.actualOutput)[0];
    } catch {
      continue;
    }
    if (!observed?.sourceUnchanged) continue;
    if (same(observed.records, gold.records)) axis.records++;
    if (same(observed.report, gold.report)) axis.report++;
  }
}
const score = businessObserved ? (45 * axis.records + 55 * axis.report) / contract.cases.length : null;
const state = businessObserved ? 'normal_scored' : code ? 'outcome_unknown' : 'unparseable_answer';
fs.writeFileSync(outputFile, JSON.stringify({
  sourceId: contract.sourceId, sourceVersion: contract.sourceVersion, state,
  businessObserved, businessFull: businessObserved ? score === 100 : null,
  businessScore: score, score, axis, formatWeight: 0, parseSucceeded: !!code,
  environmentImageId: imageId, infrastructureError: infrastructureError ?? null, suite,
}, null, 2) + '\n', {flag: 'wx'});
