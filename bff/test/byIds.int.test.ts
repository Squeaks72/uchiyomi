// lib/byIds.ts: the Home banner's and the favourites rail's one-query lookups must answer exactly what owned.series /
// owned.book answer one id at a time -- the same DTOs, nothing the viewer may not open, the order asked, unknown ids left
// out. Skipped unless TEST_DATABASE_URL is set.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

const DSN = process.env.TEST_DATABASE_URL;
if (DSN) {
  process.env.DATABASE_URL = DSN;
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-16-chars';
  process.env.CONFIG_DIR = process.env.CONFIG_DIR || '/tmp/uchiyomi-test-config';
  process.env.LIBRARY_BACKEND = 'owned';
}
const skip = DSN ? false : 'set TEST_DATABASE_URL to run';

let q: <T = any>(sql: string, params?: any[]) => Promise<T[]>;
let owned: any, viewCtxFor: any, byIds: typeof import('../src/lib/byIds');
const LIB_A = 'lib_byid_a', LIB_B = 'lib_byid_b';
const SERIES = [['s_byid_1', LIB_A], ['s_byid_2', LIB_A], ['s_byid_3', LIB_B]] as const;
const bookOf = (s: string, n: number) => `b_${s}_${n}`;
let uid: string;

const cleanup = async () => {
  await q('DELETE FROM user_libraries WHERE user_id = $1', [uid]).catch(() => {});
  await q('DELETE FROM book_overrides WHERE book_id LIKE $1', ['b_s_byid_%']).catch(() => {});
  await q('DELETE FROM series_overrides WHERE series_id LIKE $1', ['s_byid_%']).catch(() => {});
  await q('DELETE FROM lib_books WHERE series_id LIKE $1', ['s_byid_%']).catch(() => {});
  await q('DELETE FROM lib_series WHERE id LIKE $1', ['s_byid_%']).catch(() => {});
  await q('DELETE FROM libraries WHERE id = ANY($1)', [[LIB_A, LIB_B]]).catch(() => {});
};

before(async () => {
  if (!DSN) return;
  const { migrate } = await import('../src/lib/migrate');
  ({ q } = (await import('../src/lib/db')) as any);
  ({ owned } = (await import('../src/lib/ownedCatalog')) as any);
  ({ viewCtxFor } = (await import('../src/lib/visibility')) as any);
  byIds = await import('../src/lib/byIds');
  await migrate();
  await q('DELETE FROM users WHERE username = $1', ['byid-user']);
  uid = (await q<{ id: string }>(`INSERT INTO users (display_name, username, role, password_hash, auth_kind)
    VALUES ('U','byid-user','user','x','password') RETURNING id`))[0].id;
  await cleanup();
  for (const [id, name] of [[LIB_A, 'A'], [LIB_B, 'B']]) {
    await q('INSERT INTO libraries (id, name, path) VALUES ($1,$2,$2)', [id, name]);
  }
  for (const [sid, lib] of SERIES) {
    await q(`INSERT INTO lib_series (id, source, title, folder, books_count, library_id) VALUES ($1,'T!byid',$1,$1,2,$2)`, [sid, lib]);
    for (const n of [1, 2]) {
      await q(`INSERT INTO lib_books (id, series_id, source, file, number, title, root) VALUES ($1,$2,'T!byid',$3,$4,$5,'/library')`,
        [bookOf(sid, n), sid, `T!byid/${sid}/ch${n}.cbz`, n, `Chapter ${n}`]);
    }
  }
  // An override on each kind, so the DTOs carry what the one-by-one sources resolve, not the raw rows.
  await q(`INSERT INTO series_overrides (series_id, title) VALUES ('s_byid_2', 'Renamed two')`);
  await q(`INSERT INTO book_overrides (book_id, number, title) VALUES ($1, 7, 'Seven')`, [bookOf('s_byid_1', 2)]);
});

after(async () => {
  if (!DSN) return;
  await cleanup();
  await q('DELETE FROM users WHERE username = $1', ['byid-user']).catch(() => {});
});

const oneByOne = async (fn: (ctx: any, id: string) => Promise<any>, ctx: any, ids: string[]) =>
  (await Promise.all(ids.map((id) => fn(ctx, id).catch(() => null)))).filter(Boolean);

test('series by ids: the same DTOs as owned.series, in the order asked, unknown ids left out', { skip }, async () => {
  const ctx = await viewCtxFor(uid);
  const ids = ['s_byid_3', 'nope', 's_byid_2', 's_byid_1'];
  const batch = await byIds.seriesByIdsFor(ctx, ids);
  assert.deepEqual(batch.map((s) => s.id), ['s_byid_3', 's_byid_2', 's_byid_1']);
  assert.deepEqual(batch, await oneByOne(owned.series, ctx, ids));
  assert.equal(batch[1].metadata?.title ?? batch[1].name, 'Renamed two');
});

test('chapters by ids: the same DTOs as owned.book, overrides included', { skip }, async () => {
  const ctx = await viewCtxFor(uid);
  const ids = [bookOf('s_byid_1', 2), bookOf('s_byid_3', 1), 'nope', bookOf('s_byid_2', 1)];
  const batch = await byIds.booksByIdsFor(ctx, ids);
  assert.equal(batch.length, 3);
  assert.deepEqual(batch, await oneByOne(owned.book, ctx, ids));
  assert.equal(batch[0].number, 7);
  assert.equal(batch[2].seriesTitle, 'Renamed two');
});

test('a library the viewer was not granted stays out of both, as it does one by one', { skip }, async () => {
  await q('INSERT INTO user_libraries (user_id, library_id) VALUES ($1,$2)', [uid, LIB_A]);
  try {
    const ctx = await viewCtxFor(uid);
    const sids = SERIES.map(([s]) => s);
    const s = await byIds.seriesByIdsFor(ctx, sids);
    assert.deepEqual(s.map((x) => x.id), ['s_byid_1', 's_byid_2']);
    assert.deepEqual(s, await oneByOne(owned.series, ctx, sids));
    const bids = sids.map((x) => bookOf(x, 1));
    const b = await byIds.booksByIdsFor(ctx, bids);
    assert.deepEqual(b.map((x) => x.seriesId), ['s_byid_1', 's_byid_2']);
    assert.deepEqual(b, await oneByOne(owned.book, ctx, bids));
  } finally {
    await q('DELETE FROM user_libraries WHERE user_id = $1', [uid]);
  }
});

test('no ids, no query', { skip }, async () => {
  const ctx = await viewCtxFor(uid);
  assert.deepEqual(await byIds.seriesByIdsFor(ctx, []), []);
  assert.deepEqual(await byIds.booksByIdsFor(ctx, []), []);
});
