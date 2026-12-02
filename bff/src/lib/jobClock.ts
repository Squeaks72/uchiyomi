/**
 * Stored last-run times for the periodic background jobs (2026-12-02), and their place in the boot order.
 *
 * Each of these jobs used to count from boot: "N minutes after start, then every six hours". So every restart ran the
 * whole cluster again within half an hour -- ten jobs, the source check (which scrapes every source) among them -- and
 * moved the six-hourly rhythm to wherever the restart happened to fall, often into the night. Now each job's last run
 * is stored (job_runs), the first run after a boot is whatever remains of its interval since then, and when one IS due
 * at boot it waits for its own slot, spread over about two hours, rather than all of them at once.
 */
import { q, one } from './db';
import { isDesktop } from './desktop';

/**
 * Where each stamped job may first run after a boot, at the earliest. Spread out on purpose; a job whose last run is
 * recent waits for its interval instead. The sweep, the repair and the backup keep their own clocks (server.ts).
 */
export const BOOT_SLOTS_MS = Object.freeze({
  fingerprint: 5 * 60_000,
  matchCheck: 15 * 60_000,
  anilistScores: 30 * 60_000,
  volumes: 45 * 60_000,
  watchdog: 60 * 60_000,
  edgeMarks: 75 * 60_000,
  autoHero: 90 * 60_000,
  pageHash: 105 * 60_000,
});
export type StampedJob = keyof typeof BOOT_SLOTS_MS;

/** A desktop app is on a few hours a day: its slots are a tenth as long, never under a minute. */
export const bootSlot = (job: StampedJob, desktop = isDesktop()): number =>
  desktop ? Math.max(60_000, Math.round(BOOT_SLOTS_MS[job] / 10)) : BOOT_SLOTS_MS[job];

/** The first run's delay: what remains of the interval since the last run, never before the job's boot slot. */
export function firstDelay(o: { last: number | null; everyMs: number; slotMs: number; now: number }): number {
  const due = o.last ? o.last + o.everyMs - o.now : 0;
  return Math.max(o.slotMs, due);
}

/** When `job` last ran (ms), or null when never or unreadable. `fallback` is a query for a stamp from before this table. */
export async function lastRun(job: string, fallback?: string): Promise<number | null> {
  const r = await one<{ at: Date | null }>('SELECT last_run AS at FROM job_runs WHERE job = $1', [job]).catch(() => null);
  if (r?.at) return new Date(r.at).getTime();
  if (fallback) {
    const f = await one<{ at: Date | null }>(fallback).catch(() => null);
    if (f?.at) return new Date(f.at).getTime();
  }
  return null;
}

/** Record that `job` just ran. Never throws: a stamp that could not be written means one early run, nothing worse. */
export async function stampRun(job: string, at: Date = new Date()): Promise<void> {
  await q(`INSERT INTO job_runs (job, last_run) VALUES ($1, $2) ON CONFLICT (job) DO UPDATE SET last_run = EXCLUDED.last_run`, [job, at])
    .catch(() => {});
}

/** The boot delay of a stamped job: from its stored last run and its slot. */
export async function bootDelay(job: StampedJob, everyMs: number, fallback?: string): Promise<number> {
  return firstDelay({ last: await lastRun(job, fallback), everyMs, slotMs: bootSlot(job), now: Date.now() });
}

/** `run`, then the stamp -- including after a run that threw, so a failing job is not retried at every boot. */
export function stamped<T>(job: string, run: () => Promise<T>): () => Promise<T> {
  return async () => {
    try { return await run(); } finally { await stampRun(job); }
  };
}
