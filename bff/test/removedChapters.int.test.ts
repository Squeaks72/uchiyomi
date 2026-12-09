// Remove from series (the fork's purge, restored beside upstream's hide-only #240; lib/removedChapters.ts): an admin
// removes a chapter number -- its file is deleted by Delete from server's rules and the number is hidden -- so it is
// listed nowhere (the chapter list, the Komga-compatible API kouchiyomi and Mihon read, OPDS) and never fetched again;
// Removed chapters lists it apart from the hidden ones, and Restore shows it again and lets the sweep fetch it back.
//
// Over HTTP against the real routes and through the real sweep, as hiddenChapters.int.test.ts does for the hide.
//
// Skipped automatically unless TEST_DATABASE_URL is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// Static: a dynamic import of zod is another module instance, and `instanceof ZodError` would fail in the handler.
import { ZodError } from 'zod';

const DSN = process.env.TEST_DATABASE_URL;
const ROOT = DSN ? mkdtempSync(join(tmpdir(), 'yomi-remove-')) : '';
const DL = join(ROOT, 'dl');
const OWN = join(ROOT, 'own');
if (DSN) {
  process.env.DATABASE_URL = DSN;
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-16-chars';
  process.env.CONFIG_DIR = process.env.CONFIG_DIR || '/tmp/uchiyomi-test-config';
  process.env.LIBRARY_BACKEND = 'owned';
  process.env.DL_ROOT = DL;
  process.env.LIBRARY_ROOT = join(ROOT, 'lib');
  process.env.CACHE_DIR = join(ROOT, 'cache');
  process.env.DOWNLOAD_MIN_GAP_MS = '0';
  process.env.DOWNLOAD_PAGE_GAP_MS = '0';
  process.env.MIN_FREE_GB = '0';
}
const skip = DSN ? false : 'set TEST_DATABASE_URL to run';

const LIB = 'lib_rm';
const MAIN = 's_rm_main';    // 1 to 5 on disk (4 bookmarked, 5 in a library assembled by hand), 6 only listed
const SWEEP = 's_rm_sweep';  // followed from a fake source listing 1 to 3; chapter 2 on disk
const SERIES = [MAIN, SWEEP];
const ADMIN = 'rm-admin', MEMBER = 'rm-member';
const SRC = 'rm-src';
/** The chapter ids the fake source was asked for pages of: what a download tried. */
const asked: string[] = [];

test('remove from series: the file goes, the number is listed and fetched nowhere, and Restore lets it be fetched again', { skip }, async (t) => {
  const { migrate } = await import('../src/lib/migrate');
  const { q } = await import('../src/lib/db');
  const auth = await import('../src/lib/auth');
  const { registerAdapter } = await import('../src/lib/sources');
  const { updateSeries } = await import('../src/lib/updater');
  const { unhideNumbers } = await import('../src/lib/hiddenChapters');
  const { refreshNoticesActive } = await import('../src/lib/noticeSettings');
  const Fastify = (await import('fastify')).default;
  await migrate();

  const cleanup = async () => {
    await q('DELETE FROM users WHERE username = ANY($1)', [[ADMIN, MEMBER]]).catch(() => {});
    await q('DELETE FROM chapter_failures WHERE series_id = ANY($1)', [SERIES]).catch(() => {});
    await q('DELETE FROM lib_series WHERE id = ANY($1)', [SERIES]).catch(() => {});
    await q('DELETE FROM libraries WHERE id = $1', [LIB]).catch(() => {});
    await refreshNoticesActive().catch(() => {});
  };
  await cleanup();

  registerAdapter({
    id: SRC, name: SRC,
    async search() { return []; },
    async getSeries(sid: string) { return { sourceId: sid, source: SRC, title: sid }; },
    async listChapters() { return [1, 2, 3].map((n) => ({ number: n, title: `Chapter ${n}`, sourceId: `rm-c${n}`, pages: 20 })); },
    // Nothing downloads: what these tests read is which chapters a download TRIED.
    async getPageUrls(chId: string) { asked.push(chId); throw new Error('no pages here'); },
    async latest() { return []; },
  } as any);

  mkdirSync(join(DL, MAIN), { recursive: true });
  mkdirSync(join(DL, SWEEP), { recursive: true });
  mkdirSync(join(OWN, MAIN), { recursive: true });
  await q(`INSERT INTO libraries (id, name, path) VALUES ($1, 'Removal Shelf', '/rm')`, [LIB]);
  const series = (id: string, count: number, followed = false) =>
    q(`INSERT INTO lib_series (id, source, title, folder, books_count, library_id, latest_mtime, created_at${followed ? ', source_id, source_series_id, auto_update' : ''})
       VALUES ($1, 'T!rm', $1, $1, $2, $3, 1, now()${followed ? `, '${SRC}', 'rm-1', true` : ''})`, [id, count, LIB]);
  const book = (id: string, sid: string, n: number, root = DL) =>
    q(`INSERT INTO lib_books (id, series_id, source, file, number, title, pages, root, mtime)
       VALUES ($1, $2, 'T!rm', $3, $4, $5, 20, $6, 0)`, [id, sid, `${sid}/${id}.cbz`, n, `Chapter ${n}`, root]);
  const listed = (sid: string, n: number) =>
    q(`INSERT INTO series_listing (series_id, number, title, source_id, chosen, status, copies)
       VALUES ($1, $2, $3, 'src', '{}'::jsonb, 'available', '[]'::jsonb)`, [sid, n, `Chapter ${n}`]);

  await series(MAIN, 5);
  for (const n of [1, 2, 3, 4]) {
    await book(`b_rm_${n}`, MAIN, n);
    writeFileSync(join(DL, MAIN, `b_rm_${n}.cbz`), 'pages');
  }
  await book('b_rm_5', MAIN, 5, OWN);
  writeFileSync(join(OWN, MAIN, 'b_rm_5.cbz'), 'pages');
  for (const n of [1, 2, 3, 4, 5, 6]) await listed(MAIN, n);
  await series(SWEEP, 1, true);
  await book('b_rm_s2', SWEEP, 2);
  writeFileSync(join(DL, SWEEP, 'b_rm_s2.cbz'), 'pages');

  const admin = (await q<{ id: string }>(
    `INSERT INTO users (username, display_name, password_hash, role, auth_kind) VALUES ($1, $1, 'x', 'admin', 'password') RETURNING id`, [ADMIN]))[0].id;
  const member = (await q<{ id: string }>(
    `INSERT INTO users (username, display_name, password_hash, role, auth_kind) VALUES ($1, $1, 'x', 'user', 'password') RETURNING id`, [MEMBER]))[0].id;
  // The member is part-way through 3; a bookmark in 4.
  await q(`INSERT INTO read_progress (user_id, book_id, series_id, page, completed, updated_at) VALUES ($1, 'b_rm_3', $2, 4, false, now())`, [member, MAIN]);
  await q(`INSERT INTO bookmarks (user_id, book_id, series_id, page) VALUES ($1, 'b_rm_4', $2, 2)`, [member, MAIN]);

  const app = Fastify();
  app.setErrorHandler((err: any, _req: any, reply: any) => {
    if (err instanceof ZodError) return reply.code(400).send({ error: 'bad_request' });
    return reply.code(err.statusCode || 500).send({ error: err.message || 'error' });
  });
  await app.register((await import('@fastify/cookie')).default);
  await app.register((await import('@fastify/jwt')).default, { secret: process.env.JWT_SECRET! });
  await app.register((await import('@fastify/rate-limit')).default, { global: false });
  await app.register((await import('../src/routes/catalog')).default);
  await app.register((await import('../src/routes/admin')).default);
  await app.register((await import('../src/routes/sources')).default);
  await app.register((await import('../src/routes/komgaCompat')).default);
  await app.register((await import('../src/routes/opds')).default);
  await app.ready();
  const asAdmin = { authorization: `Bearer ${app.jwt.sign({ sub: admin, role: 'admin' })}` };
  const asMember = { authorization: `Bearer ${app.jwt.sign({ sub: member, role: 'user' })}` };
  const komgaKey = { 'x-api-key': (await auth.issueApiToken(member, 'rm', ['read'], null)).token };
  const opds = { authorization: 'Basic ' + Buffer.from(`${MEMBER}:${await auth.issueOpdsToken(member)}`).toString('base64') };
  let seq = 0;
  const call = (method: 'GET' | 'POST', url: string, headers: Record<string, string>, payload?: unknown) =>
    app.inject({ method, url, headers, remoteAddress: `10.84.0.${++seq & 255}`, ...(payload === undefined ? {} : { payload: payload as any }) });
  const get = (url: string, headers: Record<string, string> = asMember) => call('GET', url, headers);
  const numbers = async (sid: string, headers = asMember) =>
    (await get(`/api/series/${sid}/books?size=500`, headers)).json().content.map((b: any) => b.number);
  const ghosts = async (sid: string) => (await get(`/api/series/${sid}/listing`)).json().content.map((g: any) => g.number);
  const remove = (sid: string, payload: unknown, headers = asAdmin) => call('POST', `/api/admin/series/${sid}/chapters/remove`, headers, payload);
  const unhide = (sid: string, payload: unknown) => call('POST', `/api/admin/series/${sid}/chapters/unhide`, asAdmin, payload);
  const removedList = async (sid: string) => (await get(`/api/admin/series/${sid}/chapters/removed`, asAdmin)).json().content.map((h: any) => h.number);
  const reason = async (id: string) => (await q<{ pruned_at: Date | null; pruned_reason: string | null }>(
    'SELECT pruned_at, pruned_reason FROM lib_books WHERE id = $1', [id]))[0];

  try {
    await t.test('a member may not remove anything', async () => {
      const r = await remove(MAIN, { numbers: [3] }, asMember);
      assert.equal(r.statusCode, 403, r.body);
      assert.ok(existsSync(join(DL, MAIN, 'b_rm_3.cbz')));
    });

    await t.test('removed: the file is deleted, the row and progress kept, and the number is listed nowhere', async () => {
      assert.deepEqual(await numbers(MAIN), [1, 2, 3, 4, 5]);
      assert.deepEqual(await ghosts(MAIN), [6]);
      // 3 (a file), 6 (only listed), 4 (bookmarked) and 5 (a library assembled by hand) in one press.
      const r = await remove(MAIN, { numbers: [3, 4, 5, 6] });
      assert.equal(r.statusCode, 200, r.body);
      const body = r.json();
      assert.deepEqual(body.removed, [3, 6]);
      assert.deepEqual(body.skipped, [{ number: 4, reason: 'bookmarked' }, { number: 5, reason: 'not_owned' }]);
      assert.equal(body.applied, 1, 'one file deleted');

      // The file: gone, by Delete from server's rules. Reintroduce a hide-only Remove: the file is still there.
      assert.ok(!existsSync(join(DL, MAIN, 'b_rm_3.cbz')), 'the removed chapter\'s file is still on disk');
      // The row stays a tombstone, marked as the removal's own; the member's place in it is kept.
      const t3 = await reason('b_rm_3');
      assert.ok(t3.pruned_at, 'the row was not tombstoned');
      assert.equal(t3.pruned_reason, 'removed');
      assert.equal((await q(`SELECT page FROM read_progress WHERE book_id = 'b_rm_3'`))[0]?.page, 4, 'reading progress lost');
      // Skipped numbers are untouched: their files, and they are not hidden.
      assert.ok(existsSync(join(DL, MAIN, 'b_rm_4.cbz')), 'a bookmarked chapter was deleted');
      assert.ok(existsSync(join(OWN, MAIN, 'b_rm_5.cbz')), 'a file in a library assembled by hand was deleted');

      // Listed nowhere: the series page, its grey rows, the Komga-compatible API (kouchiyomi, Mihon) and OPDS.
      assert.deepEqual(await numbers(MAIN), [1, 2, 4, 5]);
      assert.deepEqual(await numbers(MAIN, asAdmin), [1, 2, 4, 5], 'admins included');
      assert.deepEqual(await ghosts(MAIN), [], 'the removed 6 is still a grey row');
      assert.deepEqual((await get(`/api/v1/series/${MAIN}/books?unpaged=true`, komgaKey)).json().content.map((b: any) => b.number), [1, 2, 4, 5]);
      const feed = await get(`/opds/series/${MAIN}`, opds);
      assert.equal(feed.statusCode, 200, feed.body);
      assert.deepEqual([...feed.body.matchAll(/<id>yomi:book:([^<]+)<\/id>/g)].map((m) => m[1]), ['b_rm_1', 'b_rm_2', 'b_rm_4', 'b_rm_5']);

      // Removed chapters lists them; Show hidden chapters' count leaves them to it.
      assert.deepEqual(await removedList(MAIN), [3, 6]);
      const s = (await get(`/api/series/${MAIN}`, asAdmin)).json();
      assert.deepEqual([s.removedChapters, s.hiddenChapters], [2, 0]);
      const hidden = (await get(`/api/admin/series/${MAIN}/chapters/hidden`, asAdmin)).json().content;
      assert.deepEqual(hidden.map((h: any) => [h.number, h.removed]), [[3, true], [6, true]]);
      assert.equal((await get(`/api/series/${MAIN}`)).json().removedChapters, undefined, 'a member is told what was removed');
    });

    await t.test('a hide-only number stays apart from the removed ones', async () => {
      const h = await call('POST', `/api/admin/series/${MAIN}/chapters/hide`, asAdmin, { numbers: [2] });
      assert.equal(h.statusCode, 200, h.body);
      const s = (await get(`/api/series/${MAIN}`, asAdmin)).json();
      assert.deepEqual([s.removedChapters, s.hiddenChapters], [2, 1]);
      assert.deepEqual(await removedList(MAIN), [3, 6]);
      assert.ok(existsSync(join(DL, MAIN, 'b_rm_2.cbz')), 'a hide deleted the file');
      const back = await unhide(MAIN, { numbers: [2] });
      assert.deepEqual(back.json().restored, [2]);
      assert.deepEqual(await removedList(MAIN), [3, 6], 'restoring a hidden number restored a removed one');
    });

    await t.test('Restore: listed again, and the removal\'s tombstone is fetchable again', async () => {
      const back = await unhide(MAIN, { numbers: [3, 6] });
      assert.equal(back.statusCode, 200, back.body);
      assert.deepEqual(back.json().restored, [3, 6]);
      assert.deepEqual(await removedList(MAIN), []);
      assert.equal((await q(`SELECT removed_numbers FROM lib_series WHERE id = $1`, [MAIN]))[0].removed_numbers, null, 'never an empty array');
      assert.deepEqual(await numbers(MAIN), [1, 2, 3, 4, 5], 'the tombstone is a chapter of the series again');
      assert.deepEqual(await ghosts(MAIN), [6]);
      // 'missing': the sweep's have-set no longer holds it (lib/chapterCleanup.ts heldBooks).
      assert.equal((await reason('b_rm_3')).pruned_reason, 'missing');
      const s = (await get(`/api/series/${MAIN}`, asAdmin)).json();
      assert.deepEqual([s.removedChapters, s.hiddenChapters], [0, 0]);
    });

    await t.test('the sweep never fetches a removed number, and fetches it back after Restore', async () => {
      // Chapter 2 is on disk: removed, it is a held tombstone AND hidden. Chapter 3 is only listed: removed, hidden.
      const r = await remove(SWEEP, { numbers: [2, 3] });
      assert.equal(r.statusCode, 200, r.body);
      assert.deepEqual(r.json().removed, [2, 3]);
      assert.ok(!existsSync(join(DL, SWEEP, 'b_rm_s2.cbz')));
      asked.length = 0;
      await updateSeries(SWEEP, 10);
      assert.deepEqual(asked, ['rm-c1'], 'the sweep asked for a removed chapter');
      await q('DELETE FROM chapter_failures WHERE series_id = $1', [SWEEP]);
      // A fetch by hand (the series page's Fetch, the finishing sweep's queue) is refused as hidden.
      const f = await call('POST', '/api/sources/fetch', asAdmin, { seriesId: SWEEP, numbers: [2, 3] });
      assert.equal(f.statusCode, 409, f.body);
      assert.deepEqual(f.json().skipped.map((x: any) => [x.number, x.reason]), [[2, 'hidden'], [3, 'hidden']]);

      // Restore both: the next sweep fetches them. Reintroduce by dropping releaseRemoved (lib/hiddenChapters.ts):
      // the removal's tombstone stays held, and 2 is never fetched again.
      await unhideNumbers(SWEEP, 'all', { userId: admin });
      asked.length = 0;
      await updateSeries(SWEEP, 10);
      assert.deepEqual([...asked].sort(), ['rm-c1', 'rm-c2', 'rm-c3'], 'Restore did not let the sweep fetch it again');
      await q('DELETE FROM chapter_failures WHERE series_id = $1', [SWEEP]);
    });

    await t.test('a chapter deleted before the removal keeps its own tombstone through Restore', async () => {
      // Delete from server first ('deleted', held), then remove the number: Restore undoes the removal, not the delete.
      const d = await call('POST', `/api/admin/series/${MAIN}/chapters/delete`, asAdmin, { bookIds: ['b_rm_1'] });
      assert.equal(d.statusCode, 200, d.body);
      const r = await remove(MAIN, { numbers: [1] });
      assert.deepEqual([r.json().removed, r.json().applied], [[1], 0]);
      assert.equal((await reason('b_rm_1')).pruned_reason, 'deleted');
      await unhideNumbers(MAIN, [1], { userId: admin });
      assert.equal((await reason('b_rm_1')).pruned_reason, 'deleted', 'Restore made a deliberate delete fetchable');
    });

    await t.test('bad input and an unknown series are refused', async () => {
      assert.equal((await remove(MAIN, { numbers: [] })).statusCode, 400);
      assert.equal((await remove('s_rm_nope', { numbers: [1] })).statusCode, 404);
    });
  } finally {
    await app.close();
    await cleanup();
    rmSync(ROOT, { recursive: true, force: true });
  }
});
