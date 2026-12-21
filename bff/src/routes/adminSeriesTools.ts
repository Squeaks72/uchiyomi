// Fork (Squeaks72/uchiyomi): admin routes on one series that upstream's routes/admin.ts does not have -- a source's web
// page, Fetch names, Ignore this version, Delete from library, Remove from series, Fetch missing and bulk Edit genres.
// Kept out of admin.ts so the nightly upstream rebase meets fewer fork lines there (audit batch 3,
// 2026-12-21). A child of adminRoutes, so its authenticate / requireAdmin / private-content hooks gate every route here.
import { refileSeries } from '../lib/libraryFiling';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { q, one } from '../lib/db';
import { DL_ROOT } from '../lib/library';
import { allWritable } from '../lib/fsGuard';
import { getSeriesRow } from '../lib/libraryAdmin';
import { updateSeries } from '../lib/updater';
import { userIdOf, roleOf } from '../lib/auth';
import { logAudit } from '../lib/audit';
import { isDisabled, blockedNow } from '../lib/sourceHealth';
import { getSource, withTimeout } from '../lib/sources';
import { visibleToAll, viewCtxFor, seriesVisible } from '../lib/visibility';
import { findNameDonors, applyNames } from '../lib/borrowNames';
import { libraryChanged } from '../lib/discoverIdentity';
import { removeNumbers, removedChapters } from '../lib/removedChapters';
import { jobBusy, claimDownloadJob, releaseDownloadJobClaim, startDownloadJob, REFRESH_BUDGET_MS } from './sources';
import type { SourceChapter } from '../lib/sources/types';
import { seriesSourcesFor } from '../lib/seriesSources';
import { bounded } from '../lib/autoFollow';
import { handJournal, settleHand } from '../lib/handUndo';
import { deleteFromLibrary, deletePreview } from '../lib/deleteFromLibrary';
import { scheduleHealthSummaryRefresh } from '../lib/healthSummary';
import { claimSeriesWriter, hideNumbersBody } from './adminForkShared';

export default async function adminSeriesToolRoutes(app: FastifyInstance) {

  /** The web page of this series on one source it follows, as the source itself reports it. `{url}`, or 404 when it has none. */
  app.get('/api/admin/series/:id/sources/:sourceId/url', async (req, reply) => {
    const { id, sourceId } = req.params as { id: string; sourceId: string };
    const follow = (await seriesSourcesFor(id)).find((x) => x.sourceId === sourceId);
    const src = follow ? getSource(follow.sourceId) : null;
    if (!follow || !src) return reply.code(404).send({ error: 'not_found', message: 'That source does not follow this series.' });
    try {
      const sr = await withTimeout(src.getSeries(follow.sourceSeriesId), 20_000);
      if (!sr?.url || !/^https?:\/\//i.test(sr.url)) return reply.code(404).send({ error: 'no_url', message: 'That source gave no web address for this series.' });
      return { url: sr.url };
    } catch { return reply.code(502).send({ error: 'unavailable', message: 'The source did not answer.' }); }
  });

  // "Check for new chapters" for one series. updateSeries downloads synchronously and can run for minutes,
  // so this starts it and returns; the UI polls the status below rather than holding a request open.
  // The "Fetch names" dialog: every source that could name this series' chapters (search), then the names a person approved (apply).
  // Search is bounded (a minute); apply is a plain write. See lib/borrowNames.ts findNameDonors / applyNames.
  app.post('/api/admin/series/:id/names/search', async (req, reply) => {
    const { id } = req.params as { id: string };
    const row = await getSeriesRow(id);
    if (!row) return reply.code(404).send({ error: 'not_found' });
    const only = z.object({ sources: z.array(z.string().max(120)).max(12).optional() }).safeParse(req.body ?? {});
    return findNameDonors(id, { only: only.success ? only.data.sources : undefined });
  });
  app.post('/api/admin/series/:id/names/apply', async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = z.object({
      source: z.string().min(1).max(120),
      names: z.array(z.object({ number: z.number().finite(), name: z.string().max(400) })).max(5000),
    }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'bad_request' });
    const row = await getSeriesRow(id);
    if (!row) return reply.code(404).send({ error: 'not_found' });
    if (jobBusy(row.folder)) return reply.code(409).send({ error: 'busy', message: 'Another task is changing that series.' });
    return applyNames(id, b.data.source, b.data.names);
  });

  /**
   * Ignore this version (2026-12-16, lib/versionBlocks.ts): the chapter row's menu and Health's short-chapter card. The file
   * goes the undoable way (14 days, the answer's `undo`), and that source's version of the chapter is blocked until the
   * source publishes another; Un-ignore puts it back while it can, else lifts the block.
   *
   *   GET  /api/admin/series/:id/version-blocks              `{content: VersionBlock[]}`: the blocks in force
   *   POST /api/admin/series/:id/chapters/ignore-version     `{bookId}` -> `{ok, block, undo}`; 409 `refused` with message
   *   POST /api/admin/series/:id/chapters/unignore-version   `{blockId}` -> `{ok, restored}`; 404, 409 `busy`
   */
  app.get('/api/admin/series/:id/version-blocks', async (req, reply) => {
    const { id } = req.params as { id: string };
    const row = await getSeriesRow(id);
    if (!row) return reply.code(404).send({ error: 'not_found' });
    const { activeBlocks } = await import('../lib/versionBlocks.js');
    return { content: await activeBlocks(id) };
  });

  app.post('/api/admin/series/:id/chapters/ignore-version', async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = z.object({ bookId: z.string().min(1).max(64) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'bad_request', message: 'Which chapter?' });
    const row = await getSeriesRow(id);
    if (!row) return reply.code(404).send({ error: 'not_found' });
    const claim = claimSeriesWriter([id], [row.folder]);
    if (!claim) return reply.code(409).send({ error: 'busy', message: 'Another task is changing that series.' });
    try {
      const { ignoreVersion } = await import('../lib/versionBlocks.js');
      const r = await ignoreVersion(id, b.data.bookId, { userId: userIdOf(req) ?? null, req });
      if ('refused' in r) {
        return reply.code(r.refused.code === 'not_found' ? 404 : 409)
          .send({ error: r.refused.code === 'not_found' ? 'not_found' : 'refused', code: r.refused.code, message: r.refused.message, fix: r.refused.fix });
      }
      return { ok: true, block: r.block, ...(r.undo ? { undo: r.undo } : {}) };
    } finally { claim.release(); }
  });

  app.post('/api/admin/series/:id/chapters/unignore-version', async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = z.object({ blockId: z.string().regex(/^\d{1,18}$/) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'bad_request', message: 'Which ignored version?' });
    const row = await getSeriesRow(id);
    if (!row) return reply.code(404).send({ error: 'not_found' });
    const { unignoreVersion } = await import('../lib/versionBlocks.js');
    const r = await unignoreVersion(id, b.data.blockId, { userId: userIdOf(req) ?? null, req });
    if ('notFound' in r) return reply.code(404).send({ error: 'not_found', message: 'That version is not ignored any more.' });
    if ('busy' in r) return reply.code(409).send({ error: 'busy', message: 'A repair or source check is running. Try again when it ends.' });
    return r;
  });

  /**
   * Delete from library (2026-12-16, lib/deleteFromLibrary.ts): One by one's third choice beside Move and Skip. The series
   * goes from the library, its files moved into .uchiyomi-undo/, everything about it kept in the undo journal for two
   * weeks under a `hand:delete-series` run; Uchiyomi's tracker links go, the trackers themselves are never called.
   * Library grants hold: the admin must be able to see the series, and a private one only its owner deletes (404 / 403).
   *
   *   GET  /api/admin/series/:id/delete-from-library   what the confirmation shows: `{id, title, files, bytes, outside}`
   *   POST /api/admin/series/:id/delete-from-library   `{ok, title, files, bytes, undo: {runId, done, undone, total}}`;
   *                                                    409 `refused` with message (and fix) when nothing was changed
   */
  const mayDeleteSeries = async (req: FastifyRequest, id: string): Promise<'ok' | 'not_found' | 'forbidden'> => {
    const uid = userIdOf(req);
    if (!(await seriesVisible(id, await viewCtxFor(uid, roleOf(req))))) return 'not_found';
    const row = await one<{ is_private: boolean; owner_user_id: string | null }>('SELECT is_private, owner_user_id FROM lib_series WHERE id = $1', [id]);
    if (!row) return 'not_found';
    return row.is_private && row.owner_user_id !== uid ? 'forbidden' : 'ok';
  };
  app.get('/api/admin/series/:id/delete-from-library', async (req, reply) => {
    const { id } = req.params as { id: string };
    const may = await mayDeleteSeries(req, id);
    if (may !== 'ok') return reply.code(may === 'forbidden' ? 403 : 404).send({ error: may });
    const p = await deletePreview(id);
    if (!p) return reply.code(404).send({ error: 'not_found' });
    return p;
  });
  app.post('/api/admin/series/:id/delete-from-library', async (req, reply) => {
    const { id } = req.params as { id: string };
    const may = await mayDeleteSeries(req, id);
    if (may !== 'ok') return reply.code(may === 'forbidden' ? 403 : 404).send({ error: may });
    const owned = await q<{ id: string; folder: string }>('SELECT id, folder FROM lib_series WHERE id = $1 OR merged_into = $1 ORDER BY id', [id]);
    const claim = claimSeriesWriter(owned.map((s) => s.id), owned.map((s) => s.folder));
    if (!claim) return reply.code(409).send({ error: 'busy', message: 'Another task is changing that series.' });
    try {
      const startedAt = Date.now();
      const journal = await handJournal(null);
      const r = await deleteFromLibrary(id, { ctx: journal, userId: userIdOf(req) ?? null, req });
      if ('refused' in r) {
        if (r.refused === 'not_found') return reply.code(404).send({ error: 'not_found' });
        return reply.code(409).send({ error: 'refused', reason: r.refused, message: r.message, ...(r.fix ? { fix: r.fix } : {}) });
      }
      const undo = await settleHand(journal, { action: 'delete-series', userId: userIdOf(req) ?? null, seriesId: id, startedAt, label: r.title });
      libraryChanged();
      scheduleHealthSummaryRefresh();
      return { ok: true, title: r.title, files: r.files, bytes: r.bytes, ...(undo ? { undo } : {}) };
    } finally { claim.release(); }
  });

  /**
   * Fork: Remove from series (lib/removedChapters.ts) -- hide the numbers AND delete their files, download folder only, by
   * Delete from server's rules; recorded as removed, so the series page's Removed chapters can restore them (with
   * /chapters/unhide, which makes the removal's tombstones fetchable again). Under the series' folder-writer claim, as
   * Delete from server is: nothing lands in the folder while its files go. 200 `{removed, skipped, applied, bytes}`.
   */
  app.post('/api/admin/series/:id/chapters/remove', async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = z.object({ numbers: hideNumbersBody }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'bad_request' });
    const row = await getSeriesRow(id);
    if (!row) return reply.code(404).send({ error: 'not_found' });
    const claim = claimSeriesWriter([id], [row.folder]);
    if (!claim) return reply.code(409).send({ error: 'busy', message: 'Another task is changing that series.' });
    try {
      const r = await removeNumbers(id, b.data.numbers, { userId: userIdOf(req), req });
      if ('refused' in r) {
        if (typeof r.refused === 'object') return reply.code(409).send({ error: 'refused', message: r.refused.reason, fix: r.refused.fix });
        return r.refused === 'not_found' ? reply.code(404).send({ error: 'not_found' }) : reply.code(409).send({ error: r.refused });
      }
      return { ok: true, removed: r.removed, skipped: r.skipped, applied: r.applied, bytes: r.bytes };
    } finally { claim.release(); }
  });

  /** Fork: the numbers removed from a series (Remove from series), lowest first, with what each one is: Removed chapters. */
  app.get('/api/admin/series/:id/chapters/removed', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!(await getSeriesRow(id))) return reply.code(404).send({ error: 'not_found' });
    return { content: await removedChapters(id) };
  });

  /**
   * Fetch chapters the library is MISSING, from whichever source can serve them (Health → Chapters that would not download,
   * "Fetch now"). The chapter is taken from the series' listing as the sweep takes it -- its chosen copy -- and goes through
   * the same download job as every fetch, which falls to the other sources the series follows when the first refuses or
   * serves it short, and writes the best copy it was served with placeholders for the missing pages when none has it
   * whole. So this is "try again, from everywhere", not a second download path: the listing is refreshed first, a source
   * the series does not follow is never asked, and a source in a cooldown or switched off is reported, not hammered.
   */
  app.post('/api/admin/series/:id/chapters/fetch-missing', async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = z.object({ numbers: z.array(z.number().finite().min(-1000).max(100000)).min(1).max(20) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'bad_request' });
    const s = await one<any>(
      `SELECT id, title, folder, summary, author, genres, web, status, source_id FROM lib_series WHERE id = $1 AND ${visibleToAll('lib_series')}`, [id]);
    if (!s) return reply.code(404).send({ error: 'not_found' });
    if (jobBusy(s.folder)) return reply.code(409).send({ error: 'busy', message: 'A download for that series is already running.' });
    await withTimeout(updateSeries(id, 0), REFRESH_BUDGET_MS).catch(() => {});
    const listed = new Map((await q<{ number: number; source_id: string; status: string; chosen: SourceChapter }>(
      'SELECT number, source_id, status, chosen FROM series_listing WHERE series_id = $1 AND number = ANY($2::real[])',
      [id, b.data.numbers],
    )).map((r) => [Number(r.number), r]));
    const followed = new Set([
      ...(s.source_id ? [s.source_id as string] : []),
      ...(await q<{ source_id: string }>('SELECT source_id FROM series_sources WHERE series_id = $1', [id]).catch(() => [])).map((r) => r.source_id),
    ]);
    const skipped: Array<{ number: number; reason: string }> = [];
    const chapters: Array<SourceChapter> = [];
    for (const n of [...new Set(b.data.numbers)]) {
      const l = listed.get(n);
      if (!l) { skipped.push({ number: n, reason: 'not_listed' }); continue; }
      if (l.status === 'blocked') { skipped.push({ number: n, reason: 'blocked_group' }); continue; }
      if (!followed.has(l.source_id) || !getSource(l.source_id) || await isDisabled(l.source_id).catch(() => false)) { skipped.push({ number: n, reason: 'source_unavailable' }); continue; }
      if (await blockedNow(l.source_id).catch(() => null)) { skipped.push({ number: n, reason: 'cooldown' }); continue; }
      chapters.push({ ...l.chosen, source: l.source_id });
    }
    if (!chapters.length) return reply.code(409).send({ error: 'nothing_to_fetch', message: 'None of those chapters can be fetched right now.', skipped });
    const w = await allWritable([DL_ROOT]);
    if (!w.ok) return reply.code(409).send({ error: 'refused', message: w.reason, fix: w.fix });
    const claim = claimDownloadJob(s.folder, id);
    if (!claim) return reply.code(409).send({ error: 'busy', message: 'Another task is changing that series.' });
    try {
      await logAudit('series.chapters_fetch_missing', { userId: userIdOf(req), detail: { id, title: s.title, numbers: chapters.map((c) => c.number), skipped }, req });
      const { total } = startDownloadJob({
        origin: 'fetch', folder: s.folder, title: s.title, seriesId: id,
        chapters: chapters.sort((a, c) => a.number - c.number),
        meta: { series: s.title, summary: s.summary, author: s.author, genres: s.genres, url: s.web, status: s.status },
        by: userIdOf(req),
      }, claim);
      return { ok: true, started: true, folder: s.folder, total, skipped };
    } finally {
      releaseDownloadJobClaim(claim);
    }
  });

  // Add and/or remove genres on a whole selection. Written to series_overrides, the layer a scan never overwrites.
  app.post('/api/admin/series/bulk/genres', async (req, reply) => {
    const g = z.string().trim().min(1).max(60);
    const b = z.object({
      seriesIds: z.array(z.string().min(1).max(64)).min(1).max(500),
      add: z.array(g).max(30).default([]),
      remove: z.array(g).max(30).default([]),
    }).safeParse(req.body);
    if (!b.success || (!b.data.add.length && !b.data.remove.length)) return reply.code(400).send({ error: 'bad_request' });
    const rows = await q<{ id: string; genres: string[] }>(
      `SELECT s.id, COALESCE(NULLIF(o.genres, '{}'::text[]), s.genres, '{}') AS genres
         FROM lib_series s LEFT JOIN series_overrides o ON o.series_id = s.id
        WHERE s.id = ANY($1) AND ${visibleToAll('s')}`, [b.data.seriesIds]);
    const drop = new Set(b.data.remove.map((x) => x.toLowerCase()));
    let applied = 0;
    for (const r of rows) {
      const have = new Set(r.genres.map((x) => x.toLowerCase()));
      const next = [...r.genres.filter((x) => !drop.has(x.toLowerCase())), ...b.data.add.filter((x) => !have.has(x.toLowerCase()) && !drop.has(x.toLowerCase()))];
      if (next.length === r.genres.length && next.every((x, i) => x === r.genres[i])) continue;
      await q(`INSERT INTO series_overrides (series_id, genres) VALUES ($1, $2::text[])
               ON CONFLICT (series_id) DO UPDATE SET genres = $2::text[], updated_at = now()`, [r.id, next]);
      applied++;
    }
    await logAudit('series.genres_bulk', { userId: userIdOf(req), detail: { n: rows.length, add: b.data.add, remove: b.data.remove }, req });
    if (applied) void refileSeries({ ids: rows.map((r) => r.id) }).catch(() => {});
    return { applied, skipped: b.data.seriesIds.length - rows.length };
  });
}
