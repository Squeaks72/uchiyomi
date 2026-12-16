// Turn off's question (2026-12-16, lib/soleSource.ts): which series that use a source have no other working source.
//
// The owner's ToonTop (EN) sheet said all 27 of its series "stop getting new chapters" -- true only of the ones that
// follow nothing else that works. A series keeps updating through its main source or a followed one that is loaded,
// switched on (under Sources and in its extension's switches), not cooling down and not failing.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

const DSN = process.env.TEST_DATABASE_URL;
if (DSN) {
  process.env.DATABASE_URL = DSN;
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-16-chars';
  process.env.CONFIG_DIR = process.env.CONFIG_DIR || '/tmp/uchiyomi-test-config';
  process.env.LIBRARY_BACKEND = 'owned';
  process.env.UCHIYOMI_PING_URL = '';
}
const skip = DSN ? false : 'set TEST_DATABASE_URL to run';

const LIB = 'lib_sole';
const ADMIN = 'sole-admin';
const OFF = 'sole-off';        // the source being turned off
const OK = 'sole-ok';          // usable
const DISABLED = 'sole-disabled';
const COOLING = 'sole-cooling';
const EXT = 'sw:5550001';      // switched off in its extension's own switches
const GONE = 'sole-gone';      // not loaded
const S = (k: string) => `s_sole_${k}`;

let q: any, app: any, auth: Record<string, string>;

function adapter(id: string) {
  return {
    id, name: `Name ${id}`, lang: 'en',
    async search() { return []; }, async getSeries() { return null; }, async listChapters() { return []; }, async getPageUrls() { return []; },
  };
}

/** A series whose main source is `main`, following `follows`. */
async function series(key: string, title: string, main: string | null, follows: string[] = [], o: { deleted?: boolean; noId?: boolean } = {}) {
  await q(`INSERT INTO lib_series (id, source, title, folder, books_count, library_id, source_id, source_series_id, auto_update, deleted_at)
           VALUES ($1,'T!sole',$2,$1,0,$3,$4,$5,true,$6)`,
    [S(key), title, LIB, main, main && !o.noId ? `${main}|${key}` : null, o.deleted ? new Date() : null]);
  for (const f of follows) {
    await q('INSERT INTO series_sources (series_id, source_id, source_series_id) VALUES ($1,$2,$3)', [S(key), f, `${f}|${key}`]);
  }
}

before(async () => {
  if (!DSN) return;
  const { migrate } = await import('../src/lib/migrate');
  ({ q } = (await import('../src/lib/db')) as any);
  await migrate();
  const { registerAdapter } = await import('../src/lib/sources');
  for (const id of [OFF, OK, DISABLED, COOLING, EXT]) registerAdapter(adapter(id) as any);
  await q(`INSERT INTO libraries (id, name, path) VALUES ($1,'Sole',$1) ON CONFLICT (id) DO NOTHING`, [LIB]);
  await q('DELETE FROM lib_series WHERE library_id = $1', [LIB]);
  await q(`DELETE FROM source_health WHERE source_id LIKE 'sole-%'`);
  await q(`INSERT INTO source_health (source_id, disabled) VALUES ($1, true)`, [DISABLED]);
  await q(`INSERT INTO source_health (source_id, blocked_until) VALUES ($1, now() + interval '1 hour')`, [COOLING]);
  // A cooldown that is over is no cooldown: OK has one in the past.
  await q(`INSERT INTO source_health (source_id, blocked_until) VALUES ($1, now() - interval '1 hour')`, [OK]);
  await q(`INSERT INTO suwayomi_sources (source_id, name, lang, enabled) VALUES ('5550001','Ext','en',false)
           ON CONFLICT (source_id) DO UPDATE SET enabled = false`);

  await series('backup', 'Has A Working Backup', OFF, [OK]);
  await series('two', 'Two Backups One Works', OFF, [DISABLED, OK]);
  await series('alone', 'Alone On It', OFF);
  await series('disabled', 'Backup Switched Off', OFF, [DISABLED]);
  await series('cooling', 'Backup Cooling Down', OFF, [COOLING]);
  await series('ext', 'Backup Off In Its Extension', OFF, [EXT]);
  await series('gone', 'Backup Not Loaded', OFF, [GONE]);
  // It only follows the source: its main source carries it, unless that one is switched off.
  await series('follower', 'Follows It, Main Works', OK, [OFF]);
  await series('followerdead', 'Follows It, Main Off', DISABLED, [OFF]);
  // A main source with no id for the series cannot update it.
  await series('noid', 'Main Without An Id', OK, [OFF], { noId: true });
  // Not counted: a series that does not use the source, and a deleted one.
  await series('other', 'Uses Something Else', OK);
  await series('deleted', 'Deleted One', OFF, [], { deleted: true });

  await q('DELETE FROM users WHERE username = $1', [ADMIN]);
  const [u] = await q(`INSERT INTO users (username, display_name, password_hash, role, auth_kind) VALUES ($1,$1,'x','admin','password') RETURNING id`, [ADMIN]);
  const Fastify = (await import('fastify')).default;
  const jwt = (await import('@fastify/jwt')).default;
  app = Fastify();
  await app.register(jwt, { secret: process.env.JWT_SECRET! });
  await app.register((await import('../src/routes/admin')).default);
  await app.ready();
  auth = { authorization: `Bearer ${app.jwt.sign({ sub: u.id, role: 'admin' })}` };
});

after(async () => {
  if (!DSN) return;
  await app?.close();
  await q('DELETE FROM lib_series WHERE library_id = $1', [LIB]).catch(() => {});
  await q('DELETE FROM libraries WHERE id = $1', [LIB]).catch(() => {});
  await q(`DELETE FROM source_health WHERE source_id LIKE 'sole-%'`).catch(() => {});
  await q(`DELETE FROM suwayomi_sources WHERE source_id = '5550001'`).catch(() => {});
  await q('DELETE FROM users WHERE username = $1', [ADMIN]).catch(() => {});
  await (await import('../src/lib/db')).pool.end().catch(() => {});
});

test('Turn off names the series with no other working source, in one read', { skip }, async () => {
  const { turnOffPreview } = await import('../src/lib/soleSource');
  const db = await import('../src/lib/db');
  // One query, whatever the number of series: count what the preview asks of the database.
  let reads = 0;
  const real = db.pool.query.bind(db.pool);
  (db.pool as any).query = (...a: any[]) => { reads++; return (real as any)(...a); };
  let p;
  try { p = await turnOffPreview(OFF); } finally { (db.pool as any).query = real; }
  assert.equal(reads, 1, `${reads} queries`);
  assert.equal(p.uses, 10, 'every series whose main source it is or that follows it, deleted ones left out');
  assert.deepEqual(p.sole.map((s) => [s.title, s.main]), [
    ['Alone On It', true],
    ['Backup Cooling Down', true],
    ['Backup Not Loaded', true],
    ['Backup Off In Its Extension', true],
    ['Backup Switched Off', true],
    ['Follows It, Main Off', false],
    ['Main Without An Id', false],
  ]);
});

test('GET /api/admin/sources/:id/turn-off-preview answers it; a source no series uses answers none', { skip }, async () => {
  const r = await app.inject({ method: 'GET', url: `/api/admin/sources/${OFF}/turn-off-preview`, headers: auth });
  assert.equal(r.statusCode, 200, r.body);
  const body = r.json();
  assert.equal(body.uses, 10);
  assert.equal(body.sole.length, 7);
  assert.deepEqual(Object.keys(body.sole[0]).sort(), ['id', 'main', 'title']);
  const none = await app.inject({ method: 'GET', url: `/api/admin/sources/${COOLING}/turn-off-preview`, headers: auth });
  assert.deepEqual(none.json(), { uses: 1, sole: [] }, 'Backup Cooling Down still has its main source');
  const anon = await app.inject({ method: 'GET', url: `/api/admin/sources/${OFF}/turn-off-preview` });
  assert.equal(anon.statusCode, 401);
});
