// A BookOrbit link per person (2026-12-02, routes/bookorbitMe.ts + lib/bookorbitSync.ts):
//  - nothing to link to until the server's own link (address + database) exists;
//  - a member links with only their BookOrbit login, and the sync reads their link with the server's address, database and folder;
//  - saving one person's link never touches another's (saveLink used to UPDATE every row);
//  - the server's own link is not unlinked from Profile; a member's is, with what the sync remembered for them.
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

let q: any, app: any, lib: any, admin = '', member = '';
const as = (id: string, role: string) => ({ authorization: `Bearer ${app.jwt.sign({ sub: id, role })}` });
const call = (method: string, id: string, role: string, payload?: unknown) =>
  app.inject({ method, url: '/api/me/bookorbit', headers: as(id, role), ...(payload ? { payload } : {}) });

async function cleanup() {
  await q(`DELETE FROM bookorbit_link WHERE user_id IN (SELECT id FROM users WHERE username IN ('bom-admin','bom-member'))`).catch(() => {});
  await q(`DELETE FROM users WHERE username IN ('bom-admin','bom-member')`).catch(() => {});
}

before(async () => {
  if (!DSN) return;
  const { migrate } = await import('../src/lib/migrate');
  ({ q } = (await import('../src/lib/db')) as any);
  await migrate();
  await cleanup();
  // Any link rows from other files would make one of them "the server's": this file wants to set that up itself.
  await q('DELETE FROM bookorbit_link').catch(() => {});
  admin = (await q(`INSERT INTO users (username, display_name, password_hash, role, auth_kind, created_at)
    VALUES ('bom-admin','bom-admin','x','admin','password', now() - interval '1 day') RETURNING id`))[0].id;
  member = (await q(`INSERT INTO users (username, display_name, password_hash, role, auth_kind)
    VALUES ('bom-member','bom-member','x','user','password') RETURNING id`))[0].id;
  lib = await import('../src/lib/bookorbitSync');
  const Fastify = (await import('fastify')).default;
  const jwt = (await import('@fastify/jwt')).default;
  app = Fastify();
  await app.register(jwt, { secret: process.env.JWT_SECRET! });
  await app.register((await import('../src/routes/bookorbitMe')).default);
  await app.ready();
});

after(async () => {
  if (!DSN) return;
  await cleanup();
  await app?.close();
});

test('nothing to link to until the server has its own BookOrbit link', { skip }, async () => {
  const r = await call('GET', member, 'user');
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().available, false);
  const put = await call('PUT', member, 'user', { username: 'kid', password: 'pw', enabled: true });
  assert.equal(put.statusCode, 409, put.body);
});

test('a member links with only their login and syncs against the server\'s BookOrbit', { skip }, async () => {
  await lib.saveLink(admin, { url: 'http://bookorbit:3000/', username: 'tim', password: 'admin-pw', dbUrl: 'postgres://ro@bo/bookorbit', pathPrefix: 'books/manga', enabled: true });
  let v = (await call('GET', member, 'user')).json();
  assert.equal(v.available, true);
  assert.equal(v.url, 'http://bookorbit:3000');
  assert.equal(v.isServerLink, false);
  assert.equal(v.linked, false);

  const early = await call('PUT', member, 'user', { enabled: true });
  assert.equal(early.statusCode, 400, 'switching on with no login is refused');

  v = (await call('PUT', member, 'user', { username: 'kid', password: 'member-pw', enabled: true })).json();
  assert.equal(v.linked, true);
  assert.equal(v.enabled, true);
  assert.equal(v.hasPassword, true);
  assert.equal(JSON.stringify(v).includes('member-pw'), false, 'the password is never sent back');

  const adminRow = await lib.getLink(admin);
  assert.equal(adminRow.username, 'tim', 'saving the member\'s link left the admin\'s alone');
  assert.equal(adminRow.password, 'admin-pw');

  const links = await lib.enabledLinks();
  const mine = links.find((l: any) => l.user_id === member);
  assert.ok(mine, 'the member is synced');
  assert.equal(mine.username, 'kid');
  assert.equal(mine.password, 'member-pw');
  assert.equal(mine.url, 'http://bookorbit:3000', 'with the server\'s address');
  assert.equal(mine.db_url, 'postgres://ro@bo/bookorbit', 'and its database');
  assert.equal(mine.path_prefix, '/books/manga', 'and its folder');
  assert.equal((await lib.getLink()).user_id, admin, 'the server\'s link is still the admin\'s');
});

test('the server\'s own link stays in Admin; a member unlinks from Profile', { skip }, async () => {
  const a = (await call('GET', admin, 'admin')).json();
  assert.equal(a.isServerLink, true);
  assert.equal((await call('DELETE', admin, 'admin')).statusCode, 409);

  const r = await call('DELETE', member, 'user');
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().linked, false);
  assert.equal((await q('SELECT 1 FROM bookorbit_link WHERE user_id = $1', [member])).length, 0);
  assert.equal((await q('SELECT 1 FROM bookorbit_link WHERE user_id = $1', [admin])).length, 1, 'the admin\'s link is untouched');
});
