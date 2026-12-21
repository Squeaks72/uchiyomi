// routes/seriesFirstScreen.ts without a database: what it passes on to each part, what it waits for, what it refuses.
// The int test (seriesFirstScreen.int.test.ts) holds the real routes' answers against the bundle's.
import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import seriesFirstScreenRoutes, { FIRST_SCREEN_PARTS, PART_WAIT_MS, partsAsked } from '../src/routes/seriesFirstScreen';

/** An app whose every part route echoes what it was asked with; `slow` parts answer after `slowMs`. */
async function echoApp(slow: Set<string> = new Set(), slowMs = 0) {
  const app = Fastify();
  const seen: string[] = [];
  app.addHook('onRequest', async (req) => { seen.push(req.url); });
  for (const [name, url] of Object.entries(FIRST_SCREEN_PARTS)) {
    const path = url(':id').replace(/\?.*$/, '');
    app.get(path, async (req) => {
      if (slow.has(name)) await new Promise((r) => setTimeout(r, slowMs));
      return { name, query: req.query, auth: req.headers.authorization ?? null, lang: req.headers['accept-language'] ?? null };
    });
  }
  await app.register(seriesFirstScreenRoutes);
  await app.ready();
  return { app, seen };
}

test('the parts are asked as the caller: their headers, and the 18+ reveal on every URL', async (t) => {
  const { app } = await echoApp();
  t.after(() => app.close());
  const headers = { authorization: 'Bearer abc', 'accept-language': 'de' };
  const plain = (await app.inject({ method: 'GET', url: '/api/series/s_1/first-screen?parts=series,books', headers })).json();
  const series = plain.answers['/api/series/s_1'];
  assert.equal(series.status, 200);
  assert.equal(series.body.auth, 'Bearer abc');
  assert.equal(series.body.lang, 'de');
  assert.equal(series.body.query.adult, undefined, 'no reveal asked, none passed on');
  assert.equal(plain.answers['/api/series/s_1/books?page=0&size=1000&sort=metadata.numberSort,asc'].body.query.size, '1000');
  const shown = (await app.inject({ method: 'GET', url: '/api/series/s_1/first-screen?parts=series,books&adult=1', headers })).json();
  assert.equal(shown.answers['/api/series/s_1'].body.query.adult, '1');
  assert.equal(shown.answers['/api/series/s_1/books?page=0&size=1000&sort=metadata.numberSort,asc'].body.query.adult, '1');
});

test('nothing outside the table is ever asked, and a bad id asks nothing', async (t) => {
  const { app, seen } = await echoApp();
  t.after(() => app.close());
  seen.length = 0;
  await app.inject({ method: 'GET', url: '/api/series/s_1/first-screen?parts=series,../../admin,users' });
  assert.deepEqual(seen.filter((u) => !u.includes('first-screen')), ['/api/series/s_1']);
  seen.length = 0;
  assert.equal((await app.inject({ method: 'GET', url: '/api/series/a%20b/first-screen' })).statusCode, 400);
  assert.deepEqual(seen.filter((u) => !u.includes('first-screen')), []);
  assert.deepEqual(partsAsked('books,series'), ['series', 'books'], 'in the table order');
  assert.deepEqual(partsAsked(undefined), Object.keys(FIRST_SCREEN_PARTS));
});

test('a slow part is left out (status 0) instead of holding the answer; the core parts are always waited for', async (t) => {
  const { app } = await echoApp(new Set(['volumes', 'listing']), PART_WAIT_MS + 400);
  t.after(() => app.close());
  const t0 = Date.now();
  const r = (await app.inject({ method: 'GET', url: '/api/series/s_1/first-screen?parts=series,listing,volumes,kept' })).json();
  assert.equal(r.answers['/api/series/s_1/volumes'].status, 0, 'slow volumes left for the page to ask');
  assert.equal(r.answers['/api/series/s_1/volumes'].body, undefined);
  assert.equal(r.answers['/api/series/s_1/listing'].status, 200, 'the listing draws the rows: waited for');
  assert.equal(r.answers['/api/series/s_1/kept'].status, 200);
  assert.ok(Date.now() - t0 >= PART_WAIT_MS + 300, 'it did wait for the listing');
});

test('the web table and this one name the same parts at the same URLs', async () => {
  const { readFileSync } = await import('fs');
  const { join } = await import('path');
  const web = readFileSync(join(__dirname, '..', '..', 'web', 'lib', 'seriesFirstScreen.ts'), 'utf8');
  const names = [...web.matchAll(/\{ name: '([A-Za-z]+)'/g)].map((m) => m[1]);
  assert.deepEqual(names, Object.keys(FIRST_SCREEN_PARTS), 'web/lib/seriesFirstScreen.ts PARTS, in the same order');
});
