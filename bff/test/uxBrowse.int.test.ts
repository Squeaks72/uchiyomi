// The 2026-12-02 browsing overhaul, through the real routes:
//  - Follow (lib/follow.ts): a favourite is followed and subscribed; unfollowing removes both; Profile's "Notify me about
//    followed series" off subscribes nothing and keeps every followed series followed (a subscribed-only one becomes a
//    favourite), on subscribes the favourites again.
//  - Updates and the bell are one answer over favourites AND subscriptions: a legacy subscribed-only series shows up, and
//    /api/home's updatesCount counts every followed series, not the first 20.
//  - /api/home?deck=strict leaves out series opened once and left on page 1; the default onDeck is unchanged.
//  - /api/history pages by `before`, filters by `seriesId`, and leaves out a chapter removed from it until it is read again;
//    the default answer (kouchiyomi's ?limit=50) is the same shape.
//  - The built-in list `gems` is Home's Hidden gems in full; `favorites` is called Following and holds subscribed-only ones.
//  - /api/trending says how many people read in the window.
//
// Skipped automatically unless TEST_DATABASE_URL is set.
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

const LIB = 'lib_uxb';
// 24 series: more than Home's 20-favourite rail, so the bell's count is tried past it.
const IDS = Array.from({ length: 24 }, (_, i) => `s_uxb_${String(i).padStart(2, '0')}`);
const book = (s: string, n: number) => `b_${s}_${n}`;
let q: any, app: any, viewer = '';
const H = () => ({ authorization: `Bearer ${app.jwt.sign({ sub: viewer, role: 'user' })}` });
const get = async (url: string) => {
  const r = await app.inject({ method: 'GET', url, headers: H() });
  assert.equal(r.statusCode, 200, `${url}: ${r.body}`);
  return r.json();
};
const subscribed = async (id: string) => !!(await q('SELECT 1 FROM series_subscriptions WHERE user_id = $1 AND series_id = $2', [viewer, id]))[0];
const favourite = async (id: string) => !!(await q('SELECT 1 FROM favorites WHERE user_id = $1 AND series_id = $2', [viewer, id]))[0];

async function cleanup() {
  await q('DELETE FROM reading_events WHERE series_id = ANY($1)', [IDS]).catch(() => {});
  await q('DELETE FROM read_progress WHERE series_id = ANY($1)', [IDS]).catch(() => {});
  await q('DELETE FROM series_seen WHERE series_id = ANY($1)', [IDS]).catch(() => {});
  await q('DELETE FROM favorites WHERE series_id = ANY($1)', [IDS]).catch(() => {});
  await q('DELETE FROM series_subscriptions WHERE series_id = ANY($1)', [IDS]).catch(() => {});
  await q('DELETE FROM lib_books WHERE series_id = ANY($1)', [IDS]).catch(() => {});
  await q('DELETE FROM lib_series WHERE id = ANY($1)', [IDS]).catch(() => {});
  await q('DELETE FROM libraries WHERE id = $1', [LIB]).catch(() => {});
  await q(`DELETE FROM users WHERE username = 'uxb-viewer'`).catch(() => {});
}

before(async () => {
  if (!DSN) return;
  const { migrate } = await import('../src/lib/migrate');
  ({ q } = (await import('../src/lib/db')) as any);
  await migrate();
  await cleanup();
  await q(`INSERT INTO libraries (id, name, path, age_rating) VALUES ($1,'Uxb','/uxb',NULL)`, [LIB]);
  for (const id of IDS) {
    await q(`INSERT INTO lib_series (id, source, title, folder, books_count, library_id) VALUES ($1,'T!uxb',$1,$1,3,$2)`, [id, LIB]);
    for (let n = 1; n <= 3; n++) {
      await q(`INSERT INTO lib_books (id, series_id, source, file, number, title, root, mtime) VALUES ($1,$2,'T!uxb',$3,$4,$5,'/library',$6)`,
        [book(id, n), id, `T!uxb/${id}/ch${n}.cbz`, n, `Chapter ${n}`, Date.now() - n * 3600_000]);
    }
  }
  viewer = (await q(`INSERT INTO users (username, display_name, password_hash, role, auth_kind)
    VALUES ('uxb-viewer','uxb-viewer','x','user','password') RETURNING id`))[0].id;
  await q('INSERT INTO user_libraries (user_id, library_id) VALUES ($1,$2)', [viewer, LIB]);

  const Fastify = (await import('fastify')).default;
  const jwt = (await import('@fastify/jwt')).default;
  app = Fastify();
  await app.register(jwt, { secret: process.env.JWT_SECRET! });
  await app.register((await import('../src/routes/catalog')).default);
  await app.register((await import('../src/routes/personal')).default);
  await app.register((await import('../src/routes/versions')).default);
  await app.ready();
});

after(async () => {
  if (!DSN) return;
  await app?.close();
  await cleanup();
  await (await import('../src/lib/db')).pool.end().catch(() => {});
});

test('Follow: a favourite is subscribed too, unfollowing removes both, and the notices switch keeps everything followed', { skip }, async () => {
  const [a, b, c] = IDS;
  let r = await app.inject({ method: 'POST', url: '/api/favorites', headers: H(), payload: { seriesId: a } });
  assert.equal(r.statusCode, 200, r.body);
  assert.ok(await favourite(a) && await subscribed(a), 'following did not subscribe');
  let s = await get(`/api/series/${a}/subscription`);
  assert.equal(s.following, true); assert.equal(s.favorite, true); assert.equal(s.notify, true);
  r = await app.inject({ method: 'DELETE', url: `/api/favorites/${a}`, headers: H() });
  assert.equal(r.statusCode, 200);
  assert.ok(!(await favourite(a)) && !(await subscribed(a)), 'unfollowing left a half behind');

  // A legacy subscription with no favourite is followed, and unfollowing it removes it.
  await q('INSERT INTO series_subscriptions (user_id, series_id) VALUES ($1,$2)', [viewer, b]);
  s = await get(`/api/series/${b}/subscription`);
  assert.equal(s.following, true); assert.equal(s.favorite, false);
  const following = await get('/api/collections/favorites');
  assert.equal(following.name, 'Following');
  assert.ok(following.items.some((x: any) => x.id === b), 'the Following list leaves out a subscribed-only series');

  // Notices off: b becomes a favourite (still followed), nothing is subscribed; a new follow is not subscribed.
  r = await app.inject({ method: 'PUT', url: '/api/follow/notify', headers: H(), payload: { on: false } });
  assert.equal(r.statusCode, 200, r.body);
  assert.ok(await favourite(b) && !(await subscribed(b)), 'turning notices off unfollowed, or left a subscription');
  await app.inject({ method: 'POST', url: '/api/favorites', headers: H(), payload: { seriesId: c } });
  assert.ok(await favourite(c) && !(await subscribed(c)), 'a follow with notices off subscribed');
  assert.equal((await get('/api/follow/notify')).on, false);
  // On again: every favourite is subscribed.
  await app.inject({ method: 'PUT', url: '/api/follow/notify', headers: H(), payload: { on: true } });
  assert.ok(await subscribed(b) && await subscribed(c));
  assert.equal((await app.inject({ method: 'PUT', url: '/api/follow/notify', headers: H(), payload: { on: 'yes' } })).statusCode, 400);
  await q('DELETE FROM favorites WHERE user_id = $1', [viewer]);
  await q('DELETE FROM series_subscriptions WHERE user_id = $1', [viewer]);
});

test('Updates and the bell: one count over every followed series, subscribed-only ones included', { skip }, async () => {
  // 22 favourites and 1 subscription only, all seen at one chapter fewer than they have.
  const favs = IDS.slice(0, 22), subOnly = IDS[22];
  await q('DELETE FROM favorites WHERE user_id = $1', [viewer]);
  await q('DELETE FROM series_subscriptions WHERE user_id = $1', [viewer]);
  for (const id of favs) await q('INSERT INTO favorites (user_id, series_id) VALUES ($1,$2)', [viewer, id]);
  await q('INSERT INTO series_subscriptions (user_id, series_id) VALUES ($1,$2)', [viewer, subOnly]);
  for (const id of [...favs, subOnly]) await q(`INSERT INTO series_seen (user_id, series_id, seen_books_count) VALUES ($1,$2,2)
    ON CONFLICT (user_id, series_id) DO UPDATE SET seen_books_count = 2`, [viewer, id]);
  const updates = (await get('/api/updates')).content;
  assert.equal(updates.length, 23, 'the Updates list is not every followed series with a new chapter');
  assert.ok(updates.some((u: any) => u.series.id === subOnly), 'a subscribed-only series is not in Updates');
  const home = await get('/api/home');
  assert.equal(home.updatesCount, 23, 'the phone\'s bell counts only Home\'s 20 favourites');
  // New in series you follow: the followed series with a recent chapter.
  assert.ok(Array.isArray(home.followedNew) && home.followedNew.length === 20, 'Home has no followed-new rail');
  // Clear: the list empties; no chapter is marked read.
  assert.equal((await app.inject({ method: 'POST', url: '/api/updates/seen', headers: H() })).statusCode, 200);
  assert.equal((await get('/api/updates')).content.length, 0);
  assert.equal((await q('SELECT count(*)::int AS n FROM read_progress WHERE user_id = $1', [viewer]))[0].n, 0, 'Clear marked chapters read');
  // A member may not make the server ask the sources.
  assert.equal((await app.inject({ method: 'POST', url: '/api/updates/check', headers: H() })).statusCode, 403);
  await q('DELETE FROM favorites WHERE user_id = $1', [viewer]);
  await q('DELETE FROM series_subscriptions WHERE user_id = $1', [viewer]);
});

test('Keep reading, strict: a series left on page 1 drops out; two pages in, or a finished chapter, stays', { skip }, async () => {
  const [peek, twoPages, finished] = IDS.slice(0, 3);
  const prog = (s: string, n: number, page: number, done: boolean) =>
    q(`INSERT INTO read_progress (user_id, book_id, series_id, page, completed, updated_at) VALUES ($1,$2,$3,$4,$5, now())`, [viewer, book(s, n), s, page, done]);
  await prog(peek, 1, 1, false);
  await prog(twoPages, 1, 2, false);
  await prog(finished, 1, 10, true);
  await prog(finished, 2, 1, false);
  const all = (await get('/api/home')).onDeck.map((b: any) => b.seriesId);
  for (const s of [peek, twoPages, finished]) assert.ok(all.includes(s), `the default onDeck lost ${s}`);
  const strict = (await get('/api/home?deck=strict')).onDeck.map((b: any) => b.seriesId);
  assert.ok(!strict.includes(peek), 'a series opened once at page 1 is still in Keep reading');
  assert.ok(strict.includes(twoPages) && strict.includes(finished));
  await q('DELETE FROM read_progress WHERE user_id = $1', [viewer]);
});

test('History: the default answer, Load more by `before`, one series, and Remove until read again', { skip }, async () => {
  const ev = (s: string, n: number, minsAgo: number) =>
    q(`INSERT INTO reading_events (user_id, book_id, series_id, page, completed, created_at) VALUES ($1,$2,$3,3,false, now() - make_interval(mins => $4))`,
      [viewer, book(s, n), s, minsAgo]);
  await ev(IDS[0], 1, 30); await ev(IDS[0], 2, 20); await ev(IDS[1], 1, 10);
  const first = (await get('/api/history?limit=50')).content;
  assert.deepEqual(first.map((r: any) => r.book_id), [book(IDS[1], 1), book(IDS[0], 2), book(IDS[0], 1)]);
  assert.deepEqual(Object.keys(first[0]).sort(), ['book_id', 'book_title', 'completed', 'created_at', 'page', 'series_id', 'series_title']);
  const page1 = (await get('/api/history?limit=2')).content;
  const page2 = (await get(`/api/history?limit=2&before=${encodeURIComponent(new Date(page1[1].created_at).toISOString())}`)).content;
  assert.deepEqual(page2.map((r: any) => r.book_id), [book(IDS[0], 1)], 'Load more does not continue after the last row');
  assert.deepEqual((await get(`/api/history?seriesId=${IDS[0]}`)).content.map((r: any) => r.book_id), [book(IDS[0], 2), book(IDS[0], 1)]);
  assert.equal((await app.inject({ method: 'GET', url: '/api/history?before=nonsense', headers: H() })).statusCode, 400);
  // Removed: gone from History, the events kept; read again: back.
  assert.equal((await app.inject({ method: 'PUT', url: `/api/history/${book(IDS[1], 1)}/hidden`, headers: H() })).statusCode, 200);
  assert.ok(!(await get('/api/history')).content.some((r: any) => r.book_id === book(IDS[1], 1)), 'a removed chapter is still in History');
  assert.equal((await q('SELECT count(*)::int AS n FROM reading_events WHERE user_id = $1', [viewer]))[0].n, 3, 'Remove deleted reading events');
  await q(`INSERT INTO reading_events (user_id, book_id, series_id, page, completed, created_at) VALUES ($1,$2,$3,4,false, now() + interval '1 second')`, [viewer, book(IDS[1], 1), IDS[1]]);
  assert.ok((await get('/api/history')).content.some((r: any) => r.book_id === book(IDS[1], 1)), 'reading it again did not bring it back');
  await q('DELETE FROM reading_events WHERE user_id = $1', [viewer]);
  await q('DELETE FROM history_hidden WHERE user_id = $1', [viewer]);
});

test('the built-in Hidden gems list answers, and trending says how many read', { skip }, async () => {
  const gems = await get('/api/collections/gems');
  assert.equal(gems.id, 'gems'); assert.equal(gems.builtin, true); assert.ok(Array.isArray(gems.items));
  const trending = await get('/api/trending');
  assert.equal(typeof trending.readers, 'number');
});
