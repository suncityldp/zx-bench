import type { FastifyInstance } from 'fastify';
import { OfficeArchive, OfficeArchiveError } from './archive.js';

export async function registerOfficeRoutes(app: FastifyInstance, archive = new OfficeArchive()) {
  const handle = async (reply: any, fn: () => Promise<unknown>) => {
    reply.header('Cache-Control', 'no-store'); reply.header('X-Content-Type-Options', 'nosniff');
    try { return { success: true, data: await fn() }; }
    catch (error) {
      const code = error instanceof OfficeArchiveError ? error.code : 'OFFICE_ARCHIVE_UNAVAILABLE';
      return reply.code(code === 'OFFICE_NOT_FOUND' ? 404 : code === 'OFFICE_EVIDENCE_INVALID' ? 409 : 503)
        .send({ success:false, error:code });
    }
  };
  app.get('/api/office/reports', async (_req, reply) => handle(reply, () => archive.reports()));
  app.get<{Params:{id:string}}>('/api/office/reports/:id', async (req, reply) => handle(reply, () => archive.report(req.params.id)));
  app.get<{Params:{id:string;fileId:string}}>('/api/office/reports/:id/files/:fileId', async (req, reply) => {
    // Never serve raw HTML or executable content; file ids come only from verified report projections.
    return handle(reply, async () => {
      const file = await archive.file(req.params.id, req.params.fileId);
      reply.header('Content-Disposition', `attachment; filename="office-evidence"; filename*=UTF-8''${encodeURIComponent(file.name)}`);
      reply.header('X-Evidence-SHA256', file.sha256);
      return reply.type('application/octet-stream').send(file.bytes);
    });
  });
}
