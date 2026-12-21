// Ignore this version (2026-12-16, lib/versionBlocks.ts): an admin ignores one source's version of a chapter (Frieren's
// one-page 148). Its file goes the undoable way, the sweep does not download that version again, it is no gap, another
// source's copy of the number is still fetched, a different version on the source lifts the block by itself, and Undo
// puts the file back and lifts the block. Through the real routes, the real sweep (updateSeries) and a scratch disk.
//
// Skipped automatically unless TEST_DATABASE_URL is set.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';

const DSN = process.env.TEST_DATABASE_URL;
let ROOT = '', DL = '';
if (DSN) {
  ROOT = mkdtempSync(join(tmpdir(), 'yomi-vb-'));
  DL = join(ROOT, 'dl');
  mkdirSync(DL, { recursive: true });
  mkdirSync(join(ROOT, 'lib'), { recursive: true });
  process.env.DL_ROOT = DL;
  process.env.LIBRARY_ROOT = join(ROOT, 'lib');
  process.env.CACHE_DIR = join(ROOT, 'cache');
  process.env.DATABASE_URL = DSN;
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-16-chars';
  process.env.CONFIG_DIR = process.env.CONFIG_DIR || '/tmp/uchiyomi-test-config';
  process.env.LIBRARY_BACKEND = 'owned';
  process.env.DOWNLOAD_MIN_GAP_MS = '0';
  process.env.DOWNLOAD_PAGE_GAP_MS = '0';
  process.env.MIN_FREE_GB = '0';
  delete process.env.SUWAYOMI_URL;
}
const skip = DSN ? false : 'set TEST_DATABASE_URL to run';
if (!DSN) process.env.DATABASE_URL ||= 'postgres://unused:unused@127.0.0.1:1/unused';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const AdmZip = require('adm-zip');
const PIXEL = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(400, 9)]);

const LIB = 'lib_vb';
const SRC = 'vb-src', SRC2 = 'vb-src2';
const S = { main: 's_vb_main', two: 's_vb_two', undo: 's_vb_undo' };
const ALL = Object.values(S);
const TITLE: Record<keyof typeof S, string> = { main: 'Version Main', two: 'Version Two Sources', undo: 'Version Undo' };
const folderOf = (k: keyof typeof S) => `T!vb/${TITLE[k]}`;
const OLD_DATE = '2026-12-06T10:12:38.000Z';

/** What each fake source lists for chapter 5, by series ref: changed by the tests to play a source re-publishing. */
const five: Record<string, { sourceId: string; pages?: number; publishedAt?: string } | null> = {};
/** The chapter ids a download asked pages of. */
const asked: string[] = [];

let q: any, app: any, auth: Record<string, string> = {}, adminId = '';

function cbz(abs: string, pages: number): void {
  const z = new AdmZip();
  for (let i = 0; i < pages; i++) z.addFile(`${String(i + 1).padStart(4, '0')}.png`, PIXEL);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, z.toBuffer());
}
const fileOf = (k: keyof typeof S, n: number) => `${folderOf(k)}/Chapter ${n}.cbz`;
async function seedSeries(k: keyof typeof S, follower = false) {
  await q(`INSERT INTO lib_series (id, source, title, folder, books_count, library_id, source_id, source_series_id, auto_update)
           VALUES ($1,'T!vb',$2,$3,0,$4,$5,$6,true)`, [S[k], TITLE[k], folderOf(k), LIB, SRC, `ref-${k}`]);
  if (follower) {
    await q(`INSERT INTO series_sources (series_id, source_id, source_series_id, title) VALUES ($1,$2,$3,$4)`, [S[k], SRC2, `ref2-${k}`, TITLE[k]]);
  }
}
/** Chapters 1-6, 20 pages each, chapter 5 a one-page copy from SRC with chapter id `<k>-c5a`. */
async function seedBooks(k: keyof typeof S) {
  for (const n of [1, 2, 3, 4, 5, 6]) {
    const pages = n === 5 ? 1 : 20;
    cbz(join(DL, fileOf(k, n)), pages);
    await q(`INSERT INTO lib_books (id, series_id, source, file, number, title, pages, pages_checked_at, root, mtime, source_id, source_chapter_id, published_at)
             VALUES ($1,$2,'T!vb',$3,$4,$5,$6,now(),$7,1000,$8,$9,$10)`,
      [`b_${S[k]}_${n}`, S[k], fileOf(k, n), n, `Chapter ${n}`, pages, DL, SRC, `${k}-c${n}${n === 5 ? 'a' : ''}`, n === 5 ? OLD_DATE : null]);
  }
}
const post = (url: string, payload: unknown = {}) => app.inject({ method: 'POST', url, headers: auth, payload });
const blocks = async (sid: string) => q(`SELECT id::text AS id, source_id, number::float8 AS number, chapter_id, pages, lifted_at, lifted_why
                                          FROM chapter_version_blocks WHERE series_id = $1 ORDER BY id`, [sid]);

before(async () => {
  if (!DSN) return;
  const { migrate } = await import('../src/lib/migrate');
  await migrate();
  ({ q } = (await import('../src/lib/db')) as any);
  await q('DELETE FROM lib_series WHERE id = ANY($1)', [ALL]);
  await q(`DELETE FROM users WHERE username = 'vb-admin'`);
  adminId = (await q(`INSERT INTO users (username, display_name, password_hash, role, auth_kind)
                      VALUES ('vb-admin','vb-admin','x','admin','password') RETURNING id`))[0].id;
  await q(`INSERT INTO libraries (id, name, path) VALUES ($1,'Versions',$2) ON CONFLICT (id) DO NOTHING`, [LIB, DL]);

  const { registerAdapter } = await import('../src/lib/sources');
  const adapter = (id: string, prefix: string) => ({
    id, name: id,
    async search() { return []; },
    async getSeries(sid: string) { return { sourceId: sid, source: id, title: sid }; },
    async listChapters(ref: string) {
      const list: any[] = [1, 2, 3, 4, 6].map((n) => ({ number: n, title: `Chapter ${n}`, sourceId: `${ref}-${prefix}c${n}` }));
      const f = five[`${id}:${ref}`];
      if (f) list.push({ number: 5, title: 'Chapter 5', ...f });
      return list;
    },
    // Nothing really downloads: what is read is which chapters a download TRIED.
    async getPageUrls(chId: string) { asked.push(chId); throw new Error('no pages here'); },
    async latest() { return []; },
  } as any);
  registerAdapter(adapter(SRC, ''));
  registerAdapter(adapter(SRC2, 'x'));

  for (const k of ['main', 'undo'] as const) { await seedSeries(k); await seedBooks(k); }
  await seedSeries('two', true); await seedBooks('two');
  // The source lists the one-page 5 as it did when it was downloaded: the same chapter id and date.
  five[`${SRC}:ref-main`] = { sourceId: 'main-c5a', publishedAt: OLD_DATE };
  five[`${SRC}:ref-undo`] = { sourceId: 'undo-c5a', publishedAt: OLD_DATE };
  five[`${SRC}:ref-two`] = { sourceId: 'two-c5a', publishedAt: OLD_DATE };

  const Fastify = (await import('fastify')).default;
  const jwt = (await import('@fastify/jwt')).default;
  app = Fastify();
  await app.register(jwt, { secret: process.env.JWT_SECRET! });
  await app.register((await import('../src/routes/admin')).default);
  await app.ready();
  auth = { authorization: `Bearer ${app.jwt.sign({ sub: adminId, role: 'admin' })}` };
});

after(async () => {
  if (ROOT) rmSync(ROOT, { recursive: true, force: true });
  if (!DSN) return;
  await app?.close();
  await q('DELETE FROM lib_series WHERE id = ANY($1)', [ALL]).catch(() => {});
  await q(`DELETE FROM repair_runs WHERE kind = 'hand:ignore_version'`).catch(() => {});
  await q(`DELETE FROM users WHERE username = 'vb-admin'`).catch(() => {});
});

test('sameVersion: a new id or a changed fingerprint is another version; another source is unrelated', { skip: false }, async () => {
  const { sameVersion } = await import('../src/lib/versionBlocks');
  const b = { sourceId: 's', number: 148, chapterId: 'c1', publishedAt: OLD_DATE, scanlator: 'Alpha', pages: 1 };
  assert.equal(sameVersion(b, { number: 148, source: 's', sourceId: 'c1', publishedAt: OLD_DATE }), 'same');
  assert.equal(sameVersion(b, { number: 148, source: 's', sourceId: 'c1' }), 'same', 'saying less is not a new version');
  assert.equal(sameVersion(b, { number: 148, source: 's', sourceId: 'c2' }), 'different', 'a new chapter id');
  assert.equal(sameVersion(b, { number: 148, source: 's', sourceId: 'c1', pages: 18 }), 'different', 'more pages');
  assert.equal(sameVersion(b, { number: 148, source: 's', sourceId: 'c1', publishedAt: '2026-12-20T00:00:00Z' }), 'different', 're-uploaded');
  assert.equal(sameVersion(b, { number: 148, source: 's', sourceId: 'c1', scanlator: 'Beta' }), 'different', 'another group');
  assert.equal(sameVersion(b, { number: 148, source: 'other', sourceId: 'c1' }), 'unrelated', 'another source');
  assert.equal(sameVersion(b, { number: 149, source: 's', sourceId: 'c1' }), 'unrelated', 'another chapter');
  // A file nobody stamped with its source: every source's copy is judged by the fingerprint.
  const loose = { sourceId: null, number: 148, chapterId: null, publishedAt: OLD_DATE, scanlator: null, pages: 1 };
  assert.equal(sameVersion(loose, { number: 148, source: 'any', sourceId: 'x', publishedAt: OLD_DATE }), 'same');
  assert.equal(sameVersion(loose, { number: 148, source: 'any', sourceId: 'x', pages: 17 }), 'different');
});

test('Ignore this version, then a re-sync with the same version: it stays blocked, not downloaded, no gap', { skip }, async () => {
  const { updateSeries } = await import('../src/lib/updater');
  const { haveNumbers } = await import('../src/lib/libraryNumbers');
  const r = await post(`/api/admin/series/${S.main}/chapters/ignore-version`, { bookId: `b_${S.main}_5` });
  assert.equal(r.statusCode, 200, r.body);
  const out = r.json();
  assert.ok(out.undo?.runId, 'the answer carries the Undo');
  assert.deepEqual([out.block.sourceId, out.block.number, out.block.chapterId, out.block.pages], [SRC, 5, 'main-c5a', 1]);
  assert.ok(!existsSync(join(DL, fileOf('main', 5))), 'the file left the chapter folder');
  assert.ok(existsSync(join(DL, '.uchiyomi-undo', out.undo.runId, fileOf('main', 5))), 'set aside, not deleted');
  const row = (await q(`SELECT pruned_at, pruned_reason FROM lib_books WHERE id = $1`, [`b_${S.main}_5`]))[0];
  assert.ok(row.pruned_at);
  assert.equal(row.pruned_reason, 'ignored');
  const listed = (await post(`/api/admin/series/${S.main}/version-blocks`)).statusCode;
  assert.equal(listed, 404, 'the list is a GET');
  const got = await app.inject({ method: 'GET', url: `/api/admin/series/${S.main}/version-blocks`, headers: auth });
  assert.deepEqual(got.json().content.map((b: any) => b.number), [5]);

  // The source lists the same version again: not downloaded, not in the listing, not behind.
  asked.length = 0;
  const u = await updateSeries(S.main, 10, { folderHeld: true });
  assert.ok(!asked.includes('main-c5a'), `the ignored version was downloaded again: ${asked.join(', ')}`);
  const active = (await blocks(S.main)).filter((b: any) => !b.lifted_at);
  assert.equal(active.length, 1, 'the block holds');
  assert.equal((await q(`SELECT count(*)::int AS n FROM series_listing WHERE series_id = $1 AND number = 5`, [S.main]))[0].n, 0, 'no ghost row');
  assert.equal((await q(`SELECT source_missing FROM lib_series WHERE id = $1`, [S.main]))[0].source_missing, 0, 'not behind');
  assert.ok(u, 'the sweep ran');
  // Gaps: 5 sits between 4 and 6 and counts as held while the block holds.
  assert.ok((await haveNumbers(S.main)).includes(5), 'an ignored number is no gap');
});

test('Health keeps the ignored short chapter in sight: a quiet row, flagged, with no keys', { skip }, async () => {
  // 2026-12-21 (Tim): an ignored version stays visible, on the series page and on Suspiciously short chapters.
  const { recheckCheck } = await import('../src/lib/health');
  const c = await recheckCheck('short-chapters');
  const it = c!.items.find((i: any) => i.bookId === `b_${S.main}_5`);
  assert.ok(it, 'the ignored chapter is listed');
  assert.equal(it!.versionIgnored, true);
  assert.equal(it!.info, true, 'quiet: no finding, the card does not turn amber for it');
  assert.ok(!it!.actions?.length, 'no Fix or Ignore on a version already ignored');
  assert.equal(it!.detailSaid?.[0]?.code, 'short.ignoredDetail');
  assert.ok(JSON.stringify(c!.summarySaid ?? []).includes('"short.ignored"'), 'the summary counts it apart from the confirmed ones');
});

test('another source\'s copy of the number is still fetched', { skip }, async () => {
  const { updateSeries } = await import('../src/lib/updater');
  five[`${SRC2}:ref2-two`] = { sourceId: 'two-x5', pages: 19 };
  const r = await post(`/api/admin/series/${S.two}/chapters/ignore-version`, { bookId: `b_${S.two}_5` });
  assert.equal(r.statusCode, 200, r.body);
  asked.length = 0;
  await updateSeries(S.two, 10, { folderHeld: true });
  assert.ok(!asked.includes('two-c5a'), 'the ignored version stays out');
  assert.ok(asked.includes('two-x5'), `the other source's copy was not tried: ${asked.join(', ')}`);
  assert.equal((await blocks(S.two)).filter((b: any) => !b.lifted_at).length, 1, 'and the block on the first source holds');
});

test('a new version on the source lifts the block by itself and is downloaded', { skip }, async () => {
  const { updateSeries } = await import('../src/lib/updater');
  // The real chapter: a new chapter id, eighteen pages.
  five[`${SRC}:ref-main`] = { sourceId: 'main-c5b', pages: 18, publishedAt: '2026-12-20T00:00:00.000Z' };
  asked.length = 0;
  await updateSeries(S.main, 10, { folderHeld: true });
  const all = await blocks(S.main);
  assert.equal(all.filter((b: any) => !b.lifted_at).length, 0, 'no block in force');
  assert.equal(all[0].lifted_why, 'new_version');
  assert.ok(asked.includes('main-c5b'), `the new version was not downloaded: ${asked.join(', ')}`);
  assert.ok(!asked.includes('main-c5a'));
});

test('Undo restores the file and removes the block', { skip }, async () => {
  const r = await post(`/api/admin/series/${S.undo}/chapters/ignore-version`, { bookId: `b_${S.undo}_5` });
  assert.equal(r.statusCode, 200, r.body);
  const runId = r.json().undo.runId;
  assert.ok(!existsSync(join(DL, fileOf('undo', 5))));
  const kind = (await q(`SELECT kind FROM repair_runs WHERE id = $1::uuid`, [runId]))[0]?.kind;
  assert.equal(kind, 'hand:ignore_version', 'Recent repairs lists it');

  const u = await post(`/api/admin/repair/runs/${runId}/undo`);
  assert.equal(u.statusCode, 200, u.body);
  assert.ok(existsSync(join(DL, fileOf('undo', 5))), 'the file is back');
  const row = (await q(`SELECT pruned_at FROM lib_books WHERE id = $1`, [`b_${S.undo}_5`]))[0];
  assert.equal(row.pruned_at, null, 'the chapter is live again');
  const all = await blocks(S.undo);
  assert.equal(all.filter((b: any) => !b.lifted_at).length, 0, 'the block is gone');
  assert.equal(all[0].lifted_why, 'undone');

  // Un-ignore by hand does the same while the run can be undone.
  const again = await post(`/api/admin/series/${S.undo}/chapters/ignore-version`, { bookId: `b_${S.undo}_5` });
  assert.equal(again.statusCode, 200, again.body);
  const un = await post(`/api/admin/series/${S.undo}/chapters/unignore-version`, { blockId: again.json().block.id });
  assert.equal(un.statusCode, 200, un.body);
  assert.equal(un.json().restored, true);
  assert.ok(existsSync(join(DL, fileOf('undo', 5))), 'Un-ignore put the file back');
  assert.equal((await blocks(S.undo)).filter((b: any) => !b.lifted_at).length, 0);
});
