// "Next in reading order" (fork 2026-12-21): GET /api/books/:id/reading-orders, lib/readingOrder.ts ordersAfter.
// A chapter in a list's order offers the next entry THIS viewer may open: entries the library lacks and series they may not
// list are passed over (and counted), another account's private list says nothing, a shared one does, and the last entry
// has no next. Skipped automatically unless TEST_DATABASE_URL is set.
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

test('next in reading order: skips what this viewer cannot open, private lists stay private, shared ones speak', { skip }, async (t) => {
  const { migrate } = await import('../src/lib/migrate');
  const { q } = await import('../src/lib/db');
  const routes = (await import('../src/routes/personal')).default;
  const Fastify = (await import('fastify')).default;
  const jwt = (await import('@fastify/jwt')).default;
  await migrate();
  const SERIES = ['s_ron_a', 's_ron_b', 's_ron_c'];
  await q('DELETE FROM read_progress WHERE series_id = ANY($1)', [SERIES]);
  await q('DELETE FROM lib_books WHERE series_id = ANY($1)', [SERIES]);
  await q('DELETE FROM lib_series WHERE id = ANY($1)', [SERIES]);
  await q(`DELETE FROM users WHERE username LIKE 'ron-%'`);
  const mk = async (name: string) => (await q<{ id: string }>(
    `INSERT INTO users (username, display_name, password_hash, role, auth_kind) VALUES ($1,$1,'x','user','password') RETURNING id`, [name]))[0].id;
  const me = await mk('ron-me');
  const other = await mk('ron-other');
  const series = (id: string, title: string, owner: string | null = null) => q(
    `INSERT INTO lib_series (id, source, title, folder, books_count, is_private, owner_user_id) VALUES ($1,'T!ron',$2,$1,1,$3,$4)`,
    [id, title, !!owner, owner]);
  const book = (id: string, sid: string, n: number, name: string | null = null) => q(
    `INSERT INTO lib_books (id, series_id, source, file, number, pages, chapter_name) VALUES ($1,$2,'T!ron',$1,$3,20,$4)`, [id, sid, n, name]);
  await series('s_ron_a', 'Event');
  await series('s_ron_b', 'Tie-In');
  await series('s_ron_c', 'Secret Run', other); // the other account's private library
  await book('b_ron_a1', 's_ron_a', 1);
  await book('b_ron_a2', 's_ron_a', 2);
  await book('b_ron_b1', 's_ron_b', 1, 'The Crossing');
  await book('b_ron_c1', 's_ron_c', 1);
  const list = (await q<{ id: string }>(`INSERT INTO collections (user_id, name) VALUES ($1,'Big Event') RETURNING id`, [me]))[0].id;
  const entry = (pos: number, name: string, num: string, sid: string | null, bid: string | null) => q(
    `INSERT INTO collection_order (collection_id, position, series_name, number, matched_series, matched_book, matched_at) VALUES ($1,$2,$3,$4,$5,$6,now())`,
    [list, pos, name, num, sid, bid]);
  await entry(0, 'Event', '1', 's_ron_a', 'b_ron_a1');
  await entry(1, 'Secret Run', '1', 's_ron_c', 'b_ron_c1');
  await entry(2, 'Nobody Has', '1', null, null);
  await entry(3, 'Tie-In', '1', 's_ron_b', 'b_ron_b1');
  await entry(4, 'Event', '2', 's_ron_a', 'b_ron_a2');

  const app = Fastify();
  await app.register(jwt, { secret: process.env.JWT_SECRET! });
  await app.register(routes);
  await app.ready();
  t.after(() => app.close());
  const as = (uid: string) => ({ authorization: `Bearer ${app.jwt.sign({ sub: uid, role: 'user' })}` });
  const ask = async (uid: string, bookId: string) => {
    const r = await app.inject({ method: 'GET', url: `/api/books/${bookId}/reading-orders`, headers: as(uid) });
    assert.equal(r.statusCode, 200);
    return r.json().content as Array<{ listId: string; listName: string; position: number; total: number; skipped: number; next: any }>;
  };

  // From chapter 1 of the event, the next one I may open is the tie-in: the private run and the unheld entry are passed over.
  const [a1] = await ask(me, 'b_ron_a1');
  assert.equal(a1.listId, list);
  assert.equal(a1.listName, 'Big Event');
  assert.equal(a1.position, 0);
  assert.equal(a1.total, 5);
  assert.equal(a1.skipped, 2);
  assert.deepEqual({ ...a1.next }, { position: 3, bookId: 'b_ron_b1', seriesId: 's_ron_b', seriesTitle: 'Tie-In', number: '1', bookTitle: 'The Crossing', read: false });
  // Back into the event after the tie-in; and read state is mine.
  await q(`INSERT INTO read_progress (user_id, book_id, series_id, page, completed) VALUES ($1,'b_ron_a2','s_ron_a',20,true)`, [me]);
  const [b1] = await ask(me, 'b_ron_b1');
  assert.equal(b1.next.bookId, 'b_ron_a2');
  assert.equal(b1.next.read, true);
  assert.equal(b1.skipped, 0);
  // The last entry: nothing after it.
  const [a2] = await ask(me, 'b_ron_a2');
  assert.equal(a2.next, null);
  assert.equal(a2.skipped, 0);
  // A chapter in no order.
  assert.deepEqual(await ask(me, 'b_ron_zz'), []);

  // My list is mine: the other account learns nothing about it.
  assert.deepEqual(await ask(other, 'b_ron_a1'), []);
  // Shared, it speaks to them too -- with THEIR view: their private run is theirs to open.
  await q('UPDATE collections SET shared = true WHERE id = $1', [list]);
  const [theirs] = await ask(other, 'b_ron_a1');
  assert.equal(theirs.next.bookId, 'b_ron_c1');
  assert.equal(theirs.skipped, 0);
  // A chapter I may not open says nothing about the orders it is in, even shared ones.
  assert.deepEqual(await ask(me, 'b_ron_c1'), []);
});
