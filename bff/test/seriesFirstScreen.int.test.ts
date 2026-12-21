// The series page's first screen in one request (routes/seriesFirstScreen.ts, fork 2026-12-21).
//
// The claim the web side builds on (web/lib/seriesFirstScreen.ts puts each answer into the page's own query): every part
// is EXACTLY what its own route answers this caller -- same body, same status -- for an admin and for a member, with the
// 18+ reveal passed on, and nothing but the fixed list can be asked for.
// Skipped automatically unless TEST_DATABASE_URL is set.
import test from 'node:test';
import assert from 'node:assert/strict';

const DSN = process.env.TEST_DATABASE_URL;
if (DSN) {
  process.env.DATABASE_URL = DSN;
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-16-chars';
  process.env.CONFIG_DIR = process.env.CONFIG_DIR || '/tmp/uchiyomi-test-config';
  process.env.LIBRARY_BACKEND = 'owned';
}
const skip = DSN ? false : 'set TEST_DATABASE_URL to run';

const S = 's_fs_one';
const USERS = ['fs-admin', 'fs-member'];

async function setup() {
  const { migrate } = await import('../src/lib/migrate');
  const { q } = await import('../src/lib/db');
  const Fastify = (await import('fastify')).default;
  const jwt = (await import('@fastify/jwt')).default;
  await migrate();
  await q('DELETE FROM read_progress WHERE series_id = $1', [S]).catch(() => {});
  await q('DELETE FROM lib_books WHERE series_id = $1', [S]);
  await q('DELETE FROM lib_series WHERE id = $1', [S]);
  await q('DELETE FROM users WHERE username = ANY($1)', [USERS]);
  await q(`INSERT INTO lib_series (id, source, title, folder, books_count) VALUES ($1,'T!fs','First Screen',$2,3)`, [S, `T!fs/${S}`]);
  for (let n = 1; n <= 3; n++) {
    await q(`INSERT INTO lib_books (id, series_id, source, file, number, title, pages) VALUES ($1,$2,'T!fs',$3,$4,$5,20)`,
      [`b_fs_${n}`, S, `T!fs/${S}/ch${n}.cbz`, n, `Chapter ${n}`]);
  }
  const mk = async (name: string, role: string) => (await q<{ id: string }>(
    `INSERT INTO users (username, display_name, password_hash, role, auth_kind) VALUES ($1,$1,'x',$2,'password') RETURNING id`, [name, role]))[0].id;
  const admin = await mk('fs-admin', 'admin');
  const member = await mk('fs-member', 'user');
  await q(`INSERT INTO read_progress (user_id, book_id, series_id, page, completed) VALUES ($1,'b_fs_1',$2,20,true)`, [member, S]);

  const app = Fastify();
  await app.register(jwt, { secret: process.env.JWT_SECRET! });
  // The plugins that serve the parts (server.ts registers them all; a part whose route is not here answers 404 both ways).
  for (const mod of ['catalog', 'personal', 'versions']) await app.register((await import(`../src/routes/${mod}`)).default);
  await app.ready();
  const auth = (sub: string, role: string) => ({ authorization: `Bearer ${app.jwt.sign({ sub, role })}` });
  return { app, q, admin: auth(admin, 'admin'), member: auth(member, 'user') };
}

test('every part is what its own route answers, for an admin and a member', { skip }, async (t) => {
  const env = await setup();
  t.after(() => env.app.close());
  const { FIRST_SCREEN_PARTS } = await import('../src/routes/seriesFirstScreen');
  for (const who of [env.admin, env.member]) {
    const r = await env.app.inject({ method: 'GET', url: `/api/series/${S}/first-screen`, headers: who });
    assert.equal(r.statusCode, 200);
    assert.match(String(r.headers['cache-control']), /no-store/);
    const { answers } = r.json() as { answers: Record<string, { status: number; body?: unknown }> };
    assert.deepEqual(Object.keys(answers).sort(), Object.values(FIRST_SCREEN_PARTS).map((f) => f(S)).sort(), 'every part, keyed by its own URL');
    for (const [url, a] of Object.entries(answers)) {
      const own = await env.app.inject({ method: 'GET', url, headers: who });
      if (a.status === 0) continue; // left out as slow: the page asks itself
      assert.equal(a.status, own.statusCode, `${url}: status`);
      if (own.statusCode === 200 && /json/.test(String(own.headers['content-type']))) {
        // Volatile timestamps aside, the same answer: compared as JSON.
        assert.deepEqual(stripVolatile(a.body), stripVolatile(own.json()), `${url}: body`);
      } else {
        assert.equal(a.body, undefined, `${url}: a refusal carries no body`);
      }
    }
  }
  // The core three are always there for a viewer who may open the series.
  const r = await env.app.inject({ method: 'GET', url: `/api/series/${S}/first-screen?parts=series,books,listing`, headers: env.member });
  const a = r.json().answers;
  assert.equal(a[`/api/series/${S}`].status, 200);
  const books = a[`/api/series/${S}/books?page=0&size=1000&sort=metadata.numberSort,asc`];
  assert.equal(books.status, 200);
  assert.deepEqual(books.body.content.map((b: { id: string }) => b.id), ['b_fs_1', 'b_fs_2', 'b_fs_3']);
  // The member's own reading rides along (the bundle asks AS the caller).
  assert.equal(books.body.content[0].readProgress?.completed, true);
  // An admin route answers a member 403, exactly as it would on its own.
  const adm = (await env.app.inject({ method: 'GET', url: `/api/series/${S}/first-screen?parts=scanlators,versionBlocks`, headers: env.member })).json().answers;
  for (const x of Object.values<{ status: number }>(adm)) assert.ok([403, 404].includes(x.status), JSON.stringify(adm));
});

test('only named parts, only the fixed list, only signed in, and a series that is not there is a 404 part', { skip }, async (t) => {
  const env = await setup();
  t.after(() => env.app.close());
  const r = await env.app.inject({ method: 'GET', url: `/api/series/${S}/first-screen?parts=series,kept,/api/admin/users,nope`, headers: env.member });
  assert.deepEqual(Object.keys(r.json().answers).sort(), [`/api/series/${S}`, `/api/series/${S}/kept`].sort(), 'unknown names are ignored, never fetched');
  assert.equal((await env.app.inject({ method: 'GET', url: `/api/series/${S}/first-screen` })).statusCode, 401);
  assert.equal((await env.app.inject({ method: 'GET', url: '/api/series/..%2Fadmin/first-screen', headers: env.member })).statusCode, 400);
  const gone = (await env.app.inject({ method: 'GET', url: '/api/series/s_fs_missing/first-screen?parts=series', headers: env.member })).json();
  assert.equal(gone.answers['/api/series/s_fs_missing'].status, 404);
});

/** Fields that move between two asks a moment apart (server clocks, cache ages). */
function stripVolatile(v: unknown): unknown {
  return JSON.parse(JSON.stringify(v), (k, x) => (/^(checkedAt|now|serverTime|generatedAt|at|ms)$/.test(k) ? undefined : x));
}
