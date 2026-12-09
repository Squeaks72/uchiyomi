// Your own BookOrbit link (2026-12-02), for Profile -> Connections. BookOrbit's address, its database and the folder the manga is
// under are the server's (Admin -> Settings -> BookOrbit sync); each person gives only their own BookOrbit login, and the sync
// (lib/bookorbitSync.ts) then keeps their reading in step both ways. Secrets are written, never read back.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, userIdOf } from '../lib/auth';
import { logAudit } from '../lib/audit';
import { getLink, removeLink, saveLink, testLink, withServer } from '../lib/bookorbitSync';

async function view(userId: string) {
  const server = await getLink();
  const mine = await getLink(userId);
  const available = !!(server?.url && server.db_url);
  return {
    // The server has a BookOrbit to link to at all.
    available,
    url: server?.url ?? '',
    // This person's row is the server's own (the admin who set the sync up): its address and database are edited in Admin.
    isServerLink: !!(server && mine && server.user_id === mine.user_id),
    linked: !!(mine?.username && mine.password),
    enabled: !!mine?.enabled,
    username: mine?.username ?? '',
    hasPassword: !!mine?.password,
    lastRun: mine?.last_run ?? null,
    lastResult: mine?.last_result ?? null,
    lastError: (mine as any)?.last_error ?? null,
  };
}

export default async function bookorbitMeRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authenticate);

  app.get('/api/me/bookorbit', async (req) => view(userIdOf(req)!));

  app.put('/api/me/bookorbit', async (req, reply) => {
    const b = z.object({
      enabled: z.boolean().optional(), username: z.string().max(100).optional(), password: z.string().max(1024).optional(),
    }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'bad_request' });
    const server = await getLink();
    if (!server?.url || !server.db_url) return reply.code(409).send({ error: 'not_available', message: 'BookOrbit sync is not set up on this server yet. An admin sets it up in Admin → Settings.' });
    const uid = userIdOf(req)!;
    if (b.data.enabled) {
      const mine = await getLink(uid);
      const username = b.data.username ?? mine?.username;
      const hasPassword = !!(b.data.password || mine?.password);
      if (!username || !hasPassword) return reply.code(400).send({ error: 'bad_request', message: 'Enter your BookOrbit username and password first.' });
    }
    await saveLink(uid, b.data);
    await logAudit('bookorbit_sync.me', { userId: uid, detail: { fields: Object.keys(b.data).filter((k) => k !== 'password'), enabled: b.data.enabled }, req });
    return view(uid);
  });

  /** Tries this person's login against the server's BookOrbit. */
  app.post('/api/me/bookorbit/test', async (req, reply) => {
    const uid = userIdOf(req)!;
    const server = await getLink();
    const mine = await getLink(uid);
    if (!server?.url || !server.db_url) return reply.code(409).send({ ok: false, message: 'BookOrbit sync is not set up on this server yet.' });
    if (!mine?.username || !mine.password) return reply.code(400).send({ ok: false, message: 'Enter your BookOrbit username and password first.' });
    return testLink(withServer(mine, server));
  });

  /** Unlinks: forgets the login and what the sync remembered. The server's own link is removed in Admin, not here. */
  app.delete('/api/me/bookorbit', async (req, reply) => {
    const uid = userIdOf(req)!;
    const server = await getLink();
    if (server?.user_id === uid) return reply.code(409).send({ error: 'server_link', message: 'This is the server\'s own BookOrbit link: change it in Admin → Settings.' });
    await removeLink(uid);
    await logAudit('bookorbit_sync.unlink', { userId: uid, req });
    return view(uid);
  });
}
