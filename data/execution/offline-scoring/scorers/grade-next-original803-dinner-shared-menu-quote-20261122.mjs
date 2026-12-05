import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {extractSubmittedCode} from './extract-next-original803-submitted-code-20261117.mjs';
import {runIsolatedJsonSuite} from '../execution/isolatedJson.js';
import {CONTAINER_IMAGES} from '../execution/containerRunner.js';

const [contractFile, answerFile, outputFile] = process.argv.slice(2);
const contract = JSON.parse(fs.readFileSync(contractFile, 'utf8'));
const code = extractSubmittedCode(fs.readFileSync(answerFile, 'utf8'), 'python', 'prepare_dinner');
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
const axes = {actualMeal: 0, recommendation: 0, negativeEarlierOmission: 0};
if (businessObserved) {
  for (let i = 0; i < contract.cases.length; i++) {
    let actual;
    try {
      actual = JSON.parse(suite.details[i].actualOutput)[0];
    } catch {
      continue;
    }
    const expected = contract.cases[i].expected[0];
    if (expected.negative === true && actual?.negative === true) axes.negativeEarlierOmission++;
    if (actual?.sourceUnchanged !== true) continue;
    if (actual.actualMeal === true) axes.actualMeal++;
    if (actual.recommendation === true) axes.recommendation++;
  }
}
const score = businessObserved ? (55 * axes.actualMeal + 45 * axes.recommendation) / contract.cases.length : null;
const state = businessObserved ? 'normal_scored' : code ? 'outcome_unknown' : 'unparseable_answer';
fs.writeFileSync(outputFile, JSON.stringify({
  sourceId: contract.sourceId, sourceVersion: contract.sourceVersion, state,
  businessObserved, businessFull: businessObserved ? score === 100 : null,
  businessScore: score, score, axes, formatWeight: 0, parseSucceeded: !!code,
  environmentImageId: imageId, infrastructureError: infrastructureError ?? null, suite,
}, null, 2) + '\n', {flag: 'wx'});
