// Undo for what an admin presses on ONE Health card (2026-12-14, lib/handUndo.ts): Merge, Delete chapters and Keep one
// of each, sent with `undoable: true`, are journaled as Fix everything's changes are (lib/repairJournal.ts) under a small
// run of their own that Recent repairs lists, their files set aside in .uchiyomi-undo/ rather than unlinked, and the same
// Undo puts them back. Without the flag the routes act as they always did. Against a real scratch database and disk.
//
// Skipped automatically unless TEST_DATABASE_URL is set.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';

const DSN = process.env.TEST_DATABASE_URL;
let ROOT = '', DL = '';
if (DSN) {
  ROOT = mkdtempSync(join(tmpdir(), 'yomi-hand-'));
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
  delete process.env.SUWAYOMI_URL;
}
const skip = DSN ? false : 'set TEST_DATABASE_URL to run';
if (!DSN) process.env.DATABASE_URL ||= 'postgres://unused:unused@127.0.0.1:1/unused';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const AdmZip = require('adm-zip');
const PIXEL = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(400, 9)]);

const LIB = 'lib_hand';
const S = { a: 's_hu_a', b: 's_hu_b', odd: 's_hu_odd', twice: 's_hu_twice', plain: 's_hu_plain', c: 's_hu_c', d: 's_hu_d', e: 's_hu_e', f: 's_hu_f' };
const ALL = Object.values(S);
const TITLE: Record<keyof typeof S, string> = {
  a: 'Hand Twin', b: 'Hand Twin B', odd: 'Hand Odd', twice: 'Hand Twice', plain: 'Hand Plain', c: 'Hand Pair', d: 'Hand Pair D',
  e: 'Hand Pair Two', f: 'Hand Pair Two F',
};
// Named as the series: an undo rescans the library, which reads a title from its folder.
const folderOf = (k: keyof typeof S) => `T!hu/${TITLE[k]}`;

let q: any, app: any, auth: Record<string, string> = {}, adminId = '';

function cbz(abs: string, pages = 3): void {
  const z = new AdmZip();
  for (let i = 0; i < pages; i++) z.addFile(`${String(i + 1).padStart(4, '0')}.png`, PIXEL);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, z.toBuffer());
}
async function seedSeries(k: keyof typeof S) {
  await q(`INSERT INTO lib_series (id, source, title, folder, books_count, library_id) VALUES ($1,'T!hu',$2,$3,0,$4)`,
    [S[k], TITLE[k], folderOf(k), LIB]);
}
async function seedBook(k: keyof typeof S, n: number, name = `Chapter ${n}.cbz`, id = `b_${S[k]}_${n}`) {
  const file = `${folderOf(k)}/${name}`;
  cbz(join(DL, file));
  await q(`INSERT INTO lib_books (id, series_id, source, file, number, title, pages, pages_checked_at, root, mtime)
           VALUES ($1,$2,'T!hu',$3,$4,$5,3,now(),$6,1000)`, [id, S[k], file, n, `Chapter ${n}`, DL]);
  return join(DL, file);
}
const post = (url: string, payload: unknown = {}) => app.inject({ method: 'POST', url, headers: auth, payload });
const asideFiles = (): string[] => {
  const base = join(DL, '.uchiyomi-undo');
  if (!existsSync(base)) return [];
  const out: string[] = [];
  const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(join(d, e.name)); else out.push(join(d, e.name)); } };
  walk(base);
  return out;
};
const history = async () => (await app.inject({ method: 'GET', url: '/api/admin/tasks/repair/runs?limit=50', headers: auth })).json().content;

before(async () => {
  if (!DSN) return;
  const { migrate } = await import('../src/lib/migrate');
  await migrate();
  ({ q } = (await import('../src/lib/db')) as any);
  await q('UPDATE lib_series SET merged_into = NULL WHERE id = ANY($1)', [ALL]);
  await q('DELETE FROM lib_series WHERE id = ANY($1)', [ALL]);
  await q(`DELETE FROM users WHERE username = 'hu-admin'`);
  adminId = (await q(`INSERT INTO users (username, display_name, password_hash, role, auth_kind)
                      VALUES ('hu-admin','hu-admin','x','admin','password') RETURNING id`))[0].id;
  await q(`INSERT INTO libraries (id, name, path) VALUES ($1,'Hand',$2) ON CONFLICT (id) DO NOTHING`, [LIB, DL]);

  // Two copies of one series: both hold 1-3, B also 4 (read by the admin) and is favourited.
  await seedSeries('a'); for (const n of [1, 2, 3]) await seedBook('a', n);
  await seedSeries('b'); for (const n of [1, 2, 3, 4]) await seedBook('b', n);
  await q(`INSERT INTO favorites (user_id, series_id) VALUES ($1, $2)`, [adminId, S.b]);
  await q(`INSERT INTO read_progress (user_id, book_id, series_id, page, completed) VALUES ($1, $2, $3, 2, true)`, [adminId, `b_${S.b}_4`, S.b]);
  // An impossible number, to delete.
  await seedSeries('odd'); for (const n of [1, 2]) await seedBook('odd', n); await seedBook('odd', 9001);
  // Chapter 3 saved twice in the download folder: the downloader's own name stays, `Chapter -3.cbz` goes.
  await seedSeries('twice'); await seedBook('twice', 1); await seedBook('twice', 3);
  await seedBook('twice', 3, 'Chapter -3.cbz', `b_${S.twice}_3neg`);
  // A series whose chapter is deleted the old way, with no undo.
  await seedSeries('plain'); await seedBook('plain', 1); await seedBook('plain', 2);
  // Two pairs merged by one card-wide Merge all.
  for (const k of ['c', 'd', 'e', 'f'] as const) { await seedSeries(k); await seedBook(k, 1); await seedBook(k, 2); }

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
  await q('UPDATE lib_series SET merged_into = NULL WHERE id = ANY($1)', [ALL]).catch(() => {});
  await q('DELETE FROM lib_series WHERE id = ANY($1)', [ALL]).catch(() => {});
  await q(`DELETE FROM repair_runs WHERE kind LIKE 'hand:%'`).catch(() => {});
  await q('DELETE FROM repair_journal').catch(() => {});
  await q(`DELETE FROM users WHERE username = 'hu-admin'`).catch(() => {});
});

test('a merge pressed on Health is journaled, listed in Recent repairs, and its Undo splits it again', { skip }, async () => {
  const r = await post(`/api/admin/series/${S.b}/merge`, { into: S.a, undoable: true });
  assert.equal(r.statusCode, 200, r.body);
  const out = r.json();
  assert.ok(out.undo?.runId, 'the answer says how to undo it');
  assert.deepEqual({ done: out.undo.done, total: out.undo.total }, { done: 1, total: 1 });
  assert.equal((await q('SELECT merged_into FROM lib_series WHERE id = $1', [S.b]))[0].merged_into, S.a, 'merged');
  assert.ok(out.duplicates >= 1, 'the copies both had were kept once');
  // The copies kept once were set aside, not deleted.
  assert.ok(asideFiles().some((f) => f.includes(out.undo.runId)), 'their files wait in .uchiyomi-undo/<run>/');

  const listed = (await history()).find((x: any) => x.id === out.undo.runId);
  assert.ok(listed, 'Recent repairs lists it');
  assert.equal(listed.kind, 'hand:merge');
  assert.equal(listed.origin, 'manual');
  assert.equal(listed.status, 'done');
  assert.equal(listed.target.seriesId, S.a);
  assert.deepEqual(listed.undo, { done: 1, undone: 0, total: 1 });
  assert.deepEqual(listed.result, { hand: { action: 'merge', changes: 1, series: 2 } });

  const journal = (await app.inject({ method: 'GET', url: `/api/admin/repair/runs/${out.undo.runId}/journal`, headers: auth })).json();
  assert.equal(journal.content.length, 1);
  assert.equal(journal.content[0].kind, 'merge');

  const u = await post(`/api/admin/repair/runs/${out.undo.runId}/undo`);
  assert.equal(u.statusCode, 200, u.body);
  assert.equal(u.json().undone, 1);
  assert.equal((await q('SELECT merged_into FROM lib_series WHERE id = $1', [S.b]))[0].merged_into, null, 'split again');
  const bBooks = (await q('SELECT id FROM lib_books WHERE series_id = $1 AND pruned_at IS NULL ORDER BY id', [S.b])).map((x: any) => x.id);
  assert.deepEqual(bBooks, [1, 2, 3, 4].map((n) => `b_${S.b}_${n}`), 'its chapters, the copies kept once included');
  for (const n of [1, 2, 3, 4]) assert.ok(existsSync(join(DL, folderOf('b'), `Chapter ${n}.cbz`)), `chapter ${n}'s file is back`);
  assert.equal((await q('SELECT count(*)::int AS n FROM favorites WHERE series_id = $1', [S.b]))[0].n, 1, 'its favourite is back');
  assert.equal((await q('SELECT series_id FROM read_progress WHERE book_id = $1', [`b_${S.b}_4`]))[0].series_id, S.b, 'its progress is back');
  assert.deepEqual((await history()).find((x: any) => x.id === out.undo.runId).undo, { done: 0, undone: 1, total: 1 }, 'the history says undone');
  // Undone once: a second press changes nothing.
  assert.equal((await post(`/api/admin/repair/runs/${out.undo.runId}/undo`)).json().undone, 0);
});

test('a delete pressed on Health sets the files aside; its Undo puts them back and the chapters are live again', { skip }, async () => {
  const file = join(DL, folderOf('odd'), 'Chapter 9001.cbz');
  const r = await post(`/api/admin/series/${S.odd}/chapters/delete`, { bookIds: [`b_${S.odd}_9001`], undoable: true });
  assert.equal(r.statusCode, 200, r.body);
  const out = r.json();
  assert.equal(out.applied, 1);
  assert.ok(out.undo?.runId);
  assert.equal(existsSync(file), false, 'gone from the series folder');
  assert.ok(asideFiles().some((f) => f.includes(out.undo.runId) && f.endsWith('Chapter 9001.cbz')), 'set aside, not unlinked');
  assert.ok((await q('SELECT pruned_at FROM lib_books WHERE id = $1', [`b_${S.odd}_9001`]))[0].pruned_at, 'the row is a tombstone');
  const listed = (await history()).find((x: any) => x.id === out.undo.runId);
  assert.equal(listed?.kind, 'hand:delete');
  assert.equal(listed.target.label, TITLE.odd);

  const u = await post(`/api/admin/repair/runs/${out.undo.runId}/undo`);
  assert.equal(u.json().undone, 1, u.body);
  assert.ok(existsSync(file), 'the file is back');
  assert.equal((await q('SELECT pruned_at FROM lib_books WHERE id = $1', [`b_${S.odd}_9001`]))[0].pruned_at, null, 'the chapter is live again');
});

test('a delete that deleted nothing keeps no run; one without `undoable` deletes as it always did', { skip }, async () => {
  const before = (await history()).length;
  const none = await post(`/api/admin/series/${S.plain}/chapters/delete`, { bookIds: ['no-such-book'], undoable: true });
  assert.equal(none.statusCode, 200, none.body);
  assert.equal(none.json().undo, undefined, 'nothing to undo');
  assert.equal((await history()).length, before, 'no run kept');

  const file = join(DL, folderOf('plain'), 'Chapter 2.cbz');
  const asideBefore = asideFiles().length;
  const r = await post(`/api/admin/series/${S.plain}/chapters/delete`, { bookIds: [`b_${S.plain}_2`] });
  assert.equal(r.json().applied, 1);
  assert.equal(r.json().undo, undefined);
  assert.equal(existsSync(file), false, 'unlinked');
  assert.equal(asideFiles().length, asideBefore, 'nothing set aside');
});

test('Keep one of each pressed on Health can be undone: the copy it took off the list comes back with its file', { skip }, async () => {
  const neg = join(DL, folderOf('twice'), 'Chapter -3.cbz');
  const r = await post(`/api/admin/series/${S.twice}/chapters/keep-once`, { undoable: true });
  assert.equal(r.statusCode, 200, r.body);
  const out = r.json();
  assert.equal(out.removed, 1);
  assert.ok(out.undo?.runId);
  assert.equal(existsSync(neg), false);
  assert.equal((await q('SELECT count(*)::int AS n FROM lib_books WHERE id = $1', [`b_${S.twice}_3neg`]))[0].n, 0, 'its row went');
  const journal = (await app.inject({ method: 'GET', url: `/api/admin/repair/runs/${out.undo.runId}/journal`, headers: auth })).json().content;
  assert.deepEqual(journal.map((e: any) => e.kind), ['keep_once']);
  assert.equal(journal[0].said?.code, 'journal.keepOnce');
  assert.equal((await history()).find((x: any) => x.id === out.undo.runId)?.kind, 'hand:keep_once');

  const u = await post(`/api/admin/repair/runs/${out.undo.runId}/undo`);
  assert.equal(u.json().undone, 1, u.body);
  assert.ok(existsSync(neg), 'its file is back');
  assert.equal((await q('SELECT series_id FROM lib_books WHERE id = $1', [`b_${S.twice}_3neg`]))[0]?.series_id, S.twice, 'its row is back');
  assert.equal((await q('SELECT books_count FROM lib_series WHERE id = $1', [S.twice]))[0].books_count, 3, 'the count follows');
});

test('a card-wide Merge all is one run with one Undo; a group id cannot join another run', { skip }, async () => {
  const group = '6f1d2c3b-4a59-4e8f-9b0a-1c2d3e4f5a6b';
  for (const [from, into] of [[S.d, S.c], [S.f, S.e]]) {
    const r = await post(`/api/admin/series/${from}/merge`, { into, undoable: true, group });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().undo.runId, group);
  }
  const listed = (await history()).filter((x: any) => x.id === group);
  assert.equal(listed.length, 1, 'one run in the history');
  assert.deepEqual(listed[0].undo, { done: 2, undone: 0, total: 2 });
  assert.deepEqual(listed[0].target, {}, 'two series: the history reads the count');
  assert.deepEqual(listed[0].result, { hand: { action: 'merge', changes: 2, series: 4 } });
  const u = await post(`/api/admin/repair/runs/${group}/undo`);
  assert.equal(u.json().undone, 2, u.body);
  for (const id of [S.d, S.f]) assert.equal((await q('SELECT merged_into FROM lib_series WHERE id = $1', [id]))[0].merged_into, null);

  // A Fix everything run's id sent as a group: the change gets a run of its own.
  const other = (await q(`INSERT INTO repair_runs (origin, kind, status) VALUES ('manual','autofix','done') RETURNING id::text AS id`))[0].id;
  const r = await post(`/api/admin/series/${S.d}/merge`, { into: S.c, undoable: true, group: other });
  assert.equal(r.statusCode, 200, r.body);
  assert.notEqual(r.json().undo.runId, other, 'not added to the Fix everything run');
  assert.equal((await q('SELECT count(*)::int AS n FROM repair_journal WHERE run_id = $1::uuid', [other]))[0].n, 0);
  await q('DELETE FROM repair_runs WHERE id = $1::uuid', [other]);
});
