/**
 * Small read-mostly routes for the admin console (2026-12-02 UX pass), kept out of routes/admin.ts so the fork's nightly
 * rebase onto upstream touches one registration line there. Registered from inside routes/admin.ts after its
 * `authenticate` + `requireAdmin` hooks, like unmapped.ts, so every route here is admin-only structurally.
 *
 * - GET /api/admin/backups: the nightly backup's runs on disk (date, size, files), read-only. A server install has no
 *   restore button; the page says how to restore by hand from these.
 * - DELETE /api/admin/users/:id/tokens: every API and OPDS token of one account, the way a removed password takes them.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { q } from '../lib/db';
import { REFRESH_COOKIE, userIdOf, validateRefreshToken } from '../lib/auth';
import { logAudit } from '../lib/audit';
import { listBackups } from '../lib/backup';

/** The caller's own refresh-token row id, as /auth/sessions finds it: null without a live session cookie (an API token). */
export async function callerSession(req: FastifyRequest): Promise<string | null> {
  const token = (req.cookies as Record<string, string | undefined> | undefined)?.[REFRESH_COOKIE];
  if (!token) return null;
  return (await validateRefreshToken(token).catch(() => null))?.id ?? null;
}

export default async function adminConsoleRoutes(app: FastifyInstance) {
  app.get('/api/admin/backups', async () => listBackups());

  app.delete('/api/admin/users/:id/tokens', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!/^[0-9a-f-]{36}$/i.test(id)) return reply.code(400).send({ error: 'bad_request', message: 'Not an account id.' });
    const api = await q<{ id: string }>('DELETE FROM api_tokens WHERE user_id = $1 RETURNING id', [id]);
    const opds = await q<{ user_id: string }>('DELETE FROM opds_tokens WHERE user_id = $1 RETURNING user_id', [id]);
    await logAudit('user.tokens_revoke', { userId: userIdOf(req), detail: { id, api: api.length, opds: opds.length }, req });
    return { ok: true, api: api.length, opds: opds.length };
  });
}
