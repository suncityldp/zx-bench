import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, createHmac } from 'node:crypto';
import { hashScenarioShort } from '../packages/core/dist/contracts/canonicalize.js';
import { resolvePrivateHoldoutRoot, PRIVATE_HOLDOUT_POLICY_VERSION } from '../packages/core/dist/contracts/privateHoldout.js';

const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
let targetArg;
let hmacKeyArg = process.env.ZXB_HOLDOUT_HMAC_KEY || '';
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--hmac-key' && args[i + 1]) {
    hmacKeyArg = args[++i];
  } else if (!args[i].startsWith('-') && !targetArg) {
    targetArg = args[i];
  }
}

const root = targetArg ? path.resolve(targetArg) : process.env.ZXB_PRIVATE_HOLDOUT_ROOT;
if (!root) {
  console.error('Usage: node scripts/init-private-holdout.mjs <out-of-repo-dir> [--hmac-key <secret>] (or set ZXB_PRIVATE_HOLDOUT_ROOT)');
  process.exit(2);
}

const check = resolvePrivateHoldoutRoot({ envRoot: root, repoRoot });
if (!check.ok || !check.rootPath) {
  console.error(check.reason);
  process.exit(2);
}

fs.mkdirSync(check.rootPath, { recursive: true });
const credentialId = `ZXB-HOLDOUT-${new Date().toISOString().slice(0, 10)}`;
const canaryTokens = [
  'ZXB_CANARY_PRIV_9F2A_ALPHA',
  'ZXB_CANARY_PRIV_4C8E_BETA',
];

const sampleScenarios = [
  {
    id: 'PRIV-RM-HOLDOUT-001',
    dimension: 'reasoning_math',
    category: 'private_holdout_crt',
    difficulty: 'hard',
    language: 'zh',
    locale: 'zh-CN',
    status: 'valid',
    tier: 'blind_holdout',
    outputPolicy: 'raw_only',
    grader: 'structured_contract',
    graderVersion: 'structured_contract_v2',
    scenarioVersion: '4.0.0-private-v1',
    holdoutPartition: 'private',
    canary: canaryTokens[0],
    promptTemplate: `[CONFIDENTIAL_HOLDOUT] ${canaryTokens[0]} Compute minimal non-negative x satisfying x ≡ 2 (mod 5), x ≡ 4 (mod 7), x ≡ 1 (mod 9). Output JSON {"x": integer}.`,
    scoring: { type: 'schema_compliance' },
    requirements: {
      format: 'json',
      dialect: '2020-12',
      formatAssertions: true,
      family: 'A',
      output_policy: 'raw_only',
      schema: {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        required: ['x'],
        additionalProperties: false,
        properties: { x: { type: 'integer' } },
      },
      assertions: [{ pointer: '/x', expected: 172, description: 'Exact CRT answer' }],
    },
    hiddenTests: [{ id: 'priv-ht-1', expected: 172 }],
    referenceSolution: '{"x":172}',
  },
];
sampleScenarios[0].scenarioHash = hashScenarioShort(sampleScenarios[0]);

const scenariosPath = path.join(check.rootPath, 'scenarios.json');
const scenariosRaw = JSON.stringify(sampleScenarios, null, 2) + '\n';
fs.writeFileSync(scenariosPath, scenariosRaw, 'utf8');

const scenariosSha256 = sha256(scenariosRaw);
const sigMessage = `${credentialId}:${scenariosSha256}:${PRIVATE_HOLDOUT_POLICY_VERSION}`;
const signatureAlgorithm = hmacKeyArg ? 'hmac-sha256' : 'sha256-unkeyed';
const credentialSignatureSha256 = hmacKeyArg
  ? createHmac('sha256', hmacKeyArg).update(sigMessage, 'utf8').digest('hex')
  : sha256(sigMessage);
const manifest = {
  policyVersion: PRIVATE_HOLDOUT_POLICY_VERSION,
  packId: 'zxbench-private-holdout-sample-v1',
  scenariosFile: 'scenarios.json',
  scenariosSha256,
  credentialId,
  credentialSignatureSha256,
  signatureAlgorithm,
  canaryTokens,
  createdAt: new Date().toISOString(),
  count: sampleScenarios.length,
};
fs.writeFileSync(path.join(check.rootPath, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ initialized: true, rootPath: check.rootPath, signatureAlgorithm, count: manifest.count, scenariosSha256 }, null, 2));
