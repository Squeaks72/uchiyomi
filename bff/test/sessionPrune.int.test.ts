// The refresh-token prune (lib/sessionPrune.ts): only tokens long expired go, and never one that still decides anything --
// a live session, a rotated-away token that has not expired (the refresh endpoint judges late and copied cookies by it),
// a live session's first token (the keyring's "signed in since"), a device's newest name (Reading studio).
// Skipped unless TEST_DATABASE_URL is set.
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

const NAMES = ['sp-reader', 'sp-other'];

test('refresh token prune', { skip }, async (t) => {
  const { migrate } = await import('../src/lib/migrate');
  const { q, one } = await import('../src/lib/db');
  const auth = await import('../src/lib/auth');
  const { refreshTokenHash: sha } = await import('../src/lib/profileTokens');
  const { pruneRefreshTokens } = await import('../src/lib/sessionPrune');
  const { deviceNames } = await import('../src/lib/readingTime');
  await migrate();
  await q('DELETE FROM users WHERE username = ANY($1)', [NAMES]);
  const make = async (name: string) => (await q<{ id: string }>(
    `INSERT INTO users (username, display_name, password_hash, role, auth_kind) VALUES ($1, $1, 'x', 'user', 'password') RETURNING id`,
    [name]))[0].id;
  const reader = await make('sp-reader');
  const other = await make('sp-other');
  const idOf = async (token: string) => (await one<{ id: string }>('SELECT id FROM refresh_tokens WHERE token_hash = $1', [sha(token)]))!.id;
  const exists = async (id: string) => !!(await one('SELECT 1 FROM refresh_tokens WHERE id = $1', [id]));
  /** Move a row's lifetime into the past: created `ageDays` ago, expired `expiredDays` ago (negative: still ahead). */
  const age = (id: string, ageDays: number, expiredDays: number) => q(
    `UPDATE refresh_tokens SET created_at = now() - make_interval(days => $2), expires_at = now() - make_interval(days => $3) WHERE id = $1`,
    [id, ageDays, expiredDays]);
  const meta = { ip: null, userAgent: null, zone: 'local' as const };

  await t.test('a token expired long ago goes; one expired only lately, a live one and a rotated-away one that has not expired stay', async () => {
    const old = await idOf(await auth.issueRefreshToken(reader, { deviceId: 'dev-gone', via: 'password' }));
    await age(old, 90, 30);
    const lately = await idOf(await auth.issueRefreshToken(reader, { via: 'password' }));
    await age(lately, 62, 2);
    const live = await idOf(await auth.issueRefreshToken(reader, { via: 'password' }));
    // A refresh rotates the token: the old row is revoked with a successor, and is what a late or copied cookie is judged by.
    const first = await auth.issueRefreshToken(reader, { via: 'password' });
    const rotated = await idOf(first);
    const ex = await auth.exchangeRefreshToken(first, meta);
    assert.equal(ex.kind, 'rotated');
    // An ended session (sign-out): revoked, not expired.
    const ended = await auth.issueRefreshToken(reader, { via: 'password' });
    const endedId = await idOf(ended);
    await auth.revokeRefreshToken(ended);

    assert.ok(await pruneRefreshTokens() >= 1);
    assert.equal(await exists(old), false, 'expired 30 days ago');
    assert.equal(await exists(lately), true, 'expired 2 days ago: inside the margin');
    assert.equal(await exists(live), true);
    assert.equal(await exists(rotated), true, 'rotated away, not expired');
    assert.equal(await exists(endedId), true, 'revoked, not expired');
  });

  await t.test('a pruned chain changes nothing a cookie is worth: the live head still refreshes, the old cookie is still refused', async () => {
    const tok = await auth.issueRefreshToken(reader, { via: 'password' });
    const ex1 = await auth.exchangeRefreshToken(tok, meta);
    assert.equal(ex1.kind, 'rotated');
    const second = (ex1 as { token: string }).token;
    const ex2 = await auth.exchangeRefreshToken(second, meta);
    assert.equal(ex2.kind, 'rotated');
    const head = (ex2 as { token: string }).token;
    // The first two links expired long ago (as an old session's would); the head is live.
    const a = await idOf(tok); const b = await idOf(second);
    await age(a, 120, 60); await age(b, 100, 40);
    const before = await auth.planRefresh(tok);
    await pruneRefreshTokens();
    assert.equal(await exists(b), false, 'an expired middle link goes');
    assert.equal(before.kind, 'refuse', 'an expired token was refused before the prune');
    assert.equal((await auth.planRefresh(tok)).kind, 'refuse', 'and after it');
    assert.equal((await auth.planRefresh(head)).kind, 'rotate', 'the live head is untouched');
  });

  await t.test("a live session's first token stays however old: the keyring's \"signed in since\"", async () => {
    const tok = await auth.issueRefreshToken(reader, { via: 'password' });
    const root = await idOf(tok);
    const ex = await auth.exchangeRefreshToken(tok, meta);
    assert.equal(ex.kind, 'rotated');
    await age(root, 200, 100);
    await pruneRefreshTokens();
    assert.equal(await exists(root), true);
    // Once the whole session has ended and expired, it goes too.
    await q('UPDATE refresh_tokens SET revoked_at = now(), expires_at = now() - interval \'30 days\' WHERE session_id = $1', [root]);
    await pruneRefreshTokens();
    assert.equal(await exists(root), false);
  });

  await t.test("a device keeps its newest name after all its sessions expired; older names of it go", async () => {
    const older = await idOf(await auth.issueRefreshToken(other, { deviceId: 'dev-p', deviceName: 'Old phone name', via: 'password' }));
    const newer = await idOf(await auth.issueRefreshToken(other, { deviceId: 'dev-p', deviceName: 'Pixel', via: 'password' }));
    await age(older, 300, 200);
    await age(newer, 250, 150);
    await pruneRefreshTokens();
    assert.equal(await exists(older), false);
    assert.equal(await exists(newer), true);
    assert.equal((await deviceNames(other, ['dev-p'])).get('dev-p'), 'Pixel');
  });

  await q('DELETE FROM users WHERE username = ANY($1)', [NAMES]);
});
