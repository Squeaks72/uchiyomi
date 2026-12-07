// The admin console's 2026-12-02 additions: Sessions marks the caller's own session (`current`), Members counts each
// account's API and OPDS tokens and revokes them all, and Maintenance lists the backups on disk.
// Skipped unless TEST_DATABASE_URL is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const DSN = process.env.TEST_DATABASE_URL;
const BACKUPS = mkdtempSync(join(tmpdir(), 'uchi-backups-'));
if (DSN) {
  process.env.DATABASE_URL = DSN;
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-16-chars';
  process.env.CONFIG_DIR = process.env.CONFIG_DIR || '/tmp/uchiyomi-test-config';
  process.env.LIBRARY_BACKEND = 'owned';
  process.env.BACKUP_DIR = BACKUPS;
}
const skip = DSN ? false : 'set TEST_DATABASE_URL to run';

test('admin console: own session, member tokens, backups list', { skip }, async (t) => {
  const { migrate } = await import('../src/lib/migrate');
  const { q } = await import('../src/lib/db');
  const auth = await import('../src/lib/auth');
  await migrate();
  await q("DELETE FROM users WHERE username LIKE 'ac-%'");
  const admin = (await q<{ id: string }>(
    `INSERT INTO users (username, display_name, password_hash, role, auth_kind) VALUES ('ac-admin', 'ac-admin', 'x', 'admin', 'password') RETURNING id`))[0].id;
  const member = (await q<{ id: string }>(
    `INSERT INTO users (username, display_name, password_hash, role, auth_kind) VALUES ('ac-member', 'ac-member', 'x', 'user', 'password') RETURNING id`))[0].id;

  const app = (await import('fastify')).default();
  await app.register((await import('@fastify/cookie')).default);
  await app.register((await import('@fastify/jwt')).default, { secret: process.env.JWT_SECRET! });
  await app.register((await import('../src/routes/admin')).default);
  await app.ready();
  const headers = { authorization: `Bearer ${app.jwt.sign({ sub: admin, role: 'admin' })}` };

  try {
    await t.test('Sessions marks the session the request came from, and only that one', async () => {
      const mine = await auth.issueRefreshToken(admin, { deviceName: 'ac-mine' });
      await auth.issueRefreshToken(admin, { deviceName: 'ac-other' });
      await auth.issueRefreshToken(member, { deviceName: 'ac-member' });
      const res = await app.inject({ method: 'GET', url: '/api/admin/sessions', headers, cookies: { yomi_rt: mine } });
      assert.equal(res.statusCode, 200, res.body);
      const rows = res.json().content.filter((s: any) => String(s.device_name).startsWith('ac-'));
      assert.deepEqual(rows.filter((s: any) => s.current).map((s: any) => s.device_name), ['ac-mine']);
      assert.equal(rows.length, 3);
      // Without the cookie (an API token, say) nothing is marked.
      const bare = await app.inject({ method: 'GET', url: '/api/admin/sessions', headers });
      assert.ok(bare.json().content.every((s: any) => s.current === false));
    });

    await t.test('Members counts live tokens, and Revoke all tokens takes every one', async () => {
      await auth.issueApiToken(member, 'ac-a', ['read'], null);
      await auth.issueApiToken(member, 'ac-b', ['read'], null);
      await auth.issueApiToken(member, 'ac-old', ['read'], new Date(Date.now() - 86400_000));
      await auth.issueOpdsToken(member);
      const listed = async () => (await app.inject({ method: 'GET', url: '/api/admin/users', headers })).json().content.find((u: any) => u.id === member);
      const before = await listed();
      assert.deepEqual([before.api_tokens, before.opds_tokens], [2, 1], 'an expired token is not counted');
      const res = await app.inject({ method: 'DELETE', url: `/api/admin/users/${member}/tokens`, headers });
      assert.equal(res.statusCode, 200, res.body);
      assert.deepEqual([res.json().api, res.json().opds], [3, 1]);
      const after = await listed();
      assert.deepEqual([after.api_tokens, after.opds_tokens], [0, 0]);
      const audit = await q<{ event: string }>("SELECT event FROM audit_log WHERE event = 'user.tokens_revoke' ORDER BY at DESC LIMIT 1");
      assert.equal(audit[0]?.event, 'user.tokens_revoke');
      assert.equal((await app.inject({ method: 'DELETE', url: '/api/admin/users/not-an-id/tokens', headers })).statusCode, 400);
    });

    await t.test('Backups lists the run folders newest first, with sizes, and nothing else', async () => {
      for (const [name, size] of [['20261201-030000', 10], ['20261202-030000', 20]] as const) {
        mkdirSync(join(BACKUPS, name));
        writeFileSync(join(BACKUPS, name, 'db.sql.gz'), Buffer.alloc(size));
        writeFileSync(join(BACKUPS, name, 'config.tar.gz'), Buffer.alloc(5));
      }
      mkdirSync(join(BACKUPS, 'not-a-run'));
      const res = await app.inject({ method: 'GET', url: '/api/admin/backups', headers });
      assert.equal(res.statusCode, 200, res.body);
      const body = res.json();
      assert.equal(body.dir, BACKUPS);
      assert.deepEqual(body.runs.map((r: any) => r.name), ['20261202-030000', '20261201-030000']);
      assert.equal(body.runs[0].at, '2026-12-02T03:00:00.000Z');
      assert.equal(body.runs[0].bytes, 25);
      assert.deepEqual(body.runs[0].files.map((f: any) => f.name), ['config.tar.gz', 'db.sql.gz']);
    });

    await t.test('a member cannot read either', async () => {
      const asMember = { authorization: `Bearer ${app.jwt.sign({ sub: member, role: 'user' })}` };
      assert.equal((await app.inject({ method: 'GET', url: '/api/admin/backups', headers: asMember })).statusCode, 403);
      assert.equal((await app.inject({ method: 'DELETE', url: `/api/admin/users/${member}/tokens`, headers: asMember })).statusCode, 403);
    });
  } finally {
    await q("DELETE FROM users WHERE username LIKE 'ac-%'");
    await app.close();
    rmSync(BACKUPS, { recursive: true, force: true });
  }
});
