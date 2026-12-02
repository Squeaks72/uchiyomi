/**
 * The shared quiet gate (2026-12-02): the heavy background passes -- page hashes, fingerprints, edge marks, panel
 * detection, cover-title generation, the version keeper, the main-copy pass -- give way while the server is busy with
 * one of the jobs that matter more and already load the disk hard: the nightly backup, the library repair (or Fix
 * everything), and a full chapter sweep.
 *
 * Before this, `runtime.backingUp` was set by the backup and read by nothing, so at 03:00 the backup's archive and dump
 * ran beside whatever pass happened to be going -- on a host that has hung at night more than once.
 *
 * The finishing sweep (every quarter of an hour, lib/finishDownloads.ts) is NOT a reason: it is short, it gives way
 * itself, and a pass that paused for it would rarely run at all.
 */
import { runtime } from './runtime';

export type BusyReason = 'backup' | 'repair' | 'sweep';

/** Why the background passes should wait right now, or null when they may go on. */
export function busyWith(): BusyReason | null {
  if (runtime.backingUp) return 'backup';
  if (runtime.repairing || runtime.autofixing) return 'repair';
  if (runtime.updating && !runtime.finishing) return 'sweep';
  return null;
}

/** How often a paused pass looks again. */
export const QUIET_POLL_MS = 30_000;

/**
 * Wait until the gate is clear. True to go on; false when the pass should stop instead: the server is shutting down,
 * or `deadline` (ms since the epoch) passed while waiting. `onPause` is told once, with the reason, when a wait starts,
 * so a pass can say in the log that it paused.
 */
export async function waitQuiet(o: { deadline?: number; pollMs?: number; onPause?: (why: BusyReason) => void } = {}): Promise<boolean> {
  let told = false;
  for (;;) {
    if (runtime.stopping) return false;
    const why = busyWith();
    if (!why) return true;
    if (o.deadline !== undefined && Date.now() >= o.deadline) return false;
    if (!told) { told = true; o.onPause?.(why); }
    await new Promise((r) => setTimeout(r, o.pollMs ?? QUIET_POLL_MS));
  }
}
