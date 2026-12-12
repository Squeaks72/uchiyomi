/**
 * Admin → Comics (fork; lib/comics): settings, the followed runs, their issues, searching and grabbing by hand, the
 * calendar. Registered from inside routes/admin.ts after its `authenticate` + `requireAdmin` hooks, so every route is
 * admin-only. Secrets are written, never read back.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { userIdOf } from '../lib/auth';
import { logAudit } from '../lib/audit';
import { one } from '../lib/db';
import { comicsConfig, comicsSettingsView, saveComicsSettings, SOURCES } from '../lib/comics/settings';
import { checkServices } from '../lib/comics/check';
import { syncComicsSource } from '../lib/comics/source';
import { searchRuns } from '../lib/comics/metadata';
import {
  calendar, comicsTick, followRun, grab, refreshRun, runIssuesView, runsOverview, scanInbox, searchIssue,
  setIssueState, setRunOptions, unfollowRun,
} from '../lib/comics';

const url = z.string().max(300).refine((v) => !v.trim() || /^https?:\/\//i.test(v.trim()), 'The address must start with http:// or https://.');
const secret = z.string().max(1024);
const source = z.enum(SOURCES);
const want = z.enum(['new', 'all', 'off']);
const SeriesParams = z.object({ seriesId: z.string().min(1).max(64) });
const IssueParams = z.object({ id: z.string().uuid() });

export default async function comicsRoutes(app: FastifyInstance) {
  app.get('/api/admin/comics/settings', async () => comicsSettingsView());

  app.put('/api/admin/comics/settings', async (req, reply) => {
    const b = z.object({
      enabled: z.boolean().optional(), metronUser: z.string().max(150).optional(), metronPassword: secret.optional(),
      comicvineKey: secret.optional(), shelfmarkUrl: url.optional(), shelfmarkKey: secret.optional(), prowlarrUrl: url.optional(),
      prowlarrKey: secret.optional(), prowlarrIndexers: z.array(z.number().int()).max(100).optional(), sabUrl: url.optional(),
      sabKey: secret.optional(), sabCategory: z.string().max(100).optional(),
      sabPathFrom: z.string().max(500).optional(), sabPathTo: z.string().max(500).optional(),
      inboxDir: z.string().max(500).refine((v) => !v.trim() || v.trim().startsWith('/'), 'The drop folder must be a full path inside the container (starting with /).').optional(),
      sourceOrder: z.array(source).max(10).optional(), sourcesOff: z.array(source).max(10).optional(),
    }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'bad_request', message: b.error.issues[0]?.message });
    await saveComicsSettings(b.data);
    // The Comics source in Discover comes and goes with the switch and the metadata accounts.
    await syncComicsSource().catch(() => {});
    const secrets = ['metronPassword', 'comicvineKey', 'shelfmarkKey', 'prowlarrKey', 'sabKey'];
    await logAudit('comics.settings', { userId: userIdOf(req), detail: { fields: Object.keys(b.data).filter((k) => !secrets.includes(k)), secrets: Object.keys(b.data).filter((k) => secrets.includes(k)) }, req });
    return comicsSettingsView();
  });

  app.post('/api/admin/comics/test', async () => checkServices(await comicsConfig()));

  app.get('/api/admin/comics/lookup', async (req, reply) => {
    const p = z.object({ name: z.string().min(1).max(200) }).safeParse(req.query);
    if (!p.success) return reply.code(400).send({ error: 'bad_request' });
    return { results: await searchRuns(await comicsConfig(), p.data.name).catch(() => []) };
  });

  app.get('/api/admin/comics/runs', async () => ({ runs: await runsOverview() }));

  app.post('/api/admin/comics/runs', async (req, reply) => {
    const b = z.object({
      seriesId: z.string().max(64).optional(), title: z.string().max(200).default(''), year: z.number().int().min(1900).max(2100).nullable().optional(),
      publisher: z.string().max(200).nullable().optional(), provider: z.enum(['metron', 'comicvine']).nullable().optional(),
      providerId: z.number().int().positive().nullable().optional(), want: want.optional(),
    }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'bad_request' });
    try {
      const seriesId = await followRun(b.data, req.log);
      await logAudit('comics.follow', { userId: userIdOf(req), detail: { seriesId, title: b.data.title, provider: b.data.provider ?? null }, req });
      return { seriesId };
    } catch (e) {
      return reply.code(400).send({ error: 'bad_request', message: (e as Error).message });
    }
  });

  app.get('/api/admin/comics/runs/:seriesId', async (req, reply) => {
    const p = SeriesParams.safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: 'bad_request' });
    const run = (await runsOverview(p.data.seriesId))[0] ?? null;
    return { run, issues: run ? await runIssuesView(p.data.seriesId) : [] };
  });

  app.patch('/api/admin/comics/runs/:seriesId', async (req, reply) => {
    const p = SeriesParams.safeParse(req.params);
    const b = z.object({
      want: want.optional(), names: z.array(z.string().max(200)).max(20).optional(), runYear: z.number().int().min(1900).max(2100).nullable().optional(),
      metronId: z.number().int().positive().nullable().optional(), cvId: z.number().int().positive().nullable().optional(),
    }).safeParse(req.body);
    if (!p.success || !b.success) return reply.code(400).send({ error: 'bad_request' });
    await setRunOptions(p.data.seriesId, b.data);
    return { ok: true };
  });

  app.delete('/api/admin/comics/runs/:seriesId', async (req, reply) => {
    const p = SeriesParams.safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: 'bad_request' });
    await unfollowRun(p.data.seriesId);
    await logAudit('comics.unfollow', { userId: userIdOf(req), detail: { seriesId: p.data.seriesId }, req });
    return { ok: true };
  });

  app.post('/api/admin/comics/runs/:seriesId/refresh', async (req, reply) => {
    const p = SeriesParams.safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: 'bad_request' });
    return refreshRun(p.data.seriesId);
  });

  app.post('/api/admin/comics/issues/:id/search', async (req, reply) => {
    const p = IssueParams.safeParse(req.params);
    const b = z.object({ source: source.optional() }).safeParse(req.body ?? {});
    if (!p.success || !b.success) return reply.code(400).send({ error: 'bad_request' });
    const r = await searchIssue(p.data.id, b.data.source);
    r.results.sort((a, b2) => b2.score - a.score);
    return r;
  });

  app.post('/api/admin/comics/issues/:id/grab', async (req, reply) => {
    const p = IssueParams.safeParse(req.params);
    const b = z.object({
      source, key: z.string().max(1000), title: z.string().max(1000), size: z.number().nullable().optional(),
      ref: z.record(z.string(), z.unknown()), score: z.number().nullable().optional(),
    }).safeParse(req.body);
    if (!p.success || !b.success) return reply.code(400).send({ error: 'bad_request' });
    const issue = await one('SELECT id FROM comic_issues WHERE id = $1', [p.data.id]);
    if (!issue) return reply.code(404).send({ error: 'not_found' });
    try {
      const how = await grab(p.data.id, { source: b.data.source, key: b.data.key, title: b.data.title, size: b.data.size ?? null, ref: b.data.ref }, b.data.score ?? null);
      await logAudit('comics.grab', { userId: userIdOf(req), detail: { issue: p.data.id, source: b.data.source, title: b.data.title, how }, req });
      return { result: how };
    } catch (e) {
      return reply.code(502).send({ error: 'fetch_failed', message: (e as Error).message });
    }
  });

  app.put('/api/admin/comics/issues/:id/state', async (req, reply) => {
    const p = IssueParams.safeParse(req.params);
    const b = z.object({ action: z.enum(['want', 'ignore', 'reset']) }).safeParse(req.body);
    if (!p.success || !b.success) return reply.code(400).send({ error: 'bad_request' });
    await setIssueState(p.data.id, b.data.action);
    return { ok: true };
  });

  app.get('/api/admin/comics/calendar', async (req, reply) => {
    const p = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), days: z.coerce.number().int().min(1).max(92).optional() }).safeParse(req.query);
    if (!p.success) return reply.code(400).send({ error: 'bad_request' });
    const from = p.data.from ?? new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
    return calendar(from, p.data.days ?? 35);
  });

  app.post('/api/admin/comics/run', async (req) => {
    void comicsTick(req.log).catch((e) => req.log.warn(`comics: ${(e as Error).message}`));
    return { started: true };
  });

  app.post('/api/admin/comics/inbox', async (req) => scanInbox(req.log));
}
