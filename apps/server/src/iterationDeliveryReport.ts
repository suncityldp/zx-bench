import {runtimeResource} from '../../../scripts/runtime-resource.mjs';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import type {FastifyInstance} from 'fastify';

const snapshots = [
  ['v1', '540ad6677f812501bb839f69c67bf496da9461390ccd9d9f45af38fb51f2ad39'],
  ['v2', 'ddd04fc15764255cf8f76ffa012e16b0cbfb76bf4b57bfb520117610073729ac'],
  ['v3', '4e3cb22274d0d25ca1d05473ac12e5372aae7de39bfd7b462354384a5ad051ac'],
] as const;

export function registerIterationDeliveryReportRoutes(app: FastifyInstance) {
  for (const [version, pin] of snapshots) {
    app.get(`/api/iteration-delivery/20261028-${version}/report/export`, async (_request, reply) => {
      const bytes = fs.readFileSync(runtimeResource(`data/evidence/iteration-delivery-report-20261028/${version}/report.json`));
      if (createHash('sha256').update(bytes).digest('hex') !== pin) {
        return reply.code(409).send({error: 'ITERATION_REPORT_SNAPSHOT_CHANGED'});
      }
      return reply.header('Cache-Control', 'no-store')
        .header('Content-Disposition', `attachment; filename="zxbench-next-iteration-delivery-20261028-${version}.json"`)
        .type('application/json; charset=utf-8').send(bytes);
    });
  }
}
