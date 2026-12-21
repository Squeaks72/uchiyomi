// Review #5 (2026-12-21): a chapter row whose file is gone (Frieren Ch. 301 on Keep reading, every page 404).
//   - Health looks for the file of every on-deck chapter and stamps a missing one as the nightly count does;
//   - Keep reading (lib/onDeck.ts) then skips it, falling through to the next chapter;
//   - the series page's pick (window 'any', one series) is the same resolver;
//   - a library root that is not there is never read as missing chapters.
//
// Skipped automatically unless TEST_DATABASE_URL is set.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DSN = process.env.TEST_DATABASE_URL;
const LIB = join(tmpdir(), `uchiyomi-mf-lib-${process.pid}`);
const DL = join(tmpdir(), `uchiyomi-mf-dl-${process.pid}`);
if (DSN) {
  process.env.DATABASE_URL = DSN;
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-16-chars';
  process.env.CONFIG_DIR = process.env.CONFIG_DIR || '/tmp/uchiyomi-test-config';
  process.env.LIBRARY_ROOT = LIB;
  process.env.DL_ROOT = DL;
}
const skip = DSN ? false : 'set TEST_DATABASE_URL to run';

let q: (sql: string, p?: unknown[]) => Promise<any[]>;
let uid = '';
const S = 's_mf';
const book = (n: number, o: { root?: string; pages?: number } = {}) =>
  q(`INSERT INTO lib_books (id, series_id, source, file, number, title, pages, root)
     VALUES ($1, $2, 'test', $3, $4, $5, $6, $7)`,
  [`b_mf_${String(n).replace('.', '_')}`, S, `MF/Chapter ${n}.cbz`, n, `Chapter ${n}`, o.pages ?? 20, o.root ?? DL]);
const progress = (n: number, page: number, completed: boolean, minsAgo: number) =>
  q(`INSERT INTO read_progress (user_id, book_id, series_id, page, completed, updated_at)
     VALUES ($1, $2, $3, $4, $5, now() - ($6 || ' minutes')::interval)`,
  [uid, `b_mf_${n}`, S, page, completed, String(minsAgo)]);

before(async () => {
  if (!DSN) return;
  mkdirSync(join(DL, 'MF'), { recursive: true });
  const { migrate } = await import('../src/lib/migrate');
  await migrate();
  ({ q } = await import('../src/lib/db'));
  const { SYSTEM_CTX } = await import('../src/lib/visibility');
  ctx = () => ({ ...SYSTEM_CTX, system: false, userId: uid });
  uid = (await q(`INSERT INTO users (username, display_name, password_hash, role, auth_kind) VALUES ('mf_reader', 'mf_reader', 'x', 'admin', 'password') RETURNING id`))[0].id;
  await q(`INSERT INTO lib_series (id, source, title, folder) VALUES ($1, 'test', 'MF', 'MF')`, [S]);
  // Chapters 1-3 and 5 on disk; 4 is a row with no file behind it -- the reader's last place.
  for (const n of [1, 2, 3, 4, 5, 301]) await book(n);
  for (const n of [1, 2, 3, 5]) writeFileSync(join(DL, 'MF', `Chapter ${n}.cbz`), 'x');
  await progress(1, 20, true, 50);
  await progress(2, 20, true, 40);
  await progress(3, 20, true, 30);
  await progress(301, 5, false, 5);   // the stray: part-read most recently, no file
});

after(() => {
  rmSync(DL, { recursive: true, force: true });
  rmSync(LIB, { recursive: true, force: true });
});

let ctx: () => any;

test('Keep reading skips a part-read chapter whose file Health found missing, and the series page agrees', { skip }, async () => {
  const { onDeckPicks } = await import('../src/lib/onDeck');
  const { checkOnDeckFiles } = await import('../src/lib/healthFiles');
  // Before anything looked: the stray wins, as it did on live.
  assert.equal((await onDeckPicks(uid, ctx(), { window: 'recent', limit: 10 }))[0]?.bookId, 'b_mf_301');
  const r = await checkOnDeckFiles();
  assert.ok(r.missing >= 2, `the part-read stray and the next chapter (4) are both missing: ${JSON.stringify(r)}`);
  const [row] = await q(`SELECT pages, pages_checked_at FROM lib_books WHERE id = 'b_mf_301'`);
  assert.equal(row.pages, 0);
  assert.ok(row.pages_checked_at);
  // Now: past the stray and past 4 (also gone) to 5 -- the first chapter after the highest finished one that can be opened.
  const pick = (await onDeckPicks(uid, ctx(), { window: 'recent', limit: 10 }))[0]?.bookId;
  assert.equal(pick, 'b_mf_5');
  const one = (await onDeckPicks(uid, ctx(), { window: 'any', limit: 1, seriesId: S, keepHidden: true }))[0]?.bookId;
  assert.equal(one, pick, 'the series page resolves with the same rule');
});

test('a library root that is not there is not a missing chapter', { skip }, async () => {
  const { fileMissing } = await import('../src/lib/missingFile');
  assert.equal(await fileMissing(DL, 'MF/Chapter 1.cbz'), false);
  assert.equal(await fileMissing(DL, 'MF/Chapter 4.cbz'), true);
  assert.equal(await fileMissing(join(tmpdir(), `uchiyomi-mf-unmounted-${process.pid}`), 'MF/Chapter 1.cbz'), null);
});

test('the next chapter after the highest finished one, not the lowest unfinished', { skip }, async () => {
  const { onDeckPicks } = await import('../src/lib/onDeck');
  // Someone who started at chapter 3: chapters 1 and 2 unread must not be offered over 5.
  await q(`DELETE FROM read_progress WHERE user_id = $1 AND book_id IN ('b_mf_1', 'b_mf_2')`, [uid]);
  assert.equal((await onDeckPicks(uid, ctx(), { window: 'any', limit: 1, seriesId: S, keepHidden: true }))[0]?.bookId, 'b_mf_5');
});
