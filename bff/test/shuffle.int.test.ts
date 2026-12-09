// Shuffle reading (routes/shuffle.ts): unread series first, opened where the reader left off; a library read to the end starts a
// series again at chapter one; nothing the viewer may not see is ever picked. Skipped unless TEST_DATABASE_URL is set.
import test from 'node:test';
import assert from 'node:assert/strict';

const DSN = process.env.TEST_DATABASE_URL;
if (DSN) {
  process.env.DATABASE_URL = DSN;
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-16-chars';
  process.env.CONFIG_DIR = process.env.CONFIG_DIR || '/tmp/uchiyomi-test-config';
}
const skip = DSN ? false : 'set TEST_DATABASE_URL to run';

test('shuffle picks', { skip }, async (t) => {
  const { migrate } = await import('../src/lib/migrate');
  const { q, pool } = await import('../src/lib/db');
  const routes = (await import('../src/routes/shuffle')).default;
  const Fastify = (await import('fastify')).default;
  const jwt = (await import('@fastify/jwt')).default;
  await migrate();
  await q('TRUNCATE lib_series CASCADE');
  await q(`DELETE FROM users WHERE username LIKE 'sh-%'`);
  const mk = async (n: string) => (await q<{ id: string }>(
    `INSERT INTO users (username, display_name, password_hash, role, auth_kind) VALUES ($1,$1,'x','user','password') RETURNING id`, [n]))[0].id;
  const me = await mk('sh-me'); const other = await mk('sh-other');
  const series = async (id: string, chapters: number[], priv = false) => {
    await q(`INSERT INTO lib_series (id, source, title, folder, books_count, is_private, owner_user_id) VALUES ($1,'T!sh',$1,$1,$2,$3,$4)`,
      [id, chapters.length, priv, priv ? other : null]);
    for (const n of chapters) await q(`INSERT INTO lib_books (id, series_id, source, file, number, title, pages) VALUES ($1,$2,'T!sh',$3,$4,$1,10)`,
      [`${id}_${n}`, id, `T!sh/${id}/${n}.cbz`, n]);
  };
  const read = (book: string, completed: boolean, page = 5) => q(
    `INSERT INTO read_progress (user_id, book_id, series_id, page, completed) VALUES ($1,$2,(SELECT series_id FROM lib_books WHERE id=$2),$3,$4)
     ON CONFLICT (user_id, book_id) DO UPDATE SET page=$3, completed=$4`, [me, book, page, completed]);
  await series('s_sh_new', [1, 2, 3]);
  await series('s_sh_done', [1, 2]);
  await series('s_sh_priv', [1], true);
  await read('s_sh_done_1', true); await read('s_sh_done_2', true);

  const app = Fastify();
  await app.register(jwt, { secret: process.env.JWT_SECRET! });
  await app.register(routes);
  await app.ready();
  const auth = { authorization: `Bearer ${app.jwt.sign({ sub: me, role: 'user' })}` };
  const pick = async (query = '') => (await app.inject({ method: 'GET', url: `/api/shuffle${query}`, headers: auth })).json().pick;
  const many = async (query = '') => { const out = []; for (let i = 0; i < 15; i++) out.push(await pick(query)); return out; };

  try {
    await t.test('an unread series is always chosen over a finished one, and never a private one', async () => {
      for (const p of await many()) assert.deepEqual([p.seriesId, p.bookId, p.restart], ['s_sh_new', 's_sh_new_1', false]);
    });
    await t.test('it opens at the next unfinished chapter, or the one part-way through', async () => {
      await read('s_sh_new_1', true);
      assert.equal((await pick()).bookId, 's_sh_new_2');
      await read('s_sh_new_3', false);
      assert.equal((await pick()).bookId, 's_sh_new_3');
    });
    await t.test('excluding the only unread series falls back to it rather than rereading', async () => {
      assert.equal((await pick('?exclude=s_sh_new')).seriesId, 's_sh_new');
    });
    await t.test('a series with a second unread candidate honours the exclusion', async () => {
      await series('s_sh_two', [4]);
      for (const p of await many('?exclude=s_sh_new')) assert.equal(p.seriesId, 's_sh_two');
    });
    await t.test('everything read: a series starts again at its first chapter', async () => {
      for (const b of ['s_sh_new_2', 's_sh_new_3', 's_sh_two_4']) await read(b, true);
      for (const p of await many('?exclude=s_sh_new,s_sh_two')) assert.deepEqual([p.seriesId, p.bookId, p.restart], ['s_sh_done', 's_sh_done_1', true]);
    });
    await t.test('within: any other series of the same library, read or unread, never the one being read', async () => {
      await q(`INSERT INTO libraries (id, name, path) VALUES ('lib_sh_a','Shuffle A','sh-a'), ('lib_sh_b','Shuffle B','sh-b') ON CONFLICT DO NOTHING`);
      await series('s_sh_fresh', [1]);
      await q(`UPDATE lib_series SET library_id = 'lib_sh_a' WHERE id IN ('s_sh_new','s_sh_done','s_sh_fresh')`);
      await q(`UPDATE lib_series SET library_id = 'lib_sh_b' WHERE id = 's_sh_two'`);
      const got = new Map<string, any>();
      for (let i = 0; i < 60; i++) { const p = await pick('?within=s_sh_new'); got.set(p.seriesId, p); }
      assert.deepEqual([...got.keys()].sort(), ['s_sh_done', 's_sh_fresh']);
      assert.deepEqual([got.get('s_sh_done').bookId, got.get('s_sh_done').restart], ['s_sh_done_1', true]);
      assert.equal(got.get('s_sh_fresh').restart, false);
      assert.equal((await pick('?within=s_sh_new&exclude=s_sh_fresh')).seriesId, 's_sh_done', 'seen ones are passed over');
      assert.equal(await pick('?within=s_sh_two'), null, 'alone in its library: nothing else to jump to');
      assert.equal(await pick('?within=s_sh_priv'), null, "someone else's series names no library");
    });
    await t.test('without is a firm filter, never relaxed', async () => {
      for (let i = 0; i < 30; i++) assert.notEqual((await pick('?without=lib_sh_b'))?.seriesId, 's_sh_two');
      assert.equal(await pick('?within=s_sh_new&without=lib_sh_a'), null);
    });
    await t.test('a chosen library holds, even when only a repeat or a reread is left in it', async () => {
      for (let i = 0; i < 15; i++) assert.equal((await pick('?library=lib_sh_b&exclude=s_sh_two')).seriesId, 's_sh_two');
      for (let i = 0; i < 30; i++) assert.ok(['s_sh_new', 's_sh_done', 's_sh_fresh'].includes((await pick('?library=lib_sh_a')).seriesId));
      assert.equal(await pick('?library=lib_sh_b&without=lib_sh_b'), null);
      assert.equal(await pick('?library=no_such_library'), null);
    });
    await t.test('after: the series just finished is never the next one, even as the only unread', async () => {
      await q('DELETE FROM read_progress WHERE user_id = $1', [me]);
      for (const b of ['s_sh_done_1', 's_sh_done_2', 's_sh_two_4', 's_sh_fresh_1']) await read(b, true);
      for (let i = 0; i < 20; i++) { const p = await pick('?after=s_sh_new&exclude=s_sh_new'); assert.notEqual(p.seriesId, 's_sh_new'); assert.equal(p.restart, true); }
      assert.equal(await pick('?library=lib_sh_b&after=s_sh_two'), null, 'alone in the chosen library: nothing comes next');
    });
    await t.test('a deleted chapter is never offered, and an empty library answers null', async () => {
      await q('UPDATE lib_books SET pruned_at = now()');
      assert.equal(await pick(), null);
    });
  } finally {
    await app.close();
    await q('TRUNCATE lib_series CASCADE').catch(() => {});
    await q(`DELETE FROM users WHERE username LIKE 'sh-%'`).catch(() => {});
    await pool.end().catch(() => {});
  }
});
