/**
 * One by one (2026-12-14, lib/oneByOne.ts): the Replace dialog's step that moves a source's series a series at a time.
 *
 * Registered from inside routes/admin.ts, after its `authenticate` + `requireAdmin` hooks, as routes/findSources.ts is:
 * admin-only structurally. Read-only: a move is POST /api/admin/series/:id/attach-source.
 *
 *   GET /api/admin/sources/:id/one-by-one                       the queue: `{source, series[], targets[]}`
 *   GET /api/admin/series/:id/one-by-one?sources=a,b[&q=words]  one series' candidates on those sources, in that order:
 *                                                               `{series, candidates[], asked[]}`; 404 for a series this
 *                                                               admin may not see
 *   GET /api/admin/sources/:id/turn-off-preview                 Turn off's question (2026-12-16, lib/soleSource.ts):
 *                                                               `{uses, sole[]}`, the series that have no other working
 *                                                               source and stop updating
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { userIdOf, roleOf } from '../lib/auth';
import { seriesVisible, viewCtxFor } from '../lib/visibility';
import { oneByOneCandidates, oneByOneQueue } from '../lib/oneByOne';
import { seriesAndChapters } from './sources';
import { turnOffPreview } from '../lib/soleSource';

export default async function oneByOneRoutes(app: FastifyInstance) {
  app.get('/api/admin/sources/:id/one-by-one', async (req) => {
    const { id } = req.params as { id: string };
    return oneByOneQueue(id, await viewCtxFor(userIdOf(req), roleOf(req)));
  });

  app.get('/api/admin/sources/:id/turn-off-preview', async (req) => {
    const { id } = req.params as { id: string };
    return turnOffPreview(id);
  });

  app.get('/api/admin/series/:id/one-by-one', async (req, reply) => {
    const { id } = req.params as { id: string };
    const p = z.object({ sources: z.string().max(4000).optional(), q: z.string().max(300).optional() }).safeParse(req.query ?? {});
    if (!p.success) return reply.code(400).send({ error: 'bad_request' });
    const ctx = await viewCtxFor(userIdOf(req), roleOf(req));
    if (!(await seriesVisible(id, ctx))) return reply.code(404).send({ error: 'not_found' });
    const sources = (p.data.sources ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 12);
    const out = await oneByOneCandidates(id, sources, ctx, { term: p.data.q, lookup: seriesAndChapters });
    if (!out) return reply.code(404).send({ error: 'not_found' });
    return out;
  });
}
