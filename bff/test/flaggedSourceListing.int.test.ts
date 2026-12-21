// A source that flags itself NSFW, browsed by its Newest and Popular lists with Show 18+ off, over HTTP (2026-12-21).
//
// The listings read only what the engine already held of each title, and most flagged extensions list no genres, so on
// timnode Weeb Central, Atsumaru, MangaDot, Tapas, MangaPanda and MangaReader showed 0 of 24 newest, with nothing on screen
// to say why. Now a page looks up a few titles' own genres (LIST_CHECK_FETCH), a safe one shows, the adult and still-unknown
// ones stay hidden, and the answer carries `hidden` so Discover can offer them.
//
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

const SRC = 'fsl-weebcentral';
const USERS = ['fsl-reader'];
const GENRES: Record<string, string[]> = { '1': ['Action', 'Fantasy'], '2': ['Romance', 'Smut'] };
const LIST = [
  { sourceId: '1', source: SRC, title: 'Sword Saint' },
  { sourceId: '2', source: SRC, title: 'Night Office' },
  { sourceId: '3', source: SRC, title: 'Nobody Knows' },
];

test("a flagged source's newest list shows its safe titles and counts the rest", { skip }, async () => {
  const { migrate } = await import('../src/lib/migrate');
  const { q } = await import('../src/lib/db');
  const { registerAdapter } = await import('../src/lib/sources');
  const { LIST_CHECK_FETCH } = await import('../src/lib/adultResults');
  const V = await import('../src/lib/visibility');
  const Fastify = (await import('fastify')).default;
  const jwt = (await import('@fastify/jwt')).default;
  await migrate();
  const asked: Array<{ ids: string[]; fetch: number }> = [];
  registerAdapter({
    id: SRC, name: 'Zzz Weeb Central', isNsfw: true,
    async search() { return []; },
    async latest() { return LIST; },
    async popular() { return LIST; },
    async checkedGenres(ids: string[], opts: { fetch: number }) {
      asked.push({ ids, fetch: opts.fetch });
      return new Map(ids.filter((id) => GENRES[id]).map((id) => [id, GENRES[id]] as const));
    },
    async getSeries() { return null; },
    async listChapters() { return []; },
    async getPageUrls() { return []; },
  } as any);
  await q('DELETE FROM users WHERE username = ANY($1)', [USERS]).catch(() => {});
  await q(`UPDATE server_settings SET adult_genres = '["hentai"]'::jsonb WHERE id = 1`);
  V.invalidateAdultFilter();
  const reader = (await q<{ id: string }>(
    `INSERT INTO users (username, display_name, password_hash, role, auth_kind) VALUES ('fsl-reader','fsl-reader','x','user','password') RETURNING id`))[0].id;
  const app = Fastify();
  await app.register(jwt, { secret: process.env.JWT_SECRET! });
  await app.register((await import('../src/routes/sources')).default);
  await app.ready();
  const get = async (url: string) => {
    const r = await app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${app.jwt.sign({ sub: reader, role: 'user' })}` } });
    assert.equal(r.statusCode, 200, r.body);
    return r.json() as { content: Array<{ title: string }>; hidden?: number };
  };
  try {
    for (const kind of ['latest', 'popular']) {
      const off = await get(`/api/sources/${kind}?source=${SRC}`);
      assert.deepEqual(off.content.map((r) => r.title), ['Sword Saint'], `${kind}: the safe title shows with Show 18+ off`);
      assert.equal(off.hidden, 2, `${kind}: the smut one and the unknown one are counted, not silently dropped`);
      const on = await get(`/api/sources/${kind}?source=${SRC}&adult=1`);
      assert.equal(on.content.length, 3);
      assert.equal(on.hidden, undefined, `${kind}: nothing to offer with Show 18+ on`);
    }
    assert.ok(asked.length >= 2 && asked.every((a) => a.fetch === LIST_CHECK_FETCH), 'a listing fetches a few details, no more');
  } finally {
    await q('DELETE FROM users WHERE username = ANY($1)', [USERS]).catch(() => {});
    await q(`UPDATE server_settings SET adult_genres = '[]'::jsonb WHERE id = 1`).catch(() => {});
    V.invalidateAdultFilter();
    await app.close();
  }
});
