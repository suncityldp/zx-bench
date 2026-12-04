import {runtimeResource} from '../../../scripts/runtime-resource.mjs';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import type {FastifyInstance} from 'fastify';

export const XING_COMPLETION_REPORT_VERSION = 'xing-iq4nl-20261023-current-v1';
const root = runtimeResource('data/evidence/xing-current-completion-export-20261027/v1');
const receiptPin = 'b141c4276af33d0ee3a81a7e98f07d4b57fa2f1ca19c8c8578e9bd4bd9e5041a';
const formats = {
  csv: {name: 'sources-803.csv', type: 'text/csv; charset=utf-8'},
  zip: {name: 'xing-current-completion-803.zip', type: 'application/zip'},
  json: {name: 'source-completion.json', type: 'application/json; charset=utf-8'},
} as const;
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** Fixed historical evidence only. No run ID, database, provider or upload input.
 * Completion declarations and scoped artifact reviews stay separate in the files.
 */
export function loadXingHistoricalCompletionExport(format: keyof typeof formats) {
  const receiptBytes = fs.readFileSync(root + '/verification.json');
  if (hash(receiptBytes) !== receiptPin) throw Error('HISTORICAL_COMPLETION_BINDING_CHANGED');
  const receipt = JSON.parse(receiptBytes.toString('utf8'));
  if (receipt.sources !== 803 || receipt.adoptedExecutions !== 920 || receipt.formalPhase2Complete !== false ||
      receipt.formalDifficultyQualified !== false || receipt.newModelOrScorerCalls !== 0)
    throw Error('HISTORICAL_COMPLETION_BINDING_CHANGED');
  const selected = formats[format];
  const file = root + '/' + selected.name;
  const evidence = receipt.outputs.find((r: {path: string}) => r.path.replaceAll('\\', '/') === file);
  if (!evidence) throw Error('HISTORICAL_COMPLETION_BINDING_CHANGED');
  const bytes = fs.readFileSync(file);
  if (hash(bytes) !== evidence.sha256 || bytes.length !== evidence.bytes)
    throw Error('HISTORICAL_COMPLETION_BINDING_CHANGED');
  return {...selected, bytes, sha256: evidence.sha256};
}

export function registerXingHistoricalCompletionReportRoutes(app: FastifyInstance) {
  app.get<{Params: {version: string}; Querystring: {format?: string}}>(
    '/api/historical-completion/:version/export', async (request, reply) => {
      if (request.params.version !== XING_COMPLETION_REPORT_VERSION)
        return reply.code(404).send({error: 'HISTORICAL_COMPLETION_VERSION_NOT_FOUND'});
      const format = request.query.format ?? 'zip';
      if (!Object.hasOwn(formats, format))
        return reply.code(400).send({error: 'HISTORICAL_COMPLETION_FORMAT_UNSUPPORTED'});
      try {
        const file = loadXingHistoricalCompletionExport(format as keyof typeof formats);
        return reply.type(file.type).header('Content-Disposition', `attachment; filename="${file.name}"`)
          .header('Cache-Control', 'no-store').header('X-Content-SHA256', file.sha256).send(file.bytes);
      } catch {
        return reply.code(409).send({error: 'HISTORICAL_COMPLETION_BINDING_REVOKED'});
      }
    });
}
