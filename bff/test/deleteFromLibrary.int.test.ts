// Delete from library (2026-12-16, lib/deleteFromLibrary.ts): One by one's third choice. The series leaves the library --
// its files moved into .uchiyomi-undo/, never unlinked, its rows forgotten -- under a `hand:delete-series` run that Recent
// repairs lists, and Undo puts everything back: the files, the library entry, its collections, read progress, history,
// bookmarks, favourites and tracker links. Library grants hold. Against a real scratch database and disk.
//
// Skipped automatically unless TEST_DATABASE_URL is set.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';

const DSN = process.env.TEST_DATABASE_URL;
let ROOT = '', DL = '';
if (DSN) {
  ROOT = mkdtempSync(join(tmpdir(), 'yomi-dfl-'));
  DL = join(ROOT, 'dl');
  mkdirSync(DL, { recursive: true });
  mkdirSync(join(ROOT, 'lib'), { recursive: true });
  process.env.DL_ROOT = DL;
  process.env.LIBRARY_ROOT = join(ROOT, 'lib');
  process.env.CACHE_DIR = join(ROOT, 'cache');
  process.env.DATABASE_URL = DSN;
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-16-chars';
  process.env.CONFIG_DIR = join(ROOT, 'config');
  process.env.LIBRARY_BACKEND = 'owned';
  delete process.env.SUWAYOMI_URL;
}
const skip = DSN ? false : 'set TEST_DATABASE_URL to run';
if (!DSN) process.env.DATABASE_URL ||= 'postgres://unused:unused@127.0.0.1:1/unused';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const AdmZip = require('adm-zip');
const PIXEL = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(400, 9)]);

const LIB = 'lib_dfl';
const S = { gone: 's_dfl_gone', keep: 's_dfl_keep', priv: 's_dfl_priv' };
const ALL = Object.values(S);
const TITLE = { gone: 'Delete Me Please', keep: 'Keep Me Here', priv: 'Someone Elses Private' };
const folderOf = (k: keyof typeof S) => `T!dfl/${TITLE[k]}`;

let q: any, app: any, auth: Record<string, string> = {}, memberAuth: Record<string, string> = {};
let adminId = '', memberId = '', ownerId = '', collectionId = '';

function cbz(abs: string, pages = 3): void {
  const z = new AdmZip();
  for (let i = 0; i < pages; i++) z.addFile(`${String(i + 1).padStart(4, '0')}.png`, PIXEL);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, z.toBuffer());
}
async function seedSeries(k: keyof typeof S, extra = '') {
  await q(`INSERT INTO lib_series (id, source, title, folder, books_count, library_id) VALUES ($1,'T!dfl',$2,$3,0,$4)`,
    [S[k], TITLE[k], folderOf(k), LIB]);
  if (extra) await q(extra, [S[k]]);
}
async function seedBook(k: keyof typeof S, n: number) {
  const file = `${folderOf(k)}/Chapter ${n}.cbz`;
  cbz(join(DL, file));
  // The file's own mtime: a scan clears what it measured of a file whose mtime moved, and a move keeps it.
  await q(`INSERT INTO lib_books (id, series_id, source, file, number, title, pages, pages_checked_at, root, mtime, size)
           VALUES ($1,$2,'T!dfl',$3,$4,$5,3,now(),$6,$7,123)`,
    [`b_${S[k]}_${n}`, S[k], file, n, `Chapter ${n}`, DL, Math.floor(statSync(join(DL, file)).mtimeMs)]);
}
const post = (url: string, payload: unknown = {}, headers = auth) => app.inject({ method: 'POST', url, headers, payload });
const get = (url: string, headers = auth) => app.inject({ method: 'GET', url, headers });
const asideFiles = (): string[] => {
  const base = join(DL, '.uchiyomi-undo');
  if (!existsSync(base)) return [];
  const out: string[] = [];
  const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(join(d, e.name)); else out.push(join(d, e.name)); } };
  walk(base);
  return out;
};
const history = async () => (await get('/api/admin/tasks/repair/runs?limit=50')).json().content;
const n = async (sql: string, params: unknown[] = [S.gone]) => (await q(sql, params))[0].n as number;

/** Everything the test checks about the deleted series, as rows: compared before the delete and after the Undo. */
const state = async () => ({
  series: await q('SELECT id, title, folder, library_id, deleted_at, merged_into, cover_book_id FROM lib_series WHERE id = $1', [S.gone]),
  books: await q('SELECT id, file, number, pruned_at, size FROM lib_books WHERE series_id = $1 ORDER BY id', [S.gone]),
  progress: await q('SELECT user_id, book_id, page, completed FROM read_progress WHERE series_id = $1 ORDER BY book_id', [S.gone]),
  events: await q('SELECT id, user_id, book_id, page, completed FROM reading_events WHERE series_id = $1 ORDER BY id', [S.gone]),
  bookmarks: await q('SELECT user_id, book_id, page, note FROM bookmarks WHERE series_id = $1', [S.gone]),
  favorites: await q('SELECT user_id FROM favorites WHERE series_id = $1', [S.gone]),
  collections: await q('SELECT collection_id::text AS c, position FROM collection_items WHERE series_id = $1', [S.gone]),
  trackers: await q('SELECT provider, external_id FROM series_trackers WHERE series_id = $1', [S.gone]),
  overrides: await q('SELECT title, summary FROM series_overrides WHERE series_id = $1', [S.gone]),
  hidden: await q(`SELECT user_id, book_id FROM history_hidden WHERE book_id LIKE 'b_${S.gone}_%'`),
});

before(async () => {
  if (!DSN) return;
  const { migrate } = await import('../src/lib/migrate');
  await migrate();
  ({ q } = (await import('../src/lib/db')) as any);
  await q('DELETE FROM lib_series WHERE id = ANY($1)', [ALL]);
  await q(`DELETE FROM users WHERE username IN ('dfl-admin','dfl-member','dfl-owner')`);
  const user = async (name: string, role: string) => (await q(`INSERT INTO users (username, display_name, password_hash, role, auth_kind)
                      VALUES ($1,$1,'x',$2,'password') RETURNING id`, [name, role]))[0].id;
  adminId = await user('dfl-admin', 'admin');
  memberId = await user('dfl-member', 'member');
  ownerId = await user('dfl-owner', 'member');
  await q(`INSERT INTO libraries (id, name, path) VALUES ($1,'Delete from library',$2) ON CONFLICT (id) DO NOTHING`, [LIB, DL]);

  await seedSeries('gone'); for (const k of [1, 2, 3]) await seedBook('gone', k);
  await q('UPDATE lib_series SET cover_book_id = $2, books_count = 3 WHERE id = $1', [S.gone, `b_${S.gone}_1`]);
  // A file beside the chapters goes with the folder, and comes back with it.
  writeFileSync(join(DL, folderOf('gone'), 'cover.jpg'), 'jpeg');
  await seedSeries('keep'); await seedBook('keep', 1);
  await seedSeries('priv', `UPDATE lib_series SET is_private = true, owner_user_id = '${ownerId}' WHERE id = $1`);
  await seedBook('priv', 1);

  // What a person holds about the series: read progress, history, a bookmark, a favourite, a category, a tracker link,
  // an edited title, a chapter hidden from history.
  for (const [uid, book, page, done] of [[adminId, 1, 3, true], [adminId, 2, 1, false], [memberId, 1, 3, true]] as const) {
    await q(`INSERT INTO read_progress (user_id, book_id, series_id, page, completed) VALUES ($1,$2,$3,$4,$5)`, [uid, `b_${S.gone}_${book}`, S.gone, page, done]);
    await q(`INSERT INTO reading_events (user_id, series_id, book_id, page, completed) VALUES ($1,$2,$3,$4,$5)`, [uid, S.gone, `b_${S.gone}_${book}`, page, done]);
  }
  await q(`INSERT INTO bookmarks (user_id, book_id, series_id, page, note) VALUES ($1,$2,$3,2,'the good page')`, [adminId, `b_${S.gone}_2`, S.gone]);
  await q(`INSERT INTO favorites (user_id, series_id) VALUES ($1,$2)`, [memberId, S.gone]);
  collectionId = (await q(`INSERT INTO collections (user_id, name) VALUES ($1,'Dfl shelf') RETURNING id::text AS id`, [adminId]))[0].id;
  await q(`INSERT INTO collection_items (collection_id, series_id, position) VALUES ($1,$2,4)`, [collectionId, S.gone]);
  await q(`INSERT INTO series_trackers (series_id, provider, external_id, title) VALUES ($1,'anilist','12345','Delete Me Please')`, [S.gone]);
  await q(`INSERT INTO series_overrides (series_id, title, summary) VALUES ($1,'Delete Me, Please!','edited')`, [S.gone]);
  await q(`INSERT INTO history_hidden (user_id, book_id) VALUES ($1,$2)`, [memberId, `b_${S.gone}_3`]);

  const Fastify = (await import('fastify')).default;
  const jwt = (await import('@fastify/jwt')).default;
  app = Fastify();
  await app.register(jwt, { secret: process.env.JWT_SECRET! });
  await app.register((await import('../src/routes/admin')).default);
  await app.ready();
  auth = { authorization: `Bearer ${app.jwt.sign({ sub: adminId, role: 'admin' })}` };
  memberAuth = { authorization: `Bearer ${app.jwt.sign({ sub: memberId, role: 'member' })}` };
});

after(async () => {
  if (ROOT) rmSync(ROOT, { recursive: true, force: true });
  if (!DSN) return;
  await app?.close();
  await q('DELETE FROM lib_series WHERE id = ANY($1)', [ALL]).catch(() => {});
  await q(`DELETE FROM repair_runs WHERE kind LIKE 'hand:%'`).catch(() => {});
  await q(`DELETE FROM repair_journal WHERE kind = 'delete_series'`).catch(() => {});
  await q(`DELETE FROM users WHERE username IN ('dfl-admin','dfl-member','dfl-owner')`).catch(() => {});
});

test('only an admin who may see it, or a private series\' owner, deletes: a member is refused, another\'s private series too', { skip }, async () => {
  assert.equal((await post(`/api/admin/series/${S.gone}/delete-from-library`, {}, memberAuth)).statusCode, 403, 'a member never reaches it');
  const priv = await post(`/api/admin/series/${S.priv}/delete-from-library`);
  assert.ok([403, 404].includes(priv.statusCode), priv.body);
  assert.equal(await n('SELECT count(*)::int AS n FROM lib_series WHERE id = $1 AND deleted_at IS NULL', [S.priv]), 1, 'left as it was');
  assert.ok(existsSync(join(DL, folderOf('priv'), 'Chapter 1.cbz')));
  assert.equal((await get(`/api/admin/series/no-such-series/delete-from-library`)).statusCode, 404);
});

test('the confirmation says the title, how many chapters are downloaded and their size', { skip }, async () => {
  const r = await get(`/api/admin/series/${S.gone}/delete-from-library`);
  assert.equal(r.statusCode, 200, r.body);
  const p = r.json();
  assert.equal(p.title, 'Delete Me, Please!', 'the title as the library shows it');
  assert.equal(p.files, 3);
  const size = [1, 2, 3].reduce((a, k) => a + readFileSync(join(DL, folderOf('gone'), `Chapter ${k}.cbz`)).length, 0);
  assert.equal(p.bytes, size, 'measured on disk');
  assert.equal(p.outside, 0);
});

test('delete from library sets the files aside, forgets the series, and its Undo puts all of it back', { skip }, async () => {
  const was = await state();
  assert.equal(was.series.length, 1);
  assert.equal(was.progress.length, 3);
  const folder = join(DL, folderOf('gone'));

  const r = await post(`/api/admin/series/${S.gone}/delete-from-library`);
  assert.equal(r.statusCode, 200, r.body);
  const out = r.json();
  assert.equal(out.files, 3);
  assert.ok(out.undo?.runId, 'the answer says how to undo it');
  assert.deepEqual({ done: out.undo.done, total: out.undo.total }, { done: 1, total: 1 });

  // Gone from the library: the row, its chapters, everything held about it, Uchiyomi's tracker link included.
  const now = await state();
  for (const [k, v] of Object.entries(now)) assert.equal((v as unknown[]).length, 0, `${k} gone`);
  assert.equal(await n('SELECT count(*)::int AS n FROM collections WHERE id = $1::uuid', [collectionId]), 1, 'the category itself stays');
  assert.equal(await n('SELECT count(*)::int AS n FROM lib_series WHERE id = $1', [S.keep]), 1, 'another series is untouched');
  // The files were moved, not unlinked.
  assert.equal(existsSync(folder), false, 'the folder left the library');
  const aside = asideFiles().filter((f) => f.includes(out.undo.runId));
  for (const k of [1, 2, 3]) assert.ok(aside.some((f) => f.endsWith(`${TITLE.gone}/Chapter ${k}.cbz`)), `chapter ${k} set aside`);
  assert.ok(aside.some((f) => f.endsWith(`${TITLE.gone}/cover.jpg`)), 'the folder went whole');
  assert.ok(existsSync(join(DL, folderOf('keep'), 'Chapter 1.cbz')));

  // Listed in Recent repairs, with its Undo.
  const listed = (await history()).find((x: any) => x.id === out.undo.runId);
  assert.ok(listed, 'Recent repairs lists it');
  assert.equal(listed.kind, 'hand:delete-series');
  assert.equal(listed.origin, 'manual');
  assert.equal(listed.target.label, 'Delete Me, Please!');
  assert.deepEqual(listed.undo, { done: 1, undone: 0, total: 1 });
  const journal = (await get(`/api/admin/repair/runs/${out.undo.runId}/journal`)).json().content;
  assert.deepEqual(journal.map((e: any) => e.kind), ['delete_series']);
  assert.equal(journal[0].said?.code, 'journal.deleteSeries');

  // Undo: everything back as it was.
  const u = await post(`/api/admin/repair/runs/${out.undo.runId}/undo`);
  assert.equal(u.statusCode, 200, u.body);
  assert.equal(u.json().undone, 1, u.body);
  assert.deepEqual(u.json().failed, []);
  const back = await state();
  assert.deepEqual(back, was, 'the library entry, chapters, categories, progress, history, bookmarks, favourites, tracker links and edits');
  for (const k of [1, 2, 3]) assert.ok(existsSync(join(folder, `Chapter ${k}.cbz`)), `chapter ${k}'s file is back`);
  assert.equal(readFileSync(join(folder, 'cover.jpg'), 'utf8'), 'jpeg');
  assert.equal(asideFiles().filter((f) => f.includes(out.undo.runId)).length, 0, 'nothing left waiting');
  assert.deepEqual((await history()).find((x: any) => x.id === out.undo.runId).undo, { done: 0, undone: 1, total: 1 });
  // Undone once: a second press changes nothing.
  assert.equal((await post(`/api/admin/repair/runs/${out.undo.runId}/undo`)).json().undone, 0);
});

test('undo is refused, with nothing changed, while another series holds the folder', { skip }, async () => {
  const r = await post(`/api/admin/series/${S.gone}/delete-from-library`);
  assert.equal(r.statusCode, 200, r.body);
  const runId = r.json().undo.runId;
  await q(`INSERT INTO lib_series (id, source, title, folder, books_count, library_id) VALUES ('s_dfl_new','T!dfl','New',$1,0,$2)`, [folderOf('gone'), LIB]);
  try {
    const u = await post(`/api/admin/repair/runs/${runId}/undo`);
    assert.equal(u.json().undone, 0, u.body);
    assert.equal(u.json().failed[0]?.why, 'occupied');
    assert.equal(await n('SELECT count(*)::int AS n FROM lib_series WHERE id = $1'), 0, 'not put back over it');
  } finally {
    await q(`DELETE FROM lib_series WHERE id = 's_dfl_new'`);
  }
});
