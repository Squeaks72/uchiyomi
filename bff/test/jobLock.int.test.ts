// The long passes' lock (2026-12-02, lib/jobLock.ts): one key at a time per process and across processes, on a connection
// of its own -- never one of the shared pool's ten, held for a whole pass -- that closes when nothing is held.
// Skipped unless TEST_DATABASE_URL is set.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from 'pg';

const DSN = process.env.TEST_DATABASE_URL;
if (DSN) {
  process.env.DATABASE_URL = DSN;
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-16-chars';
}
const skip = DSN ? false : 'set TEST_DATABASE_URL to run';
const KEY = 0x7465_7374; // 'test'

after(async () => { if (DSN) await (await import('../src/lib/db')).pool.end().catch(() => {}); });

test('a job lock is exclusive in this process and in another, uses no pool connection, and lets go of its own', { skip }, async () => {
  const { tryJobLock, jobLockState } = await import('../src/lib/jobLock');
  const { pool } = await import('../src/lib/db');
  const before = pool.totalCount;
  const release = await tryJobLock(KEY);
  assert.ok(release, 'the first taker gets it');
  assert.equal(pool.totalCount, before, 'no connection was taken from the pool');
  assert.deepEqual(jobLockState(), { open: true, held: 1 });
  // Reintroduce by dropping the `held` check: a session lock is re-entrant, so a second pass in this process gets it too.
  assert.equal(await tryJobLock(KEY), null, 'a second pass in this process is refused');
  const other = new Client({ connectionString: DSN });
  await other.connect();
  try {
    assert.equal((await other.query('SELECT pg_try_advisory_lock($1) AS ok', [KEY])).rows[0].ok, false, 'another process is refused');
    const second = await tryJobLock(KEY + 1);
    assert.ok(second, 'another key is free on the same connection');
    await second!();
    await release!();
    await release!(); // idempotent
    assert.deepEqual(jobLockState(), { open: false, held: 0 }, 'nothing held: the connection is closed');
    assert.equal((await other.query('SELECT pg_try_advisory_lock($1) AS ok', [KEY])).rows[0].ok, true, 'released for everyone');
    await other.query('SELECT pg_advisory_unlock($1)', [KEY]);
    // Two takers in the same tick: exactly one.
    const both = await Promise.all([tryJobLock(KEY), tryJobLock(KEY)]);
    assert.equal(both.filter(Boolean).length, 1);
    for (const r of both) await r?.();
  } finally {
    await other.end();
  }
});
