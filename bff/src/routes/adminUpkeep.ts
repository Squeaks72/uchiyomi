// Fork (Squeaks72/uchiyomi): Health's tracker reminders, extension matching and backups, and Health's history, snoozes
// and Check again -- out of upstream's routes/admin.ts so the nightly rebase meets fewer fork lines there (audit batch 3,
// 2026-12-21). A child of adminRoutes, so its authenticate / requireAdmin / private-content hooks gate every route here.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one } from '../lib/db';
import { isProvider } from '../lib/trackerProviders';
import { disconnect as disconnectTracker } from '../lib/trackers';
import { notifyUser } from '../lib/push';
import { userIdOf } from '../lib/auth';
import { logAudit } from '../lib/audit';
import { adoptBackup, backupRows } from '../lib/backupExtensions';
import { reloadAll } from '../lib/sources';
import { listExtensions } from '../lib/sources/suwayomi/extensions';
import { norm } from './sources';
import { recheckCheck, RECHECKABLE_CHECKS } from '../lib/health';
import { restoreHealthSummary } from '../lib/healthSummary';
import { HISTORY_DAYS, readHistory, snooze as snoozeHealth, snoozesOf, unsnooze } from '../lib/healthHistory';
import { needExt } from './adminForkShared';

export default async function adminUpkeepRoutes(app: FastifyInstance) {

  // Health → Tracker sync. Only the member can sign in again, so the admin can ask them to (a push to their own devices, naming
  // nothing but the tracker) or drop a connection nobody will renew. Both are audited, and neither touches reading progress.
  const trackerTarget = z.object({ userId: z.string().min(1).max(64), provider: z.string().min(1).max(40) });
  app.post('/api/admin/trackers/remind', async (req, reply) => {
    const b = trackerTarget.safeParse(req.body);
    if (!b.success || !isProvider(b.data.provider)) return reply.code(400).send({ error: 'bad_request' });
    const row = await one<{ username: string }>(
      'SELECT u.username FROM user_trackers t JOIN users u ON u.id = t.user_id WHERE t.user_id = $1 AND t.provider = $2', [b.data.userId, b.data.provider]);
    if (!row) return reply.code(404).send({ error: 'not_found' });
    const sent = await notifyUser(b.data.userId, 'Sign in to your tracker again', `Your ${b.data.provider} connection needs signing in again. Open Profile → Connections.`, '/profile/', 'tracker');
    await logAudit('tracker.remind', { userId: userIdOf(req), detail: { member: row.username, provider: b.data.provider, sent }, req });
    return { ok: true, sent, username: row.username };
  });
  app.post('/api/admin/trackers/disconnect', async (req, reply) => {
    const b = trackerTarget.safeParse(req.body);
    if (!b.success || !isProvider(b.data.provider)) return reply.code(400).send({ error: 'bad_request' });
    const row = await one<{ username: string }>(
      'SELECT u.username FROM user_trackers t JOIN users u ON u.id = t.user_id WHERE t.user_id = $1 AND t.provider = $2', [b.data.userId, b.data.provider]);
    if (!row) return reply.code(404).send({ error: 'not_found' });
    await disconnectTracker(b.data.userId, b.data.provider);
    await logAudit('tracker.disconnect', { userId: userIdOf(req), detail: { member: row.username, provider: b.data.provider, by: 'admin' }, req });
    return { ok: true, username: row.username };
  });

  // The extensions in this server's repositories that would supply the sources a list import could not use (the list
  // carries the exporter's package name, or only a source name for older files). Only reads the catalogue: installing
  // is the catalogue's own install route, pressed per extension by the admin.
  app.post('/api/admin/extensions/match', async (req, reply) => {
    if (needExt(reply)) return;
    const b = z.object({ sources: z.array(z.object({
      source: z.string().min(1).max(200), name: z.string().max(200).nullish(), pkgName: z.string().max(200).nullish(),
    })).max(200) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'bad_request' });
    let all;
    try { all = await listExtensions(); } catch (e) {
      return reply.code(502).send({ error: 'unreachable', message: (e as Error)?.message || 'Could not reach the extension server.' });
    }
    const norm = (n: string) => n.replace(/^tachiyomi:\s*/i, '').replace(/\s\((?:[A-Z]{2,3}(?:-[A-Z]{2,4})?|ALL)\)$/, '').trim().toLowerCase();
    const found = new Map<string, { pkgName: string; name: string; lang: string | null; nsfw: boolean; installed: boolean }>();
    const unmatched: string[] = [];
    for (const s of b.data.sources) {
      const hit = (s.pkgName && all.find((e) => e.pkgName === s.pkgName))
        || (s.name ? all.find((e) => !e.obsolete && norm(e.name) === norm(s.name!)) : undefined);
      if (hit) found.set(hit.pkgName, { pkgName: hit.pkgName, name: hit.name, lang: hit.lang, nsfw: hit.nsfw, installed: hit.installed });
      else unmatched.push(s.name || s.source);
    }
    return { content: [...found.values()], unmatched };
  });

  /**
   * Keep every backup extension (fork): each becomes the admin's -- in Discover, never removed for being unused -- in one call, and
   * the sources are reloaded once. The Extensions panel's "Keep all". A package that is not a backup is theirs already.
   */
  app.post('/api/admin/extensions/backups/keep-all', async (req, reply) => {
    if (needExt(reply)) return;
    const rows = await backupRows();
    let kept = 0;
    for (const [pkg, r] of rows) {
      if (r.state !== 'active' && r.state !== 'trial') continue;
      if (await adoptBackup(pkg, { userId: userIdOf(req), reload: false })) kept++;
    }
    if (kept) await reloadAll().catch(() => null);
    return { ok: true, kept };
  });
  /** What each check said at each stored report, for the last `days` (1-90, default 30): the page's history and sparklines. */
  app.get('/api/admin/health/history', async (req, reply) => {
    const v = z.object({ days: z.coerce.number().int().min(1).max(HISTORY_DAYS).optional() }).safeParse(req.query ?? {});
    if (!v.success) return reply.code(400).send({ error: 'bad_request', message: `days is 1 to ${HISTORY_DAYS}` });
    return { content: await readHistory(v.data.days ?? 30) };
  });
  /**
   * Snooze a check, or findings in it (their `key`, else `series:<id>` / `source:<id>`), for 1, 7 or 30 days
   * (lib/healthHistory.ts): until then they count for no status, banner or push. DELETE ends the check's snoozes -- all of
   * them, or only `findings` ('' is the whole-check snooze). Both answer the check's snoozes as they are now. Audited.
   */
  const snoozeBody = z.object({ days: z.union([z.literal(1), z.literal(7), z.literal(30)]), findings: z.array(z.string().min(1).max(500)).max(500).optional() }).strict();
  const snoozeCheckId = (req: { params: unknown }) => {
    const id = String((req.params as { check?: string }).check ?? '');
    return /^[a-z][a-z-]{0,39}$/.test(id) ? id : null;
  };
  app.post('/api/admin/health/:check/snooze', async (req, reply) => {
    const check = snoozeCheckId(req);
    if (!check) return reply.code(400).send({ error: 'bad_request', message: 'Unknown check' });
    const b = snoozeBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: 'bad_request', message: 'days is 1, 7 or 30' });
    await snoozeHealth(check, b.data.days, b.data.findings, userIdOf(req) ?? null);
    await logAudit('health.snooze', { userId: userIdOf(req), detail: { check, days: b.data.days, findings: b.data.findings?.length ?? 0 }, req });
    await restoreHealthSummary().catch(() => null);
    return { ok: true, check, ...(await snoozesOf(check)) };
  });
  app.delete('/api/admin/health/:check/snooze', async (req, reply) => {
    const check = snoozeCheckId(req);
    if (!check) return reply.code(400).send({ error: 'bad_request', message: 'Unknown check' });
    const b = z.object({ findings: z.array(z.string().max(500)).max(500).optional() }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: 'bad_request', message: 'findings is a list of keys' });
    const ended = await unsnooze(check, b.data.findings);
    if (ended) await logAudit('health.unsnooze', { userId: userIdOf(req), detail: { check, ended }, req });
    await restoreHealthSummary().catch(() => null);
    return { ok: true, check, ended, ...(await snoozesOf(check)) };
  });
  /**
   * Run ONE check again (the Recheck beside a finding): read-only, never stored, so the header summary keeps saying
   * what the last full run said. `check` is null when the check has nothing to report any more.
   */
  app.post('/api/admin/health/recheck', async (req, reply) => {
    const b = z.object({ check: z.enum(RECHECKABLE_CHECKS) }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: 'bad_request', message: b.error.issues[0]?.message ?? 'Bad body' });
    return { generatedAt: new Date().toISOString(), check: await recheckCheck(b.data.check) };
  });
}
