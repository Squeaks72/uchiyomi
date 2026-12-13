// Western comics (fork): a run added from the Comics source, driven through the real functions against a database,
// with Metron answered by a stub (global fetch -- lib/publicConnection.ts keeps it for exactly this).
//
//  1. An add from Discover becomes a library series AND a followed run: lib_series routed to the Comics source,
//     the issue list read, released issues wanted (want all), an announced one upcoming, the released ones listed.
//  2. Metron's details land as series overrides -- the layer a scan never overwrites -- so the first archive's
//     ComicInfo cannot rename the series or blank its summary. Only where empty: an admin's own title stays.
//  3. Held issues get their store date as the book's release date and the issue name as its chapter name.
//  4. Adding the same run twice is refused, not a second shelf.
//  5. Fetch on a held issue does nothing; Fetch again on one whose file was deleted on purpose wants it again.
//
// Skipped automatically unless TEST_DATABASE_URL is set.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DSN = process.env.TEST_DATABASE_URL;
let root = '';
if (DSN) {
  root = mkdtempSync(join(tmpdir(), 'yomi-comics-'));
  process.env.DATABASE_URL = DSN;
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-16-chars';
  process.env.CONFIG_DIR = process.env.CONFIG_DIR || '/tmp/uchiyomi-test-config';
  process.env.LIBRARY_BACKEND = 'owned';
  process.env.DL_ROOT = root;
}
const skip = DSN ? false : 'set TEST_DATABASE_URL to run';

const RUN = 'metron:990001';
const realFetch = globalThis.fetch;
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } });

/** Metron, as far as this run goes. */
function fakeMetron(u: string): Response | null {
  const url = new URL(u);
  if (url.hostname !== 'metron.cloud') return null;
  if (url.pathname === '/api/series/990001/') {
    return json({ id: 990001, name: 'Test Run', year_began: 2024, year_end: null, publisher: { name: 'DC Comics' }, issue_count: 4,
      cv_id: null, desc: '<p>A <b>test</b> run.</p>', slug: 'test-run-2024', status: { name: 'Ongoing' }, genres: [{ name: 'Super-Hero' }] });
  }
  if (url.pathname === '/api/issue/' && url.searchParams.get('series_id') === '990001') {
    return json({ next: null, results: [
      { id: 7001, number: '1', name: ['The Start'], store_date: day(-60), cover_date: null, image: null, cv_id: null },
      { id: 7002, number: '2', name: [], store_date: day(-30), cover_date: null, image: null, cv_id: null },
      { id: 7003, number: '3', name: ['Three'], store_date: day(-2), cover_date: null, image: null, cv_id: null },
      { id: 7004, number: '4', name: [], store_date: day(25), cover_date: null, image: null, cv_id: null },
    ] });
  }
  if (url.pathname === '/api/issue/7003/') {
    return json({ id: 7003, credits: [{ creator: 'Wendy Writer', role: [{ name: 'Writer' }] }, { creator: 'Arturo Artist', role: [{ name: 'Artist' }] },
      { creator: 'Cora Cover', role: [{ name: 'Cover' }] }] });
  }
  return new Response('not found', { status: 404 });
}

let q: any; let one: any; let addComicRun: any; let refreshRun: any; let wantNumbers: any;
let seriesId = '';

before(async () => {
  if (!DSN) return;
  globalThis.fetch = (async (u: any, init?: any) => fakeMetron(String(u instanceof URL ? u : u?.url ?? u)) ?? realFetch(u, init)) as typeof fetch;
  const { migrate } = await import('../src/lib/migrate');
  ({ q, one } = (await import('../src/lib/db')) as any);
  await migrate();
  const { saveComicsSettings } = await import('../src/lib/comics/settings');
  await saveComicsSettings({ enabled: true, metronUser: 'tester', metronPassword: 'secret' });
  ({ addComicRun, refreshRun, wantNumbers } = (await import('../src/lib/comics/index')) as any);
});

after(async () => {
  globalThis.fetch = realFetch;
  if (root) rmSync(root, { recursive: true, force: true });
  if (!DSN) return;
  await q(`DELETE FROM lib_series WHERE source_id = 'comics' AND source_series_id = $1`, [RUN]).catch(() => {});
  await q('UPDATE comic_settings SET enabled = false, metron_user = NULL, metron_pass_enc = NULL').catch(() => {});
  const { pool } = (await import('../src/lib/db')) as any;
  await pool?.end?.().catch(() => {});
});

/** addComicRun reads the issue list in the background; wait for it. */
async function issuesRead(id: string): Promise<void> {
  for (let k = 0; k < 100; k++) {
    // meta_at is stamped last of the read (refreshRun -> fillRunMeta), after the listing; refreshed_at comes before both.
    const r = await one(`SELECT meta_at FROM comic_series WHERE series_id = $1`, [id]);
    if (r?.meta_at) return;
    await new Promise((res) => setTimeout(res, 50));
  }
  throw new Error('the issue list was never read');
}

test('an add from the Comics source is a library series, a followed run, and its released issues wanted', { skip }, async () => {
  const r = await addComicRun({ sourceId: RUN });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.title, 'Test Run (2024)');
  seriesId = r.seriesId;
  await issuesRead(seriesId);

  const s = await one(`SELECT source_id, source_series_id, auto_update, folder FROM lib_series WHERE id = $1`, [seriesId]);
  assert.deepEqual([s.source_id, s.source_series_id, s.auto_update], ['comics', RUN, true]);
  assert.match(s.folder, /Test Run \(2024\)$/);

  const states = await q(`SELECT number, state FROM comic_issues WHERE series_id = $1 ORDER BY sort_number`, [seriesId]);
  assert.deepEqual(states.map((x: any) => [x.number, x.state]), [['1', 'wanted'], ['2', 'wanted'], ['3', 'wanted'], ['4', 'upcoming']]);

  // The released issues are the series' listing (the ghost rows with Fetch); the announced one is not.
  const listed = await one(`SELECT count(*)::int AS n FROM series_listing WHERE series_id = $1`, [seriesId]);
  assert.equal(listed.n, 3);
});

test("Metron's details are overrides, filled only where nobody set one", { skip }, async () => {
  const o = await one(`SELECT title, summary, author, status, genres, series_type, reading_direction FROM series_overrides WHERE series_id = $1`, [seriesId]);
  assert.equal(o.title, 'Test Run (2024)');
  assert.equal(o.summary, 'A test run.');
  assert.equal(o.author, 'Wendy Writer, Arturo Artist', 'writers then interior artists of the newest released issue; the cover artist is not one');
  assert.equal(o.status, 'ONGOING');
  assert.deepEqual(o.genres, ['Super-Hero']);
  assert.deepEqual([o.series_type, o.reading_direction], ['comic', 'LEFT_TO_RIGHT']);

  // An admin's own title stays when the details are read again.
  await q(`UPDATE series_overrides SET title = 'My Title', summary = NULL WHERE series_id = $1`, [seriesId]);
  await q(`UPDATE comic_series SET meta_at = NULL WHERE series_id = $1`, [seriesId]);
  await refreshRun(seriesId);
  const again = await one(`SELECT title, summary FROM series_overrides WHERE series_id = $1`, [seriesId]);
  assert.deepEqual([again.title, again.summary], ['My Title', 'A test run.']);
});

test('a held issue gets its store date as release date and its name as chapter name', { skip }, async () => {
  const s = await one(`SELECT folder, source FROM lib_series WHERE id = $1`, [seriesId]);
  await q(`INSERT INTO lib_books (id, series_id, source, file, number) VALUES ($1, $2, $3, $4, 1)`,
    [`b_${seriesId}_1`, seriesId, s.source, `${s.folder}/Test Run 001 (2024).cbz`]);
  await refreshRun(seriesId);
  const i = await one(`SELECT state FROM comic_issues WHERE series_id = $1 AND number = '1'`, [seriesId]);
  assert.equal(i.state, 'held');
  const b = await one(`SELECT chapter_name, published_at::date::text AS d FROM lib_books WHERE id = $1`, [`b_${seriesId}_1`]);
  assert.deepEqual([b.chapter_name, b.d], ['The Start', day(-60)]);
});

test('adding the same run again is refused', { skip }, async () => {
  const r = await addComicRun({ sourceId: RUN });
  assert.deepEqual([r.ok, r.status, r.error], [false, 409, 'duplicate']);
});

test('Fetch on a held issue does nothing; Fetch again after a deliberate delete wants it again', { skip }, async () => {
  assert.equal(await wantNumbers(seriesId, [1]), 0);
  assert.equal(await wantNumbers(seriesId, [1], { deletedFile: true }), 1);
  const i = await one(`SELECT state FROM comic_issues WHERE series_id = $1 AND number = '1'`, [seriesId]);
  assert.equal(i.state, 'wanted');
});
