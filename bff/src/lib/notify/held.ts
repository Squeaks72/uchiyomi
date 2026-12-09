/**
 * Notifications that wait (2026-12-02), in one table (notify_pending):
 *
 *   * `sweep` -- what the 15-minute finishing sweep landed. It pushes as it goes, like any sweep, but the digests (the
 *     notification targets and readers' own email) are sent once per FULL sweep, and the finishing sweep's chapters
 *     never reached one: it returned before the digest. Now they wait here and go out with the next full sweep's digest
 *     (takeSweepLedger, lib/updater.ts runSweep), or -- if no full sweep comes within LEDGER_MAX_AGE_MS (the updater
 *     switched off, a long interval) -- on their own from the catch-up tick (lib/notify/catchUp.ts). Taken with a
 *     DELETE ... RETURNING, so a row is sent exactly once.
 *   * quiet hours -- a person's push (`push`) and own email (`email`, `email_notice`) during their quiet hours, and the
 *     server's notification targets (`targets`, `target_msg`) during the server-wide quiet hours, sent as one catch-up
 *     when the window ends.
 *
 * The window is read in the server's local time (the TZ environment variable), as every other hour in the settings is.
 */
import { q, one } from '../db';
import type { Landed } from './index';

export interface Quiet { on: boolean; from: number; to: number }

const hourOk = (h: unknown, d: number): number => {
  if (h === null || h === undefined || h === '') return d;
  const n = Number(h);
  return Number.isInteger(n) && n >= 0 && n <= 23 ? n : d;
};

/** Whether `d` falls in the window [from, to) -- across midnight when from > to. Off, or from = to, is never quiet. */
export function inQuiet(qh: Quiet | null | undefined, d: Date = new Date()): boolean {
  if (!qh?.on) return false;
  const from = hourOk(qh.from, 22);
  const to = hourOk(qh.to, 8);
  if (from === to) return false;
  const h = d.getHours();
  return from < to ? h >= from && h < to : h >= from || h < to;
}

/** A row's quiet hours, from the column names both users and server_settings use. */
export const quietOf = (r: { on?: boolean | null; from?: number | null; to?: number | null } | null | undefined): Quiet =>
  ({ on: r?.on === true, from: hourOk(r?.from, 22), to: hourOk(r?.to, 8) });

/** Tests: a fixed clock for the quiet checks. */
let clock: () => Date = () => new Date();
export function setQuietClock(fn: (() => Date) | null): void { clock = fn ?? (() => new Date()); }
export const quietNow = (): Date => clock();

/** Whether this person's quiet hours hold their push and email right now. Fails open (not quiet): a lost read is a ping. */
export async function userQuietNow(userId: string): Promise<boolean> {
  const r = await one<{ on: boolean; from: number; to: number }>(
    'SELECT quiet_hours_on AS on, quiet_from AS from, quiet_to AS to FROM users WHERE id = $1', [userId]).catch(() => null);
  return inQuiet(quietOf(r), clock());
}

/** Whether the server-wide quiet hours hold the notification targets right now. */
export async function targetsQuietNow(): Promise<boolean> {
  const r = await one<{ on: boolean; from: number; to: number }>(
    'SELECT targets_quiet_on AS on, targets_quiet_from AS from, targets_quiet_to AS to FROM server_settings WHERE id = 1').catch(() => null);
  return inQuiet(quietOf(r), clock());
}

export type HeldChannel = 'sweep' | 'push' | 'email' | 'email_notice' | 'targets' | 'target_msg';

/** Put something aside. Never throws: a notification that could not be held is one that is lost, not a failed sweep. */
export async function hold(channel: HeldChannel, userId: string | null, payload: unknown): Promise<void> {
  await q('INSERT INTO notify_pending (user_id, channel, payload) VALUES ($1, $2, $3)', [userId, channel, JSON.stringify(payload)]).catch(() => {});
}

/** Take (and delete) everything held on a channel for one person (or the server, `null`), oldest first. */
export async function take<T = unknown>(channel: HeldChannel, userId: string | null): Promise<T[]> {
  const rows = await q<{ id: string; payload: T }>(
    `DELETE FROM notify_pending WHERE channel = $1 AND user_id IS NOT DISTINCT FROM $2::uuid RETURNING id, payload`, [channel, userId]).catch(() => []);
  return rows.sort((a, b) => Number(a.id) - Number(b.id)).map((r) => r.payload);
}

/** The people (and `null` for the server) with something held on a channel. */
export async function holders(channel: HeldChannel): Promise<Array<string | null>> {
  return (await q<{ user_id: string | null }>('SELECT DISTINCT user_id FROM notify_pending WHERE channel = $1', [channel]).catch(() => []))
    .map((r) => r.user_id);
}

/**
 * Several digests' worth of series as one: a series named twice (a finishing sweep and the full sweep after it) is one
 * entry with the chapters of both, its numbers joined and de-duplicated.
 */
export function mergeLanded(list: ReadonlyArray<Landed>): Landed[] {
  const by = new Map<string, Landed>();
  for (const s of list) {
    if (!s?.id) continue;
    const cur = by.get(s.id);
    if (!cur) { by.set(s.id, { ...s, numbers: s.numbers ? [...s.numbers] : undefined, upgradedNumbers: s.upgradedNumbers ? [...s.upgradedNumbers] : undefined }); continue; }
    cur.added += s.added || 0;
    if (s.upgraded) cur.upgraded = (cur.upgraded ?? 0) + s.upgraded;
    if (s.numbers?.length) cur.numbers = [...new Set([...(cur.numbers ?? []), ...s.numbers])];
    if (s.upgradedNumbers?.length) cur.upgradedNumbers = [...new Set([...(cur.upgradedNumbers ?? []), ...s.upgradedNumbers])];
    if (s.title) cur.title = s.title;
  }
  return [...by.values()];
}

/** How long the finishing sweep's chapters may wait for a full sweep's digest before going out on their own. */
export const LEDGER_MAX_AGE_MS = 6 * 3600_000;

/** The finishing sweep's chapters, kept for the next digest (the header). */
export async function queueForDigest(landed: ReadonlyArray<Landed>): Promise<void> {
  const moved = landed.filter((s) => s.added > 0);
  if (moved.length) await hold('sweep', null, moved);
}

/** Everything the finishing sweeps kept for the digest, taken (deleted) and merged. */
export async function takeSweepLedger(): Promise<Landed[]> {
  return mergeLanded((await take<Landed[]>('sweep', null)).flat());
}

/** Whether the oldest kept chapter has waited longer than LEDGER_MAX_AGE_MS. */
export async function sweepLedgerOverdue(maxAgeMs = LEDGER_MAX_AGE_MS): Promise<boolean> {
  const r = await one<{ old: boolean }>(
    `SELECT min(created_at) < now() - make_interval(secs => $1::float8 / 1000) AS old FROM notify_pending WHERE channel = 'sweep'`, [maxAgeMs]).catch(() => null);
  return r?.old === true;
}
