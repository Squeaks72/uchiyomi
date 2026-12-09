/**
 * Cross-process locks for the long background passes (page hashes, fingerprints, edge marks, panel detection) that do
 * not pin a connection of the shared pool.
 *
 * Each of those passes used to `pool.connect()` a client and hold it -- for hours, on a big library -- only so its
 * session-level advisory lock stayed held. With four of them and a pool of ten (lib/db.ts), a night where they overlap
 * leaves six connections for every reader request, every sweep and the backup's dump.
 *
 * Here the locks live on ONE dedicated client outside the pool, shared by every lock taken in this process: advisory
 * locks are per session, and one session may hold any number of different keys. The client is opened with the first
 * lock and closed when the last one is released, so an idle server holds no extra connection at all (and a test
 * process can exit).
 *
 * ⚠️ A session lock is RE-ENTRANT: the same session asking for a key it already holds is told yes. With every key on one
 * session that would let a second pass in this process start beside the first, so `held` refuses a key this process
 * already holds (or is taking) before Postgres is asked. Another process (a second replica) has its own session, and is
 * refused by Postgres as before.
 *
 * If the dedicated connection drops, Postgres releases its locks with it; the pass in flight finishes its batch and its
 * release is then a harmless no-op. That is the same exposure the pooled client had.
 */
import { Client } from 'pg';
import { env } from '../env';

let client: Client | null = null;
let opening: Promise<Client> | null = null;
/** Keys this process holds or is in the middle of taking. */
const held = new Set<number>();

async function conn(): Promise<Client> {
  if (client) return client;
  if (opening) return opening;
  opening = (async () => {
    const c = new Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 10_000 });
    // A dropped connection takes its locks with it (see the header): forget it, and the next lock opens a new one.
    c.on('error', () => { if (client === c) client = null; });
    c.on('end', () => { if (client === c) client = null; });
    await c.connect();
    client = c;
    return c;
  })();
  try { return await opening; } finally { opening = null; }
}

/** Close the dedicated client once nothing is held or being taken. */
async function closeIfIdle(): Promise<void> {
  if (held.size || !client) return;
  const c = client;
  client = null;
  await c.end().catch(() => {});
}

/** A release function for a lock that was taken. Idempotent. */
export type Release = () => Promise<void>;

/**
 * Take advisory lock `key` without waiting. Null when this process or another already holds it. Throws only when the
 * database cannot be reached, as `pool.connect()` did.
 */
export async function tryJobLock(key: number): Promise<Release | null> {
  if (held.has(key)) return null;
  held.add(key); // synchronously, before the first await: two calls in one tick cannot both get through
  let c: Client;
  try {
    c = await conn();
    const ok = (await c.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1) AS ok', [key])).rows[0]?.ok === true;
    if (!ok) { held.delete(key); await closeIfIdle(); return null; }
  } catch (e) {
    held.delete(key);
    await closeIfIdle();
    throw e;
  }
  let done = false;
  return async () => {
    if (done) return;
    done = true;
    await c.query('SELECT pg_advisory_unlock($1)', [key]).catch(() => {});
    held.delete(key);
    await closeIfIdle();
  };
}

/** Tests: whether the dedicated connection is open, and how many keys this process holds. */
export const jobLockState = (): { open: boolean; held: number } => ({ open: !!client, held: held.size });
