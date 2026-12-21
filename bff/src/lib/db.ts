import { Pool, types } from 'pg';
import { env } from '../env';

// Return bigint counts as JS numbers (safe at our scale) instead of strings.
types.setTypeParser(20, (v) => (v === null ? null : Number(v)));

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  // Idle connections do not keep the process alive by themselves. The server is held open by its listener anyway; a
  // script or a test file that has finished ends now, instead of waiting out the 30 s idle timeout above -- which was
  // most of the bff suite's run time (309 database test files, ~30 s each of doing nothing).
  allowExitOnIdle: true,
});

/**
 * How many values a statement expects, from the placeholders it actually writes.
 *
 * Postgres already refuses a mismatched bind, but it does so with an opaque error that reaches the client
 * as a bare 500 with no message -- which is how `PUT /api/admin/series/:id/meta` spent a release rejecting
 * every save while the UI could only say "Could not save". A precondition names both counts at the call
 * site instead, and the first test to touch the route sees it immediately.
 *
 * Correct for generated SQL too: `Params.add()` in lib/visibility.ts pushes a value and returns
 * `$values.length`, so the highest placeholder always equals the array length there as well.
 */
function expectedParams(text: string): number {
  let max = 0;
  // `$$` is dollar-quoting, not a placeholder; requiring a digit and a non-digit boundary is enough.
  for (const m of text.matchAll(/\$(\d+)/g)) max = Math.max(max, Number(m[1]));
  return max;
}

export async function q<T = any>(text: string, params: any[] = []): Promise<T[]> {
  const want = expectedParams(text);
  if (want !== params.length) {
    throw new Error(
      `query binds ${params.length} value(s) but its SQL uses $${want}: ${text.trim().slice(0, 160)}`,
    );
  }
  try {
    const res = await pool.query(text, params);
    return res.rows as T[];
  } catch (e) {
    noteDbError(e, text);
    throw e;
  }
}

export async function one<T = any>(text: string, params: any[] = []): Promise<T | null> {
  const rows = await q<T>(text, params);
  return rows[0] ?? null;
}

/**
 * Run several statements as one unit. `q()` is autocommit-per-statement, which is fine for most of this
 * codebase but not for the scanner: once a series' rows can move between series, a half-applied folder is a
 * corrupt library rather than a slightly stale one.
 *
 * The callback gets a scoped `q` bound to the transaction's own connection — using the module-level `q`
 * inside it would take a different connection from the pool and quietly run outside the transaction.
 */
export async function tx<T>(fn: (qq: <R = any>(text: string, params?: any[]) => Promise<R[]>) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const scoped = async <R = any>(text: string, params: any[] = []): Promise<R[]> => {
      // Same precondition as `q()`: a transaction is exactly where an opaque bind error is hardest to read,
      // because the rollback hides which statement threw.
      const want = expectedParams(text);
      if (want !== params.length) {
        throw new Error(
          `query binds ${params.length} value(s) but its SQL uses $${want}: ${text.trim().slice(0, 160)}`,
        );
      }
      try {
        return (await client.query(text, params)).rows as R[];
      } catch (e) {
        noteDbError(e, text);
        throw e;
      }
    };
    const out = await fn(scoped);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// ---- schema errors, for Health's "Database errors" card (2026-12-02) ----------------------------------------------------
//
// A query that names a column, table or function the database does not have is a bug no retry fixes, and until now only
// the Postgres log said so: live, spread_marks had no `pages` column and every manual spread join failed for weeks while
// Health was green. Errors of that kind (and NOT NULL violations, the same bug from the write side) are counted here per
// message -- the message names the column, so one bug is one row -- in memory, and in db_errors so a restart keeps them.
// Writes go through `pool` directly (never `q`, which would note its own failure) and are throttled per message.

/** The SQLSTATEs that mean "the code and the schema disagree": what the card reports. */
export const SCHEMA_ERROR_CODES: ReadonlySet<string> = new Set(['42703', '42P01', '42883', '23502']);
export interface DbErrorRow { message: string; code: string; count: number; firstAt: string; lastAt: string; sample: string | null }
const ring = new Map<string, DbErrorRow & { unsaved: number; savedAt: number }>();
const RING_MAX = 50;
const SAVE_EVERY_MS = 60_000;

/** Record a failed statement when its error is of the schema kind. Never throws, never awaits. */
export function noteDbError(e: unknown, text: string): void {
  const code = (e as { code?: unknown })?.code;
  if (typeof code !== 'string' || !SCHEMA_ERROR_CODES.has(code)) return;
  const message = String((e as Error)?.message || code).slice(0, 300);
  const now = Date.now();
  let r = ring.get(message);
  if (!r) {
    if (ring.size >= RING_MAX) ring.delete(ring.keys().next().value as string);
    r = { message, code, count: 0, firstAt: new Date(now).toISOString(), lastAt: '', sample: null, unsaved: 0, savedAt: 0 };
    ring.set(message, r);
  }
  r.count++;
  r.unsaved++;
  r.lastAt = new Date(now).toISOString();
  r.sample = text.replace(/\s+/g, ' ').trim().slice(0, 300);
  if (now - r.savedAt < SAVE_EVERY_MS) return;
  r.savedAt = now;
  const n = r.unsaved;
  r.unsaved = 0;
  void pool.query(
    `INSERT INTO db_errors (message, code, count, first_at, last_at, sample) VALUES ($1, $2, $3, now(), now(), $4)
     ON CONFLICT (message) DO UPDATE SET count = db_errors.count + EXCLUDED.count, last_at = now(), sample = EXCLUDED.sample`,
    [message, code, n, r.sample],
  ).catch(() => { r!.unsaved += n; });
}

/** The schema errors seen since `since`: the stored ones with what this process has not written yet. Never throws. */
export async function recentDbErrors(since: Date): Promise<DbErrorRow[]> {
  const stored = await pool.query(
    `SELECT message, code, count, first_at, last_at, sample FROM db_errors WHERE last_at >= $1 ORDER BY last_at DESC LIMIT 50`, [since],
  ).then((r) => r.rows as Array<{ message: string; code: string; count: number; first_at: Date; last_at: Date; sample: string | null }>).catch(() => []);
  const out = new Map<string, DbErrorRow>();
  for (const s of stored) {
    out.set(s.message, { message: s.message, code: s.code, count: Number(s.count), firstAt: new Date(s.first_at).toISOString(), lastAt: new Date(s.last_at).toISOString(), sample: s.sample });
  }
  for (const r of ring.values()) {
    if (Date.parse(r.lastAt) < since.getTime()) continue;
    const s = out.get(r.message);
    if (s) {
      s.count += r.unsaved;
      if (r.lastAt > s.lastAt) s.lastAt = r.lastAt;
    } else {
      out.set(r.message, { message: r.message, code: r.code, count: r.count, firstAt: r.firstAt, lastAt: r.lastAt, sample: r.sample });
    }
  }
  return [...out.values()].sort((a, b) => b.lastAt.localeCompare(a.lastAt));
}

/** Tests: forget what this process saw. */
export function clearDbErrorRing(): void { ring.clear(); }
