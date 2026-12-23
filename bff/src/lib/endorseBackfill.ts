// The older series' backfill (2026-12-21): moving every older series onto its main source's copies, a few hundred chapters a night.
//
// WHY
//   Since 28cdf237 every main-source switch replaces imported files with the new main's copy (lib/mainSource.ts endorse_imports). The
//   series switched before that still read imported copies: on timnode 192 series, 10,712 chapters their main source has. The owner
//   decided (2026-12-21) to move all of them, paced over nights, rather than in one burst that would hammer twenty sources and the disk.
//
// WHAT IT DOES, per series
//   The same re-endorse a switch does (lib/endorse.ts endorseReview with imports, runEndorse): the main source's copy goes on every
//   imported chapter it has, the imported file kept beside it as an @imported version -- and, the owner's second decision the same
//   day, on every chapter downloaded from another source than the main (4,891 in 63 series on timnode), that copy kept as a version
//   under its source. The same keeps: a hand endorsement, a version an admin ignored, a 1-2 page placeholder and a chapter the main
//   lacks stay as they are.
//   Every batch is journaled ('endorse', lib/repairJournal.ts) under one hand run per series (hand:switch, lib/handUndo.ts), so
//   Recent repairs lists each series with its own Undo, which puts the copies they had back (undoEndorse below).
//
// WHEN
//   Only inside the night window (ENDORSE_BACKFILL_HOURS, default 23-7 in the server's TZ), only while lib/quietGate.ts says the
//   server is quiet (no backup, repair, Fix everything or full sweep), one batch at a time taking its turn with the other heavy
//   jobs (heavyTurn). A nightly cap (ENDORSE_BACKFILL_NIGHT_MAX, default 600 chapters) and a per-source cap
//   (ENDORSE_BACKFILL_SOURCE_MAX, default 200) keep any one site's load to what a long reading night would be; the sources take
//   turns (the one that moved least tonight goes next). Nothing below a free-space floor (ENDORSE_BACKFILL_MIN_FREE_GB, 50).
//   ENDORSE_BACKFILL=off stops it.
//
// PACE (2026-12-22, after the first night)
//   The first night moved its 600 chapters in 70 minutes, ten chapters a batch, each chapter's pages four at a time with no gap,
//   and Zinmanga.net and Manhwa18.cc answered with half-served chapters ("40/48 pages downloaded (HTTP 424)"), which put them in
//   the shared 30-minute cooldown the updater and the reader obey. The caps were never what bit; the bursts were. So:
//   - pages: one at a time, a fresh 0.5-1.5 s pause between them (PAGE_GAP_MS, lib/pace.ts withSlowPace) -- a 40-page chapter is
//     about a minute, the pace of someone reading quickly, not a bulk download;
//   - chapters: BATCH (3) per batch, then the source rests SOURCE_REST (6 min) before its next; about 18 chapters an hour on
//     one source at most, so the per-source cap is spread over the whole night instead of taken in one go;
//   - sources: up to LANES (4) batches side by side, each on another source and another image server (lib/pace.ts rateKeyOf),
//     the source that moved least tonight first. Four lanes of one page at a time is the same four requests in flight as one
//     chapter used to be, spread over four sites instead of hammering one;
//   - a failure: a batch whose source failed (a refusal, a half-served chapter, the site down) backs that source off for the
//     backfill alone -- BACKOFF (30 min, then 2 h, then the rest of the night) -- and its next batch is one chapter. The
//     chapters it did not land wait out the back-off, not a day. The failure never reaches source_health
//     (lib/sourceHealth.ts withOwnFailures): it is the backfill's burst, and the updater and the reader are not turned away
//     for it. The pace a 429 earns (lib/pace.ts) still applies to everyone: the site asked for room.
//   The rests and back-offs are kept per night and source in endorse_backfill_night, so a restart (the 04:00 update) keeps them.
//
// RESUMABLE
//   Everything that matters is in the database: the queue (endorse_backfill), what each night moved per source
//   (endorse_backfill_night, so the caps hold across a restart), and the chapters still to move are worked out again from the
//   library on every pick -- a chapter that landed before a restart simply is not an import any more. A refetch cut short by a
//   restart is restored by the boot sweep (lib/fsAtomic.ts), as for any endorse.
//
// SKIPS
//   A series whose main source is not usable (failing, cooling, off, not loaded: lib/sourceStanding.ts) is passed over for
//   SKIP_RETRY_MS and tried again. A chapter that fails waits a day; after FAIL_MAX tries it stays as it is (counted as kept).
//
// WHAT NEVER MOVES (2026-12-23, after two nights: the series that were tried every batch and never moved)
//   - a copy that cannot be fetched page by page is not planned at all (lib/endorse.ts downloadable): MangaDex's external
//     links (Hunter x Hunter 417-420, MangaPlus) and a whole-issue source (Absolute Martian Manhunter on Comics). A series on a
//     whole-issue main is finished at once, 'whole_issue';
//   - a chapter the main source answers 404 for is gone from the site (MangaYi no longer has The Witches of Adamas): kept,
//     never asked again, and no back-off for the source -- the site works, that chapter is not there. A series none of whose
//     chapters moved before its first 404 is finished, 'not_on_source': its main needs changing, which is the owner's call.
//     The 404 leaves no stage evidence either (lib/sourceHealth.ts noteStage), or three of them park every series on the source;
//   - a source the backfill backed off at least twice on REFUSE_NIGHTS nights that moved under a batch each is refusing it
//     (Zinmanga.net's image host, out of its request quota every night): every series still queued on it is finished,
//     'source_refuses', its copies as they were. The updater still uses the source as before.
//   Each is listed with its reason on Health's card (status.skipped).
import { rename, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { q, one } from './db';
import { runtime } from './runtime';
import { busyWith, heavyTurn } from './quietGate';
import { rateKeyOf, withSlowPace } from './pace';
import { NOT_FOUND, withOwnFailures } from './sourceHealth';
import { DL_ROOT } from './library';
import { getSource } from './sources';
import { visibleToAll } from './visibility';
import type { UndoOutcome } from './repairJournal';

type Log = { info: (m: string) => void; warn: (m: string) => void };

const envInt = (name: string, d: number, min = 0): number => {
  const raw = process.env[name];
  const n = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
  return Number.isFinite(n) && n >= min ? Math.floor(n) : d;
};

/** The night window [from, to) in the server's local hours, across midnight when from > to. */
export function windowHours(): { from: number; to: number } {
  const m = /^\s*(\d{1,2})\s*-\s*(\d{1,2})\s*$/.exec(process.env.ENDORSE_BACKFILL_HOURS ?? '');
  const ok = (h: number) => Number.isInteger(h) && h >= 0 && h <= 23;
  if (m && ok(Number(m[1])) && ok(Number(m[2])) && m[1] !== m[2]) return { from: Number(m[1]), to: Number(m[2]) };
  return { from: 23, to: 7 };
}
export const nightMax = (): number => envInt('ENDORSE_BACKFILL_NIGHT_MAX', 600, 1);
export const sourceMax = (): number => envInt('ENDORSE_BACKFILL_SOURCE_MAX', 200, 1);
const minFreeBytes = (): number => envInt('ENDORSE_BACKFILL_MIN_FREE_GB', 50) * 1024 ** 3;
export const backfillOff = (): boolean => /^(off|0|false|no)$/i.test(process.env.ENDORSE_BACKFILL ?? '');
/** Chapters per refetch job on one source: three chapters at the page pace below are a few minutes of one site's time. */
export const BATCH = 3;
/** A source's batch after a back-off tonight: one chapter, to see whether it answers again before asking for more. */
export const PROBE_BATCH = 1;
/** Batches side by side, each on its own source and image server (ENDORSE_BACKFILL_LANES, default 4). */
export const lanes = (): number => Math.min(8, envInt('ENDORSE_BACKFILL_LANES', 4, 1));
/** How long a source rests after a batch before its next one (ENDORSE_BACKFILL_REST_MIN, default 6 minutes). */
export const sourceRestMs = (): number => envInt('ENDORSE_BACKFILL_REST_MIN', 6) * 60_000;
/** A failed batch's source is left alone this long by the backfill, by how many back-offs it earned tonight; after the last, the night. */
export const BACKOFF_MS = [30 * 60_000, 2 * 3600_000];
/** The page pace inside a batch: one page at a time, a fresh draw from this range between them (lib/pace.ts withSlowPace). */
export const PAGE_GAP_MS: [number, number] = [500, 1500];
/** A series whose main source is not usable is looked at again after this long. */
export const SKIP_RETRY_MS = 3 * 3600_000;
/** A source in a cooldown is looked at again when the cooldown ends, a minute after, but not sooner than this. */
const COOL_RETRY_MIN_MS = 15 * 60_000;
/** A chapter that failed is tried again after a day; after FAIL_MAX tries it is left as it is. */
const FAIL_RETRY_MS = 24 * 3600_000;
export const FAIL_MAX = 3;

/** Nights a source must have refused the backfill (backed off twice, under a batch moved) before it is given up on. */
export const REFUSE_NIGHTS = 2;
/** The reasons a series was finished with chapters left as they were: what the card lists. */
export const SKIP_WHYS = ['whole_issue', 'not_on_source', 'source_refuses', 'failed_some', 'kept_some'] as const;

/** Whether `d` is inside the night window. */
export function inNight(d: Date, w = windowHours()): boolean {
  const h = d.getHours();
  return w.from < w.to ? h >= w.from && h < w.to : h >= w.from || h < w.to;
}

/** The night `d` belongs to: the local date its window opened on (YYYY-MM-DD). */
export function nightOf(d: Date, w = windowHours()): string {
  const x = new Date(d);
  if (w.from > w.to && d.getHours() < w.to) x.setDate(x.getDate() - 1);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
}

/** When the window `d` is in closes (the next `to` hour). */
export function windowEnd(d: Date, w = windowHours()): Date {
  const x = new Date(d);
  x.setMinutes(0, 0, 0);
  if (x.getHours() >= w.to) x.setDate(x.getDate() + 1);
  x.setHours(w.to);
  return x;
}

/** When the next window opens, from `d` (d itself when inside one). */
export function nextOpen(d: Date, w = windowHours()): Date {
  if (inNight(d, w)) return d;
  const x = new Date(d);
  x.setMinutes(0, 0, 0);
  if (x.getHours() >= w.from) x.setDate(x.getDate() + 1);
  x.setHours(w.from);
  return x;
}

let clock: () => Date = () => new Date();
/** Tests: a fixed clock. */
export function setBackfillClock(fn: (() => Date) | null): void { clock = fn ?? (() => new Date()); }

// ── the queue ─────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The chapters this job moves, per series: imported chapters (no source stamp) and, since the owner's second decision the same
 * day, chapters downloaded from another source than the main -- each where the main source lists the number and no admin
 * endorsed another copy by hand. `others` false: imports only (the first seed).
 */
async function candidates(others: boolean): Promise<Array<{ id: string; source_id: string; n: number }>> {
  return q<{ id: string; source_id: string; n: number }>(
    `SELECT s.id, s.source_id, count(*)::int AS n
       FROM lib_series s JOIN lib_books b ON b.series_id = s.id
      WHERE ${visibleToAll('s')} AND s.source_id IS NOT NULL
        AND ${others ? 'b.source_id IS NOT NULL AND b.source_id <> s.source_id' : 'b.source_id IS NULL'}
        AND b.pruned_at IS NULL AND b.number_end IS NULL
        ${others ? 'AND NOT EXISTS (SELECT 1 FROM series_chapter_endorse e WHERE e.series_id = s.id AND e.number = b.number)' : ''}
        AND EXISTS (SELECT 1 FROM series_listing l, jsonb_array_elements(l.copies) c
                     WHERE l.series_id = s.id AND l.number = b.number AND c->>'source' = s.source_id)
      GROUP BY s.id, s.source_id`);
}

/**
 * The series it is for, once: every series with a main source holding imported chapters, or chapters from another source, that its
 * main source lists. The counts are the job's denominators ("X of 255 series, Y of 15,603 chapters"); a series added later is not
 * this job's, it is switched under the new rule. A queue seeded before the other sources' chapters were this job's (2026-12-21,
 * imports only) gets them added once (others_at), its totals with them. A second call does nothing.
 */
export async function seedBackfill(): Promise<{ seeded: boolean; series: number; chapters: number }> {
  const had = await one<{ total_series: number; total_chapters: number; others_at: Date | null }>(
    'SELECT total_series, total_chapters, others_at FROM endorse_backfill_state WHERE id = 1');
  if (had?.others_at) return { seeded: false, series: had.total_series, chapters: had.total_chapters };
  const rows = [...(had ? [] : await candidates(false)), ...await candidates(true)];
  for (const r of rows) {
    // A series already queued takes the other chapters on top; one already finished (not one undone) is queued again for them.
    await q(`INSERT INTO endorse_backfill (series_id, source_id, planned, run_id) VALUES ($1, $2, $3, $4::uuid)
             ON CONFLICT (series_id) DO UPDATE SET planned = endorse_backfill.planned + EXCLUDED.planned,
               state = CASE WHEN endorse_backfill.state = 'done' THEN 'queued' ELSE endorse_backfill.state END,
               finished_at = CASE WHEN endorse_backfill.state = 'done' THEN NULL ELSE endorse_backfill.finished_at END,
               kept = CASE WHEN endorse_backfill.state = 'done' THEN 0 ELSE endorse_backfill.kept END`,
      [r.id, r.source_id, r.n, randomUUID()]);
  }
  const t = await one<{ series: number; chapters: number }>(
    'SELECT count(*)::int AS series, COALESCE(sum(planned), 0)::int AS chapters FROM endorse_backfill');
  const ins = await q(
    `INSERT INTO endorse_backfill_state (id, total_series, total_chapters, others_at) VALUES (1, $1, $2, now())
     ON CONFLICT (id) DO UPDATE SET total_series = EXCLUDED.total_series, total_chapters = EXCLUDED.total_chapters, others_at = now()
       WHERE endorse_backfill_state.others_at IS NULL
     RETURNING id`, [t?.series ?? 0, t?.chapters ?? 0]);
  return { seeded: ins.length > 0, series: t?.series ?? 0, chapters: t?.chapters ?? 0 };
}

export interface BackfillRow {
  series_id: string; source_id: string; planned: number; moved: number; kept: number; state: string; run_id: string;
  retry_after: Date | null; last_why: string | null; failed: Record<string, FailedTry>; started_at: Date | null;
}
/** A chapter's failed tries: how many, the last (epoch ms), and when it may be tried again if not a day later (a back-off). */
export interface FailedTry { n: number; at: number; after?: number; gone?: boolean }

/** What tonight moved so far, per source. */
async function tonight(night: string): Promise<Map<string, number>> {
  return new Map((await q<{ source_id: string; moved: number }>('SELECT source_id, moved FROM endorse_backfill_night WHERE night = $1::date', [night]))
    .map((r) => [r.source_id, Number(r.moved)]));
}

/** Tonight's pacing per source: when it may be asked again, and how many back-offs it earned. */
async function paceTonight(night: string): Promise<Map<string, { restUntil: number; backoff: number }>> {
  return new Map((await q<{ source_id: string; rest_until: Date | null; backoff: number }>(
    'SELECT source_id, rest_until, backoff FROM endorse_backfill_night WHERE night = $1::date', [night]))
    .map((r) => [r.source_id, { restUntil: r.rest_until ? new Date(r.rest_until).getTime() : 0, backoff: Number(r.backoff) || 0 }]));
}

/** One batch of a round: the series, and how many of its chapters it may take. */
export interface Pick { row: BackfillRow; budget: number }

/**
 * The next round: up to `lanes()` batches, each on another source and image server, or why none. Sources take turns: among the
 * queued series whose main source is usable, under its per-source cap tonight and not resting, the source that moved least
 * tonight goes first, and within it the series with the fewest chapters left (each one finished is a whole series done, and an
 * Undo to offer). Series on a source that is not usable are passed over, saying why: until its cooldown ends when it is cooling,
 * else for SKIP_RETRY_MS. `resting`: every source that could go is resting; `until` says when the first may go again.
 */
export async function pickRound(night: string): Promise<{ picks: Pick[] } | { none: 'cap' | 'empty' | 'waiting' | 'resting'; until?: Date }> {
  const moved = await tonight(night);
  const total = [...moved.values()].reduce((a, n) => a + n, 0);
  if (total >= nightMax()) return { none: 'cap' };
  const now = clock().getTime();
  const rows = await q<BackfillRow>(
    `SELECT series_id, source_id, planned, moved, kept, state, run_id::text AS run_id, retry_after, last_why, failed, started_at
       FROM endorse_backfill WHERE state = 'queued' AND (retry_after IS NULL OR retry_after <= $1)
      ORDER BY planned - moved, series_id`, [new Date(now)]);
  if (!rows.length) {
    const left = await one<{ n: number }>(`SELECT count(*)::int AS n FROM endorse_backfill WHERE state = 'queued'`);
    return { none: left?.n ? 'waiting' : 'empty' };
  }
  const { standingRows, standingOf } = await import('./sourceStanding.js');
  const ids = [...new Set(rows.map((r) => r.source_id))];
  const healthRows = await standingRows(ids);
  const usable: BackfillRow[] = [];
  for (const r of rows) {
    const h = healthRows.get(r.source_id);
    const st = standingOf(r.source_id, h);
    if (st === 'usable') { usable.push(r); continue; }
    // A cooldown says when it ends: the series is looked at again then, not hours later (the first night parked Zinmanga's series
    // three hours for a 30-minute cooldown). Measured on the real clock, as the cooldown is.
    const left = h?.blocked_until ? new Date(h.blocked_until).getTime() - Date.now() : 0;
    const wait = st === 'cooling' ? Math.min(SKIP_RETRY_MS, Math.max(COOL_RETRY_MIN_MS, left + 60_000)) : SKIP_RETRY_MS;
    await q(`UPDATE endorse_backfill SET retry_after = $2, last_why = $3 WHERE series_id = $1`,
      [r.series_id, new Date(now + wait), `source_${st}`]);
  }
  const under = usable.filter((r) => (moved.get(r.source_id) ?? 0) < sourceMax());
  if (!under.length) return { none: usable.length ? 'cap' : 'waiting' };
  const pace = await paceTonight(night);
  const ready = under.filter((r) => (pace.get(r.source_id)?.restUntil ?? 0) <= now);
  if (!ready.length) {
    const until = Math.min(...under.map((r) => pace.get(r.source_id)?.restUntil ?? now));
    return { none: 'resting', until: new Date(until) };
  }
  // One series per source, the sources by what they moved tonight (stable: the rows' own order breaks a tie).
  const first = new Map<string, BackfillRow>();
  for (const r of ready) if (!first.has(r.source_id)) first.set(r.source_id, r);
  const order = [...first.values()].sort((a, b) => (moved.get(a.source_id) ?? 0) - (moved.get(b.source_id) ?? 0));
  const picks: Pick[] = [];
  const keys = new Set<string>();
  let room = nightMax() - total;
  for (const row of order) {
    if (picks.length >= lanes() || room <= 0) break;
    const key = rateKeyOf(row.source_id);
    if (keys.has(key)) continue;
    keys.add(key);
    const batch = (pace.get(row.source_id)?.backoff ?? 0) > 0 ? PROBE_BATCH : BATCH;
    const budget = Math.min(batch, room, sourceMax() - (moved.get(row.source_id) ?? 0));
    room -= budget;
    picks.push({ row, budget });
  }
  return { picks };
}

/** The first batch of the next round, or why none (the single-lane view of pickRound). */
export async function pickNext(night: string): Promise<Pick | { none: 'cap' | 'empty' | 'waiting' | 'resting'; until?: Date }> {
  const r = await pickRound(night);
  return 'none' in r ? r : r.picks[0];
}

/** Write a source's pacing tonight: when it may be asked again, and (on a failure) one more back-off and what failed. */
async function notePace(night: string, sourceId: string, restUntil: Date, fail?: string): Promise<void> {
  await q(`INSERT INTO endorse_backfill_night (night, source_id, moved, rest_until, backoff, last_fail) VALUES ($1::date, $2, 0, $3, $4, $5)
           ON CONFLICT (night, source_id) DO UPDATE SET rest_until = GREATEST(endorse_backfill_night.rest_until, EXCLUDED.rest_until),
             backoff = endorse_backfill_night.backoff + EXCLUDED.backoff, last_fail = COALESCE(EXCLUDED.last_fail, endorse_backfill_night.last_fail)`,
    [night, sourceId, restUntil, fail ? 1 : 0, fail ? fail.slice(0, 300) : null]);
}

/** How long the backfill leaves a source alone after its `level`-th failed batch tonight (1-based): BACKOFF_MS, then the night. */
export function backoffUntil(level: number, at: Date, w = windowHours()): Date {
  const ms = BACKOFF_MS[level - 1];
  return ms !== undefined ? new Date(at.getTime() + ms) : windowEnd(at, w);
}

/** A batch's chapters: what it lands, and what failed. Injected in tests; the real one is runEndorse and waiting for its job. */
export type BatchRunner = (
  seriesId: string, steps: import('./endorse').EndorseStep[], o: { refresh: boolean },
) => Promise<{ landed: string[]; failed: string[]; busy?: boolean }>;

const realRunner: BatchRunner = async (seriesId, steps, o) => {
  const { runEndorse } = await import('./endorse.js');
  const landed: string[] = [], failed: string[] = [];
  let settle: () => void = () => {};
  const all = new Promise<void>((r) => { settle = r; });
  let expected = Infinity;
  const check = () => { if (landed.length + failed.length >= expected) settle(); };
  const r = await runEndorse(seriesId, steps, null, {
    onLanded: async (id) => { landed.push(id); check(); },
    onFailed: (id) => { failed.push(id); check(); },
    refresh: o.refresh,
  });
  if (r.busy) return { landed, failed, busy: true };
  for (const s of r.skipped) failed.push(s.id);
  expected = r.started + r.skipped.length;
  check();
  if (!r.started) return { landed, failed };
  // A chapter is a minute or two at the downloader's pace; a job that never says it ended frees the turn after this long anyway.
  const limit = 10 * 60_000 + steps.length * 3 * 60_000;
  await Promise.race([all, new Promise((res) => setTimeout(res, limit).unref?.())]);
  return { landed: [...landed], failed: [...failed] };
};
let runner: BatchRunner = realRunner;
/** Tests: replace the batch runner (null puts the real one back). */
export function setBatchRunner(fn: BatchRunner | null): void { runner = fn ?? realRunner; }

/** The series whose listing was read tonight (night|series id): the first batch of a night reads it, the rest do not. */
const listedTonight = new Set<string>();

/** What one book looked like before its import was replaced: what an Undo puts back on the row. */
interface BookBefore {
  bookId: string; number: number; source_id: string | null; scanlator: string | null; source_chapter_id: string | null; missing_pages: number[] | null;
  lang: string | null; chapter_name: string | null; chapter_name_source: string | null; pages: number;
}
/** What an 'endorse' journal row holds. */
export interface EndorseUndo { seriesId: string; title?: string; source: string; sourceName?: string; items: BookBefore[] }

/**
 * One batch of one series: plan, run, count, journal. Answers how many chapters moved. The series is marked done when nothing is
 * left to move (what stays is counted as kept).
 */
export async function workSeries(
  row: BackfillRow, budget: number, log?: Log,
  o: { faulted?: () => Promise<Date | 'gone' | null> } = {},
): Promise<Worked> {
  const s = await one<{ source_id: string | null; title: string; deleted_at: Date | null; merged_into: string | null }>(
    'SELECT source_id, title, deleted_at, merged_into FROM lib_series WHERE id = $1', [row.series_id]);
  const finish = async (why: string | null, kept: number) => {
    await q(`UPDATE endorse_backfill SET state = 'done', finished_at = now(), kept = $2, last_why = $3, retry_after = NULL WHERE series_id = $1`,
      [row.series_id, Math.max(0, kept), why]);
  };
  if (!s || s.deleted_at || s.merged_into) { await finish('gone', row.planned - row.moved); return { moved: 0, done: true, why: 'gone' }; }
  // Switched since the seed: that switch re-endorses imports itself (lib/mainSource.ts), so this job steps aside.
  if (s.source_id !== row.source_id) { await finish('switched', row.planned - row.moved); return { moved: 0, done: true, why: 'switched' }; }
  // A main source with no pages (Comics): its copies are whole issues another engine fetches, never a refetch's.
  if (getSource(row.source_id)?.wholeIssue) {
    await finish('whole_issue', row.planned - row.moved);
    return { moved: 0, done: true, why: 'whole_issue' };
  }
  const { endorseReview } = await import('./endorse.js');
  const review = await endorseReview(row.series_id, { imports: true });
  const now = clock().getTime();
  const failed = row.failed ?? {};
  // Imports and other sources' downloads alike: every step onto the main (a hand endorsement plans its own source, never this).
  const imports = review.steps.filter((t) => t.source === row.source_id);
  const given = imports.filter((t) => (failed[t.bookId]?.n ?? 0) >= FAIL_MAX).length;
  // A chapter that failed is tried again a day later -- or, when its batch failed because the source did (a back-off), once the
  // back-off is over (`after`).
  const dueAt = (f: FailedTry | undefined) => (f ? f.after ?? f.at + FAIL_RETRY_MS : 0);
  const ready = imports.filter((t) => (failed[t.bookId]?.n ?? 0) < FAIL_MAX && dueAt(failed[t.bookId]) <= now);
  if (!ready.length) {
    const waiting = imports.length - given;
    if (waiting > 0) {
      const next = Math.min(...imports.filter((t) => (failed[t.bookId]?.n ?? 0) < FAIL_MAX).map((t) => dueAt(failed[t.bookId])));
      await q(`UPDATE endorse_backfill SET retry_after = $2, last_why = 'failed' WHERE series_id = $1`, [row.series_id, new Date(next)]);
      return { moved: 0, done: false, why: 'failed' };
    }
    // Nothing left to move: what the plan did not reach stays (a hand endorsement, an ignored version, a placeholder, a chapter the
    // main does not have, one that would not download).
    // 'kept_some': chapters the plan no longer takes (an external link, a placeholder, one the main stopped listing).
    await finish(given ? 'failed_some' : row.planned > row.moved ? 'kept_some' : null, row.planned - row.moved);
    await settleRun(row, s.title);
    return { moved: 0, done: true };
  }
  const take = ready.slice(0, Math.max(1, budget));
  const before = await q<BookBefore & { id: string }>(
    `SELECT id, id AS "bookId", number::float8 AS number, source_id, scanlator, source_chapter_id, missing_pages, lang, chapter_name, chapter_name_source, pages
       FROM lib_books WHERE id = ANY($1::text[])`, [take.map((t) => t.bookId)]);
  if (!row.started_at) await q('UPDATE endorse_backfill SET started_at = now() WHERE series_id = $1', [row.series_id]);
  // The refetch reads the series' listing from its source first; once a night per series is enough (a long series is many batches).
  const key = `${nightOf(clock())}|${row.series_id}`;
  const refresh = !listedTonight.has(key);
  listedTonight.add(key);
  const out = await runner(row.series_id, take, { refresh });
  if (out.busy) {
    await q(`UPDATE endorse_backfill SET retry_after = $2, last_why = 'busy' WHERE series_id = $1`, [row.series_id, new Date(now + 10 * 60_000)]);
    return { moved: 0, done: false, why: 'busy' };
  }
  // A chapter counts as moved only if its row now carries the main's stamp (a job that ended without saying so is read back).
  const stamped = new Set((await q<{ id: string }>('SELECT id FROM lib_books WHERE id = ANY($1::text[]) AND source_id = $2',
    [take.map((t) => t.bookId), row.source_id])).map((r) => r.id));
  const landed = take.filter((t) => stamped.has(t.bookId)).map((t) => t.bookId);
  // The source failed in this batch: the backfill backs it off (backfillTick), and what did not land waits for that, not a day.
  // Or it answered 404: what did not land is not on the site, and is never asked for again.
  const fault = landed.length < take.length && o.faulted ? await o.faulted() : null;
  const gone = fault === 'gone';
  const backoff = fault instanceof Date ? fault : null;
  const nextFailed: Record<string, FailedTry> = { ...failed };
  for (const t of take) {
    if (stamped.has(t.bookId)) { delete nextFailed[t.bookId]; continue; }
    nextFailed[t.bookId] = gone
      ? { n: FAIL_MAX, at: now, gone: true }
      : { n: (failed[t.bookId]?.n ?? 0) + 1, at: now, ...(backoff ? { after: backoff.getTime() } : {}) };
  }
  // Nothing of it ever moved and its chapters are not on the main source: the series is not there (any more). Finished, its
  // copies as they were; changing its main is the owner's call.
  if (gone && !landed.length && !row.moved) {
    await q(`UPDATE endorse_backfill SET failed = $2::jsonb WHERE series_id = $1`, [row.series_id, JSON.stringify(nextFailed)]);
    await finish('not_on_source', row.planned);
    log?.warn(`endorse backfill: ${s.title}: not on ${getSource(row.source_id)?.name ?? row.source_id} (HTTP 404); left as it is`);
    return { moved: 0, done: true, why: 'not_on_source', asked: true };
  }
  // No retry_after for a back-off: the source's own rest (endorse_backfill_night.rest_until) holds every series on it, and the
  // status reads the time from there.
  const why = backoff ? 'source_backoff' : landed.length || gone ? null : 'failed';
  await q(`UPDATE endorse_backfill SET moved = moved + $2, failed = $3::jsonb, last_why = $4, retry_after = NULL WHERE series_id = $1`,
    [row.series_id, landed.length, JSON.stringify(nextFailed), why]);
  if (landed.length) {
    await q(`INSERT INTO endorse_backfill_night (night, source_id, moved) VALUES ($1::date, $2, $3)
             ON CONFLICT (night, source_id) DO UPDATE SET moved = endorse_backfill_night.moved + EXCLUDED.moved`,
      [nightOf(clock()), row.source_id, landed.length]);
    const sourceName = getSource(row.source_id)?.name ?? row.source_id;
    const items = before.filter((b) => stamped.has(b.id)).map(({ id: _id, ...b }) => ({ ...b, number: Number(b.number) }));
    const { record } = await import('./repairJournal.js');
    const { say } = await import('./said.js');
    await record({ runId: row.run_id }, 'endorse', { seriesId: row.series_id, title: s.title, source: row.source_id, sourceName, items } satisfies EndorseUndo, {
      seriesIds: [row.series_id], said: say('journal.endorse', { title: s.title, to: sourceName, n: landed.length, seriesIds: [row.series_id] }),
    });
    await settleRun(row, s.title);
    log?.info(`endorse backfill: ${s.title}: ${landed.length} of ${take.length} chapter${take.length === 1 ? '' : 's'} moved onto ${sourceName}`);
  } else if (!backoff && !gone) {
    log?.warn(`endorse backfill: ${s.title}: none of ${take.length} chapter${take.length === 1 ? '' : 's'} could be moved; tried again tomorrow`);
  }
  return { moved: landed.length, done: false, asked: true };
}

/** What one batch did: how many chapters moved, whether the series is finished, why not, and whether the source was asked at all. */
export interface Worked { moved: number; done: boolean; why?: string; asked?: boolean }

/** Keep (or refresh) the series' hand run, so Recent repairs lists it with its Undo. */
async function settleRun(row: BackfillRow, title: string): Promise<void> {
  const { settleHand } = await import('./handUndo.js');
  const started = row.started_at ? new Date(row.started_at).getTime() : clock().getTime();
  await settleHand({ runId: row.run_id }, { action: 'switch', userId: null, seriesId: row.series_id, startedAt: started, label: title }).catch(() => null);
}

// ── the night's loop ──────────────────────────────────────────────────────────────────────────────────────────────

/** What the loop is doing right now, for the status. */
let now_: { state: 'idle' | 'running' | 'paused'; why?: string; seriesId?: string } = { state: 'idle' };
let ticking = false;

/**
 * One batch of a round, on its own source: inside the slow page pace and with its failures kept to itself. After it the source
 * rests SOURCE_REST, or -- when the source failed in it -- is backed off (BACKOFF_MS, then the rest of the night).
 */
async function runLane(p: Pick, night: string, log?: Log): Promise<number> {
  const src = p.row.source_id;
  let fail: string | null = null;
  let level: number | null = null;
  const faulted = async (): Promise<Date | 'gone' | null> => {
    if (!fail) return null;
    // A 404 is a chapter gone from the site, not the site failing: no back-off (lib/sourceHealth.ts NOT_FOUND).
    if (NOT_FOUND.test(fail)) return 'gone';
    level ??= ((await paceTonight(night)).get(src)?.backoff ?? 0) + 1;
    return backoffUntil(level, clock());
  };
  const r = await withOwnFailures(
    (id, status, error) => { if (id === src) fail = `${status}: ${error}`; },
    () => withSlowPace({ pageGapMs: PAGE_GAP_MS }, () => workSeries(p.row, p.budget, log, { faulted })),
  ).catch((e): Worked => { log?.warn(`endorse backfill: ${(e as Error)?.message || e}`); return { moved: 0, done: false }; });
  // Nothing asked of the source (a series found finished, gone, switched, busy, or with only chapters waiting): no rest to take.
  if (!r.asked && !fail) return r.moved;
  const until = await faulted();
  if (until instanceof Date) {
    const sourceName = getSource(src)?.name ?? src;
    log?.warn(`endorse backfill: ${sourceName}: ${fail}; left alone until ${until.toISOString()} (the backfill's own back-off, not the source's cooldown)`);
    await notePace(night, src, until, fail!);
    await giveUpIfRefusing(src, log);
  } else {
    await notePace(night, src, new Date(clock().getTime() + sourceRestMs()));
  }
  return r.moved;
}

/**
 * A source that refused the backfill on REFUSE_NIGHTS nights -- backed off at least twice, under a batch moved -- is given up on:
 * every series still queued on it is finished, 'source_refuses', its copies as they were (counted as kept). Asking it again every
 * night only spends its quota and ours. Answers how many series it finished.
 */
export async function giveUpIfRefusing(sourceId: string, log?: Log): Promise<number> {
  const bad = await one<{ n: number }>(
    'SELECT count(*)::int AS n FROM endorse_backfill_night WHERE source_id = $1 AND backoff >= 2 AND moved < $2', [sourceId, BATCH]);
  if ((bad?.n ?? 0) < REFUSE_NIGHTS) return 0;
  const rows = await q<{ series_id: string }>(
    `UPDATE endorse_backfill SET state = 'done', finished_at = now(), kept = GREATEST(planned - moved, 0), last_why = 'source_refuses',
            retry_after = NULL
      WHERE source_id = $1 AND state = 'queued' RETURNING series_id`, [sourceId]);
  if (rows.length) {
    log?.warn(`endorse backfill: ${getSource(sourceId)?.name ?? sourceId} refused the backfill on ${bad!.n} nights; ${rows.length} series left as they are`);
  }
  return rows.length;
}

/** Waiting between rounds while every source rests: real time, unless a test hands its own. */
const realSleep = (ms: number) => new Promise<void>((res) => { setTimeout(res, ms).unref?.(); });

/**
 * One look: inside the window and with the server quiet, rounds one after another until tonight's cap, the window's end or a
 * busy server; while every source rests, it waits (at most five minutes at a time) and looks again. Answers how many chapters
 * moved. A round is one heavy turn (lib/quietGate.ts): the other heavy jobs take theirs between rounds.
 */
export async function backfillTick(log?: Log, o: { freeBytes?: () => Promise<number | null>; sleep?: (ms: number) => Promise<void> } = {}): Promise<number> {
  if (ticking || backfillOff()) return 0;
  ticking = true;
  let total = 0;
  try {
    await seedBackfill();
    for (;;) {
      if (runtime.stopping) break;
      const at = clock();
      if (!inNight(at)) { now_ = { state: 'idle', why: 'day' }; break; }
      const busy = busyWith();
      if (busy) { now_ = { state: 'paused', why: busy }; break; }
      const free = await (o.freeBytes ?? (async () => (await import('./downloader.js')).freeBytes()))().catch(() => null);
      if (free !== null && free < minFreeBytes()) { now_ = { state: 'paused', why: 'disk' }; log?.warn('endorse backfill: paused, the download folder is nearly full'); break; }
      const night = nightOf(at);
      const pick = await pickRound(night);
      if ('none' in pick) {
        now_ = { state: 'idle', why: pick.none };
        if (pick.none === 'resting' && pick.until) {
          const wait = Math.min(5 * 60_000, Math.max(1_000, pick.until.getTime() - at.getTime()));
          await (o.sleep ?? realSleep)(wait);
          continue;
        }
        break;
      }
      now_ = { state: 'running', seriesId: pick.picks[0].row.series_id };
      const moved = await heavyTurn(() => Promise.all(pick.picks.map((p) => runLane(p, night, log))));
      total += moved.reduce((a, n) => a + n, 0);
    }
  } catch (e) {
    log?.warn(`endorse backfill: ${(e as Error)?.message || e}`);
  } finally {
    ticking = false;
    if (now_.state === 'running') now_ = { state: 'idle' };
  }
  return total;
}

/** Every few minutes, around the clock: the tick itself says no outside the window. */
export function scheduleEndorseBackfill(log: Log, everyMs = 5 * 60_000, delayMs = 3 * 60_000): void {
  if (backfillOff()) { log.info('endorse backfill: off (ENDORSE_BACKFILL)'); return; }
  const tick = async () => { await backfillTick(log).catch(() => 0); setTimeout(tick, everyMs).unref?.(); };
  setTimeout(tick, delayMs).unref?.();
}

// ── the status (Health's card) ────────────────────────────────────────────────────────────────────────────────────

export interface BackfillStatus {
  on: boolean;
  seeded: boolean;
  series: { done: number; total: number };
  chapters: { moved: number; kept: number; total: number };
  tonight: { night: string; moved: number; cap: number; sourceCap: number };
  window: { from: number; to: number; open: boolean; nextAt: string };
  state: 'idle' | 'running' | 'paused' | 'done' | 'off';
  why: string | null;
  waiting: Array<{ seriesId: string; title: string; source: string; why: string; retryAt: string | null }>;
  /** Series finished with chapters left as they were, and why (SKIP_WHYS). */
  skipped: Array<{ seriesId: string; title: string; source: string; why: string; kept: number }>;
  undone: number;
  nightsLeft: number;
  lastNight: { night: string; moved: number } | null;
}

/** "X of 192 series, Y of 10,712 chapters", tonight, the window, and the series that are waiting and why. */
export async function backfillStatus(): Promise<BackfillStatus> {
  const at = clock();
  const w = windowHours();
  const night = nightOf(at);
  const st = await one<{ total_series: number; total_chapters: number }>('SELECT total_series, total_chapters FROM endorse_backfill_state WHERE id = 1').catch(() => null);
  const agg = await one<{ done: number; moved: number; kept: number; undone: number }>(
    `SELECT count(*) FILTER (WHERE state IN ('done', 'undone'))::int AS done, COALESCE(sum(moved), 0)::int AS moved,
            COALESCE(sum(kept) FILTER (WHERE state = 'done'), 0)::int AS kept, count(*) FILTER (WHERE state = 'undone')::int AS undone
       FROM endorse_backfill`).catch(() => null);
  const t = await tonight(night).catch(() => new Map<string, number>());
  const last = await one<{ night: string; moved: number }>(
    `SELECT to_char(night, 'YYYY-MM-DD') AS night, sum(moved)::int AS moved FROM endorse_backfill_night WHERE night < $1::date
      GROUP BY night ORDER BY night DESC LIMIT 1`, [night]).catch(() => null);
  const waiting = await q<{ series_id: string; title: string; source_id: string; last_why: string; retry_after: Date | null }>(
    `SELECT b.series_id, s.title, b.source_id, b.last_why,
            COALESCE(b.retry_after, CASE WHEN b.last_why = 'source_backoff' AND n.rest_until > $1 THEN n.rest_until END) AS retry_after
       FROM endorse_backfill b JOIN lib_series s ON s.id = b.series_id
       LEFT JOIN endorse_backfill_night n ON n.night = $2::date AND n.source_id = b.source_id
      WHERE b.state = 'queued' AND b.last_why IS NOT NULL ORDER BY s.title LIMIT 50`, [at, night]).catch(() => []);
  const skipped = await q<{ series_id: string; title: string; source_id: string; last_why: string; kept: number }>(
    `SELECT b.series_id, s.title, b.source_id, b.last_why, b.kept FROM endorse_backfill b JOIN lib_series s ON s.id = b.series_id
      WHERE b.state = 'done' AND b.last_why = ANY($1::text[]) AND b.kept > 0 ORDER BY s.title LIMIT 100`, [[...SKIP_WHYS]]).catch(() => []);
  // Nights left at the caps: the busiest source's backlog at its cap, or the whole backlog at the nightly cap, whichever is longer.
  const left = await q<{ source_id: string; n: number }>(
    `SELECT source_id, sum(GREATEST(planned - moved, 0))::int AS n FROM endorse_backfill WHERE state = 'queued' GROUP BY source_id`).catch(() => []);
  const leftAll = left.reduce((a, r) => a + Number(r.n), 0);
  const nightsLeft = leftAll ? Math.max(Math.ceil(leftAll / nightMax()), ...left.map((r) => Math.ceil(Number(r.n) / sourceMax()))) : 0;
  const total = st?.total_series ?? 0;
  const done = agg?.done ?? 0;
  const state: BackfillStatus['state'] = backfillOff() ? 'off' : st && done >= total ? 'done' : now_.state;
  return {
    on: !backfillOff(),
    seeded: !!st,
    series: { done, total },
    chapters: { moved: agg?.moved ?? 0, kept: agg?.kept ?? 0, total: st?.total_chapters ?? 0 },
    tonight: { night, moved: [...t.values()].reduce((a, n) => a + n, 0), cap: nightMax(), sourceCap: sourceMax() },
    window: { ...w, open: inNight(at, w), nextAt: nextOpen(at, w).toISOString() },
    state,
    why: state === 'done' || state === 'off' ? null : now_.why ?? null,
    waiting: waiting.map((r) => ({
      seriesId: r.series_id, title: r.title, source: getSource(r.source_id)?.name ?? r.source_id, why: r.last_why,
      retryAt: r.retry_after ? new Date(r.retry_after).toISOString() : null,
    })),
    skipped: skipped.map((r) => ({
      seriesId: r.series_id, title: r.title, source: getSource(r.source_id)?.name ?? r.source_id, why: r.last_why, kept: Number(r.kept),
    })),
    undone: agg?.undone ?? 0,
    nightsLeft,
    lastNight: last ? { night: last.night, moved: Number(last.moved) } : null,
  };
}

// ── Undo ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Put the copies they had (an import, or another source's download) back on the chapters one batch moved (an 'endorse' journal row): the main source's copy becomes a kept
 * version again, the @imported version the chapter's file, and the row says what it said before. A chapter changed since (another
 * copy endorsed, fetched again, deleted) is left as it is now. The series is taken out of the backfill for good: an Undo is the
 * owner saying no for that series.
 */
export async function undoEndorse(u: EndorseUndo): Promise<UndoOutcome> {
  await q(`UPDATE endorse_backfill SET state = 'undone', finished_at = now(), retry_after = NULL WHERE series_id = $1`, [u.seriesId]).catch(() => {});
  const s = await one<{ folder: string; deleted_at: Date | null; merged_into: string | null }>(
    'SELECT folder, deleted_at, merged_into FROM lib_series WHERE id = $1', [u.seriesId]);
  if (!s || s.deleted_at || s.merged_into) return { why: 'gone' };
  const { claimDownloadJob, releaseDownloadJobClaim, jobBusy } = await import('../routes/sources.js');
  if (jobBusy(s.folder)) return { why: 'busy' };
  const claim = claimDownloadJob(s.folder, u.seriesId);
  if (!claim) return { why: 'busy' };
  const { keepCurrent, IMPORTED_KEY } = await import('./endorse.js');
  let back = 0;
  const left: Array<{ bookId: string; why: string }> = [];
  try {
    for (const it of u.items ?? []) {
      const b = await one<{ file: string; root: string | null; source_id: string | null; pruned: boolean }>(
        'SELECT file, root, source_id, pruned_at IS NOT NULL AS pruned FROM lib_books WHERE id = $1', [it.bookId]);
      if (!b || b.pruned) { left.push({ bookId: it.bookId, why: 'gone' }); continue; }
      if (b.source_id !== u.source) { left.push({ bookId: it.bookId, why: 'moved' }); continue; }
      // The copy it had: an import (IMPORTED_KEY) or another source's download, kept as a version under its source.
      const was = it.source_id ?? IMPORTED_KEY;
      const v = await one<{ file: string; root: string | null; pages: number | null; scanlator: string | null }>(
        'SELECT file, root, pages, scanlator FROM lib_book_versions WHERE book_id = $1 AND source_id = $2', [it.bookId, was]);
      if (!v) { left.push({ bookId: it.bookId, why: 'file_gone' }); continue; }
      const root = resolve(b.root || DL_ROOT), vroot = resolve(v.root || DL_ROOT);
      const abs = resolve(root, b.file), vabs = resolve(vroot, v.file);
      if (!abs.startsWith(root + '/') || !vabs.startsWith(vroot + '/')) { left.push({ bookId: it.bookId, why: 'file_gone' }); continue; }
      if (!(await stat(vabs).then((x) => x.isFile(), () => false))) { left.push({ bookId: it.bookId, why: 'file_gone' }); continue; }
      // The main's copy is kept as a version (a hard link), then the imported file takes its place.
      await keepCurrent(it.bookId, abs);
      try { await rename(vabs, abs); } catch { left.push({ bookId: it.bookId, why: 'file_gone' }); continue; }
      // mtime 0: the next scan of the folder (below) reads the file again -- its pages, size and fingerprint.
      await q(
        `UPDATE lib_books SET source_id = $9, scanlator = $2, source_chapter_id = $3, missing_pages = $4::int[], lang = $5,
                chapter_name = COALESCE($6, chapter_name), chapter_name_source = $7, pages = $8, mtime = 0, page_dims = NULL, page_dims_version = NULL
          WHERE id = $1`,
        [it.bookId, it.scanlator, it.source_chapter_id, it.missing_pages, it.lang, it.chapter_name, it.chapter_name_source,
          Number(v.pages ?? it.pages) || it.pages || 0, it.source_id ?? null]);
      await q('DELETE FROM lib_book_versions WHERE book_id = $1 AND source_id = $2', [it.bookId, was]);
      back++;
    }
  } finally {
    releaseDownloadJobClaim(claim);
  }
  if (back) {
    const { persistScan } = await import('./library.js');
    void persistScan(s.folder).catch(() => {});
  }
  if (!back && left.length) return { why: left[0].why, detail: { left } };
  return { ok: true, detail: { restored: back, ...(left.length ? { left } : {}) } };
}
