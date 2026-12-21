// Reading orders (fork, review 2026-12-21 #14) against Postgres: a .cbl import makes a list whose entries find their
// held issues (and keep the rest for later), Continue points at the first unread held one, a chapter the library gains
// later is matched on the owner's next read, a private series of someone else's is never matched, named or counted,
// chapters picked in the app append in order, and remove/reorder/export work.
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

const CBL = `<?xml version="1.0"?>
<ReadingList><Name>RO Event</Name><Books>
  <Book Series="RO Prelude" Number="1" Volume="2006" Year="2006" />
  <Book Series="RO Main Event" Number="1" Volume="2006" Year="2006" />
  <Book Series="RO Tie-In" Number="5" Volume="2006" Year="2006" />
  <Book Series="RO Main Event" Number="2" Volume="2006" Year="2006" />
  <Book Series="RO Secret Run" Number="1" Volume="2006" Year="2006" />
  <Book Series="RO Nobody Has" Number="1" Volume="2006" Year="2006" />
</Books></ReadingList>`;

test('reading orders: import, match, continue, later matches, privacy, picked chapters', { skip }, async (t) => {
  const { migrate } = await import('../src/lib/migrate');
  const { q, pool } = await import('../src/lib/db');
  const routes = (await import('../src/routes/personal')).default;
  const Fastify = (await import('fastify')).default;
  const jwt = (await import('@fastify/jwt')).default;
  await migrate();
  const SERIES = ['s_ro_pre', 's_ro_main', 's_ro_tie', 's_ro_secret', 's_ro_manga'];
  await q('DELETE FROM lib_series WHERE id = ANY($1)', [SERIES]);
  await q(`DELETE FROM users WHERE username LIKE 'ro-%'`);
  const mk = async (name: string) => (await q<{ id: string }>(
    `INSERT INTO users (username, display_name, password_hash, role, auth_kind) VALUES ($1,$1,'x','user','password') RETURNING id`, [name]))[0].id;
  const me = await mk('ro-me');
  const other = await mk('ro-other');
  const series = (id: string, title: string, priv = false) => q(
    `INSERT INTO lib_series (id, source, title, folder, books_count, is_private, owner_user_id) VALUES ($1,'T!ro',$2,$1,1,$3,$4)`,
    [id, title, priv, priv ? other : null]);
  const book = (id: string, sid: string, n: number) => q(
    `INSERT INTO lib_books (id, series_id, source, file, number, pages) VALUES ($1,$2,'T!ro',$1,$3,20)`, [id, sid, n]);
  await series('s_ro_pre', 'RO Prelude (2006)');
  await series('s_ro_main', 'RO Main Event');
  await series('s_ro_tie', 'RO Tie-In');
  await series('s_ro_secret', 'RO Secret Run', true);
  await series('s_ro_manga', 'RO Manga');
  await book('b_ro_pre1', 's_ro_pre', 1);
  await book('b_ro_main1', 's_ro_main', 1);
  await book('b_ro_main2', 's_ro_main', 2);
  await book('b_ro_secret1', 's_ro_secret', 1);
  for (const n of [1, 2, 3]) await book(`b_ro_manga${n}`, 's_ro_manga', n);

  const app = Fastify();
  await app.register(jwt, { secret: process.env.JWT_SECRET! });
  await app.register(routes);
  await app.ready();
  const auth = { authorization: `Bearer ${app.jwt.sign({ sub: me, role: 'user' })}` };
  const call = (method: any, url: string, payload?: unknown) => app.inject({ method, url, headers: auth, ...(payload ? { payload: payload as any } : {}) });
  const order = async (id: string) => { const r = await call('GET', `/api/collections/${id}/order`); assert.equal(r.statusCode, 200, r.body); return r.json(); };

  try {
    let id = '';
    await t.test('a .cbl makes a list; held issues are matched, the rest kept; a private run is not matched or counted', async () => {
      const r = await call('POST', '/api/collections/import-cbl', { xml: CBL });
      assert.equal(r.statusCode, 200, r.body);
      const out = r.json();
      id = out.id;
      assert.equal(out.name, 'RO Event');
      assert.equal(out.total, 6);
      assert.equal(out.held, 3, 'Prelude 1, Main 1, Main 2; not the Tie-In (no #5), not the private run');
      const o = await order(id);
      assert.deepEqual(o.entries.map((e: any) => e.bookId), ['b_ro_pre1', 'b_ro_main1', null, 'b_ro_main2', null, null]);
      assert.equal(o.entries[4].seriesId, null, 'the private run is not named');
      assert.equal(o.next.bookId, 'b_ro_pre1');
      const items = (await call('GET', `/api/collections/${id}`)).json().items.map((s: any) => s.id).sort();
      assert.deepEqual(items, ['s_ro_main', 's_ro_pre', 's_ro_tie'], 'the matched runs are the list\'s series; never the private one');
    });

    await t.test('Continue moves past what was read', async () => {
      await q(`INSERT INTO read_progress (user_id, book_id, series_id, page, completed) VALUES ($1,'b_ro_pre1','s_ro_pre',20,true),($1,'b_ro_main1','s_ro_main',4,false)`, [me]);
      const o = await order(id);
      assert.equal(o.read, 1);
      assert.equal(o.next.bookId, 'b_ro_main1');
      assert.equal(o.entries[1].page, 4);
    });

    await t.test('an issue the library gains later is matched on the next match', async () => {
      await book('b_ro_tie5', 's_ro_tie', 5);
      const r = await call('POST', `/api/collections/${id}/order/match`);
      assert.equal(r.statusCode, 200, r.body);
      assert.equal(r.json().held, 4);
      assert.equal((await order(id)).entries[2].bookId, 'b_ro_tie5');
    });

    await t.test('chapters picked in the app append in the order given; one the viewer may not open is skipped', async () => {
      const r = await call('POST', `/api/collections/${id}/order`, { bookIds: ['b_ro_manga3', 'b_ro_manga1', 'b_ro_secret1'] });
      assert.equal(r.statusCode, 200, r.body);
      assert.deepEqual(r.json(), { ok: true, added: 2, skipped: 1 });
      const o = await order(id);
      assert.deepEqual(o.entries.slice(-2).map((e: any) => [e.seriesName, e.number, e.bookId]), [['RO Manga', '3', 'b_ro_manga3'], ['RO Manga', '1', 'b_ro_manga1']]);
    });

    await t.test('remove and reorder keep positions dense', async () => {
      const before = (await order(id)).entries;
      let r = await call('POST', `/api/collections/${id}/order/remove`, { positions: [5] });
      assert.equal(r.json().removed, 1);
      const mid = (await order(id)).entries;
      assert.deepEqual(mid.map((e: any) => e.position), [0, 1, 2, 3, 4, 5, 6]);
      assert.deepEqual(mid.map((e: any) => e.seriesName), before.filter((e: any) => e.position !== 5).map((e: any) => e.seriesName));
      r = await call('PUT', `/api/collections/${id}/order`, { positions: [6, 5] });
      assert.equal(r.statusCode, 200, r.body);
      const after = (await order(id)).entries;
      assert.deepEqual(after.slice(0, 2).map((e: any) => e.bookId), ['b_ro_manga1', 'b_ro_manga3']);
      assert.deepEqual(after.map((e: any) => e.position), [0, 1, 2, 3, 4, 5, 6]);
    });

    await t.test('the order exports as a .cbl that imports again', async () => {
      const r = await call('GET', `/api/collections/${id}/order.cbl`);
      assert.equal(r.statusCode, 200);
      assert.match(r.headers['content-type'] as string, /xml/);
      const again = await call('POST', '/api/collections/import-cbl', { xml: r.body, name: 'RO Copy' });
      assert.equal(again.json().total, 7);
      assert.equal(again.json().name, 'RO Copy');
    });

    await t.test('someone else may not read a private list\'s order, nor change it; a bad file is a 400', async () => {
      const theirs = { authorization: `Bearer ${app.jwt.sign({ sub: other, role: 'user' })}` };
      assert.equal((await app.inject({ method: 'GET', url: `/api/collections/${id}/order`, headers: theirs })).statusCode, 404);
      assert.equal((await app.inject({ method: 'POST', url: `/api/collections/${id}/order/match`, headers: theirs })).statusCode, 404);
      assert.equal((await call('POST', '/api/collections/import-cbl', { xml: '<html/>' })).statusCode, 400);
    });
  } finally {
    await app.close();
    await q(`DELETE FROM read_progress WHERE user_id = ANY($1)`, [[me, other]]).catch(() => {});
    await q(`DELETE FROM collections WHERE user_id = ANY($1)`, [[me, other]]).catch(() => {});
    await q('DELETE FROM lib_series WHERE id = ANY($1)', [SERIES]).catch(() => {});
    await q(`DELETE FROM users WHERE username LIKE 'ro-%'`).catch(() => {});
    await pool.end().catch(() => {});
  }
});
