import Ajv from 'ajv';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { GoContract, GoStateAnswer, GoStateEvidence, GoStateGrade } from '@zxbench/types';
import { snapshotHash } from '../contracts/pack.js';
import { requireGoContract } from './contract.js';
import { GoDatasetError, GO_RULES_VERSION, type GoState } from './state.js';
import { parseGoRawJson } from './strictJson.js';

export const GO_STATE_GRADER_VERSION = 'go_state_tracking_v1' as const;
const validateAnswer = new Ajv({ allErrors: true, strict: true }).compile<GoStateAnswer>({
  type: 'object', additionalProperties: false, required: ['board', 'captures', 'toMove', 'legality'],
  properties: {
    board: { type: 'array', minItems: 9, maxItems: 9, items: { type: 'string', pattern: '^[.BW]{9}$' } },
    captures: { type: 'object', additionalProperties: false, required: ['byBlack', 'byWhite'], properties: {
      byBlack: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
      byWhite: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
    } },
    toMove: { enum: ['B', 'W'] },
    legality: { type: 'array', minItems: 1, maxItems: 82, items: { type: 'object', additionalProperties: false,
      required: ['move', 'legal'], properties: {
        move: { type: 'string', pattern: '^([A-HJ][1-9]|pass)$' }, legal: { type: 'boolean' },
      } } },
  },
});

function scoreValidated(contract: GoContract, state: GoState, output: string): GoStateGrade {
  if (contract.task.kind !== 'state_tracking') throw new GoDatasetError('TASK_KIND', 'State grader requires state_tracking');
  const expected = state.answer(contract.task.legalityProbes);
  const fail = (errors: string[]): GoStateGrade => ({ status: 'measured', protocolValid: false, score: 0,
    axes: { board: 0, captures: 0, toMove: 0, legality: 0 }, expected, errors });
  let data: unknown;
  try {
    if (Buffer.byteLength(output, 'utf8') > 32768) return fail(['OUTPUT_BYTES_LIMIT']);
    data = parseGoRawJson(output);
  } catch (error) { return fail([error instanceof SyntaxError ? 'INVALID_RAW_JSON' : String((error as Error).message)]); }
  if (!validateAnswer(data)) return fail((validateAnswer.errors ?? []).map(e => `${e.instancePath || '/'} ${e.keyword}`));
  const probes = new Set(contract.task.legalityProbes), submitted = new Set(data.legality.map(p => p.move));
  if (data.legality.length !== probes.size || submitted.size !== probes.size || [...submitted].some(p => !probes.has(p))) {
    return fail(['LEGALITY_PROBES_MISMATCH']);
  }
  const answers = new Map(data.legality.map(p => [p.move, p.legal]));
  const axes = { board: isDeepStrictEqual(data.board, expected.board) ? 100 : 0,
    captures: isDeepStrictEqual(data.captures, expected.captures) ? 100 : 0,
    toMove: data.toMove === expected.toMove ? 100 : 0,
    legality: 100 * expected.legality.filter(p => answers.get(p.move) === p.legal).length / probes.size };
  const weights = contract.scoring.stateWeights;
  const score = axes.board * weights.board + axes.captures * weights.captures
    + axes.toMove * weights.toMove + axes.legality * weights.legality;
  return { status: 'measured', protocolValid: true, score, axes, expected, parsed: structuredClone(data), errors: [] };
}
export function gradeGoState(contract: unknown, output: string): GoStateGrade {
  const valid = requireGoContract({ go: contract });
  return scoreValidated(valid.contract, valid.state, output);
}
export function createGoStateEvidence(contract: unknown, rawOutput: string): GoStateEvidence {
  const valid = requireGoContract({ go: contract });
  const content = { schemaVersion: 1 as const, track: 'dsr_go_experimental' as const,
    graderVersion: GO_STATE_GRADER_VERSION, rulesVersion: GO_RULES_VERSION, protocolVersion: 'strict-json-v1' as const,
    contract: valid.contract, contractHash: snapshotHash(valid.contract), stateHash: valid.state.hash(),
    rawOutput, outputHash: createHash('sha256').update(rawOutput, 'utf8').digest('hex'),
    grade: scoreValidated(valid.contract, valid.state, rawOutput) };
  return { ...content, evidenceHash: snapshotHash(content) };
}
/** Recompute from original contract/output; corruption and version drift never become candidate zeroes. */
export function regradeGoStateEvidence(value: GoStateEvidence): GoStateEvidence {
  const { evidenceHash, ...content } = value;
  if (snapshotHash(content) !== evidenceHash) throw new GoDatasetError('EVIDENCE_INTEGRITY', 'Go evidence hash mismatch');
  const recomputed = createGoStateEvidence(value.contract, value.rawOutput);
  if (!isDeepStrictEqual(value, recomputed)) throw new GoDatasetError('EVIDENCE_DRIFT', 'Go rules, grader or frozen evidence changed');
  return recomputed;
}
