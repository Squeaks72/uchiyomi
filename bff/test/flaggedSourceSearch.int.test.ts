// A three-letter search on a source that flags itself NSFW, with Show 18+ off, driven over HTTP (2026-12-21).
//
// "Mad" on MangaDot and Atsumaru showed nothing: both extensions flag themselves NSFW and list no genres in a search, so
// every result was unknown-from-a-flagged-site and the 18+ filter hid it. Now each such result's own genres are read from
// its details (SourceAdapter.checkedGenres), a title whose genres name nothing adult shows, the adult and still-unknown
// ones stay hidden, and the answer says how many Show 18+ kept back so the page can offer them.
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

const SRC = 'fss-mangadot';
const USERS = ['fss-reader', 'fss-capped'];
const GENRES: Record<string, string[]> = { '164': ['Action', 'Sci-Fi', 'Horror'], '900': ['Manhwa', 'Hentai'] };

test('"Mad" on a flagged source with Show 18+ off: MAD shows, the hentai and the unknown stay hidden and are counted', { skip }, async () => {
  const { migrate } = await import('../src/lib/migrate');
  const { q } = await import('../src/lib/db');
  const { registerAdapter } = await import('../src/lib/sources');
  const V = await import('../src/lib/visibility');
  const Fastify = (await import('fastify')).default;
  const jwt = (await import('@fastify/jwt')).default;
  await migrate();
  const asked: string[][] = [];
  registerAdapter({
    id: SRC, name: 'Zzz MangaDot', isNsfw: true,
    // What the site lists for "Mad": titles only, no genres.
    async search(term: string) {
      assert.equal(term, 'Mad');
      return [
        { sourceId: '164', source: SRC, title: 'MAD' },
        { sourceId: '900', source: SRC, title: 'Good Girl (MAD)' },
        { sourceId: '901', source: SRC, title: 'Mad Place' },
      ];
    },
    async checkedGenres(ids: string[]) {
      asked.push(ids);
      return new Map(ids.filter((id) => GENRES[id]).map((id) => [id, GENRES[id]] as const));
    },
    async getSeries() { return null; },
    async listChapters() { return []; },
    async getPageUrls() { return []; },
  } as any);
  const cleanup = async () => {
    await q('DELETE FROM users WHERE username = ANY($1)', [USERS]).catch(() => {});
    await q(`UPDATE server_settings SET adult_genres = '["hentai","mature"]'::jsonb WHERE id = 1`);
    V.invalidateAdultFilter();
  };
  await cleanup();
  const mk = async (username: string, cap: number | null) => (await q<{ id: string }>(
    `INSERT INTO users (username, display_name, password_hash, role, auth_kind, max_age_rating)
     VALUES ($1,$1,'x','user','password',$2) RETURNING id`, [username, cap]))[0].id;
  const reader = await mk('fss-reader', null);
  const capped = await mk('fss-capped', 16);
  const app = Fastify();
  await app.register(jwt, { secret: process.env.JWT_SECRET! });
  await app.register((await import('../src/routes/sources')).default);
  await app.ready();
  const as = (id: string) => ({ authorization: `Bearer ${app.jwt.sign({ sub: id, role: 'user' })}` });
  const get = async (url: string, who = reader) => {
    const r = await app.inject({ method: 'GET', url, headers: as(who) });
    assert.equal(r.statusCode, 200, r.body);
    return r.json() as { content: Array<{ title: string; sourceId?: string; providers?: Array<{ sourceId: string }> }>; hidden?: number };
  };
  try {
    // The source's own search, as the source sheets ask it.
    const off = await get(`/api/sources/search?source=${SRC}&q=Mad`);
    assert.deepEqual(off.content.map((r) => r.title), ['MAD'], 'MAD shows with Show 18+ off');
    assert.equal(off.hidden, 2, 'the hentai and the still-unknown are counted, not silently dropped');
    assert.deepEqual(asked[0], ['164', '900', '901']);
    const on = await get(`/api/sources/search?source=${SRC}&q=Mad&adult=1`);
    assert.deepEqual(on.content.map((r) => r.title).sort(), ['Good Girl (MAD)', 'MAD', 'Mad Place']);
    assert.equal(on.hidden, undefined, 'nothing to offer with Show 18+ on');

    // Discover's search narrowed to the source.
    const wall = await get(`/api/sources/search-all?q=Mad&source=${SRC}&wait=3000`);
    assert.deepEqual(wall.content.map((g) => g.title), ['MAD']);
    assert.equal(wall.hidden, 2);
    const wallOn = await get(`/api/sources/search-all?q=Mad&source=${SRC}&wait=3000&adult=1`);
    assert.equal(wallOn.content.length, 3);

    // An account capped below 18 never reaches a flagged source at all (sourceAllowedFor), so nothing is offered to it.
    const cap = await app.inject({ method: 'GET', url: `/api/sources/search?source=${SRC}&q=Mad`, headers: as(capped) });
    assert.equal(cap.statusCode, 403);
  } finally {
    await q('DELETE FROM users WHERE username = ANY($1)', [USERS]).catch(() => {});
    await q(`UPDATE server_settings SET adult_genres = '[]'::jsonb WHERE id = 1`).catch(() => {});
    V.invalidateAdultFilter();
    await app.close();
  }
});
