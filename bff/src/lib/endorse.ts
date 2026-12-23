// Which source's copy is a chapter's file -- its ENDORSED copy (lib/bookVersionsRead.ts says what that is).
//
// The rule: the series' main source, for every chapter it lists, unless an admin endorsed another source's copy of that chapter
// (series_chapter_endorse, the version rows' "Endorse this version"). Applied:
//  - to one chapter at once, when an admin endorses a copy (or puts it back to the main source);
//  - to a whole series when its main source changes (lib_series.endorse_pending, set by lib/mainSource.ts) or an admin asks;
//  - to new chapters, by the pass below, so the library does not drift as the updater lands copies from other sources.
// Files that arrived with no source (imports) are left alone unless an admin endorses a copy of that chapter by hand, or switches
// the series' main source by hand (2026-12-21: then the new main's copy replaces them, the imported file kept as a version).
// The rule never puts back a version an admin ignored (lib/versionBlocks.ts) nor a placeholder of SHORT_PAGES pages over a fuller
// file; a hand endorsement (series_chapter_endorse, only ever written by an admin) always stands, also across a switch.
//
// Endorsing re-downloads the chosen source's copy onto the chapter's own row through the refetch job (routes/admin.ts
// refetchChapters) -- the set-aside-and-restore path, so progress stays and a failed download costs nothing. The copy that was
// endorsed is kept beside it as a version first (a hard link, so no bytes are copied), readable and endorsable again.
//
// And which OTHER copies a chapter keeps beside its file (the keep side, at the end of this file; it was lib/versionKeeper.ts
// until audit batch 3, 2026-12-21, so one module decides both): every followed source's copy for a series that keeps them all
// (lib_series.keep_versions), else only its colored edition's. A copy that IS the file (isEndorsedCopy) is never kept twice,
// and when a source's copy becomes the file its kept copy goes (runEndorse's onLanded).
import { copyFile, link, mkdir, rm, stat } from 'node:fs/promises';
import { join, posix, resolve } from 'node:path';
import { q, one } from './db';
import { DL_ROOT } from './library';
import { runtime } from './runtime';
import { busyWith } from './quietGate';
import { versionsFolder, isEndorsedCopy, COLORED_KEY } from './bookVersionsRead';
import { keepVersion, refreshColoredListing, type ListingCache } from './bookVersions';
import { seriesSourcesFor } from './seriesSources';
import { blockedNow, isDisabled } from './sourceHealth';
import { seriesIsMonitored } from './updater';
import { refetchChapters } from './refetch';
import { getSource } from './sources';

type Log = { info: (m: string) => void; warn: (m: string) => void };

/** The version key a file with no source (an import) is kept under when another copy is endorsed over it. */
export const IMPORTED_KEY = '@imported';
/** How many chapters one endorse job takes; a long series is several passes. */
const JOB_MAX = 100;

export interface EndorseStep { bookId: string; number: number; source: string; sourceId: string; from: string | null }

interface ListingCopy { source: string; sourceId: string; pages?: number | null; publishedAt?: string | null; scanlator?: string | null }

/**
 * Why a chapter keeps a copy other than the main source's (endorseReview): an admin endorsed another by hand; the main source's
 * version is one an admin ignored (lib/versionBlocks.ts); it is a known-bad short chapter (its source lists SHORT_PAGES pages or
 * fewer, and the file here holds more); or the main source does not have the chapter at all.
 */
export interface EndorseKept { byHand: number; blocked: number; short: number; missing: number }

/** At or below this many listed pages a copy is a placeholder, not a chapter: Health's "Suspiciously short" (1 to 2) and the row's amber. */
export const SHORT_PAGES = 2;

export interface EndorseOpts {
  /** Only these chapters (and then imports count: the admin named them). */
  numbers?: number[];
  /** Only chapters added after this moment (the pass's new chapters). */
  since?: Date;
  /**
   * Replace imports too (2026-12-21): a main-source switch makes the new main's copy EVERY chapter's file where it has the chapter,
   * an imported file included -- the owner switched Frieren to MangaDot and 152 imported chapters stayed as they were. The
   * imported file is kept beside it as a version (IMPORTED_KEY), so nothing is lost.
   */
  imports?: boolean;
  /** Plan as though this were the main source (the switch's notice, read before the switch moves the listing). */
  main?: string | null;
}

/**
 * The chapters whose file is not the copy the rule endorses, each with the copy to put there, and how many chapters keep another
 * copy and why. A hand endorsement (series_chapter_endorse: only ever written by an admin's hand) always stands.
 */
export async function endorseReview(seriesId: string, o: EndorseOpts = {}): Promise<{ steps: EndorseStep[]; kept: EndorseKept; unlisted: number }> {
  const kept: EndorseKept = { byHand: 0, blocked: 0, short: 0, missing: 0 };
  const none = { steps: [], kept, unlisted: 0 };
  const s = await one<{ source_id: string | null }>('SELECT source_id FROM lib_series WHERE id = $1 AND deleted_at IS NULL', [seriesId]).catch(() => null);
  if (!s) return none;
  const main = o.main !== undefined ? o.main : s.source_id;
  const manual = new Map((await q<{ number: number; source_id: string }>(
    'SELECT number::float8 AS number, source_id FROM series_chapter_endorse WHERE series_id = $1', [seriesId])).map((r) => [Number(r.number), r.source_id]));
  if (!main && !manual.size) return none;
  const books = await q<{ id: string; number: number; source_id: string | null; pages: number | null }>(
    `SELECT id, number::float8 AS number, source_id, pages FROM lib_books
      WHERE series_id = $1 AND pruned_at IS NULL AND number_end IS NULL
        ${o.numbers ? 'AND number = ANY($2::real[])' : o.since ? 'AND created_at > $2' : ''}
      ORDER BY number`, o.numbers ? [seriesId, o.numbers] : o.since ? [seriesId, o.since] : [seriesId]);
  if (!books.length) return none;
  const listing = new Map((await q<{ number: number; source_id: string; chosen: { sourceId?: string } | null; copies: ListingCopy[] | null }>(
    'SELECT number::float8 AS number, source_id, chosen, copies FROM series_listing WHERE series_id = $1 AND number = ANY($2::real[])',
    [seriesId, books.map((b) => b.number)])).map((r) => [Number(r.number), r]));
  // The versions an admin ignored: never put back on a chapter by the rule. Imported lazily (versionBlocks reaches the journal).
  const { activeBlocks, sameVersion } = await import('./versionBlocks.js');
  const blocks = await activeBlocks(seriesId).catch(() => []);
  const blocked = (n: number, c: ListingCopy) => blocks.some((b) => sameVersion(b, {
    number: n, source: c.source, sourceId: c.sourceId, publishedAt: c.publishedAt ?? null, scanlator: c.scanlator ?? null, pages: c.pages ?? null,
  }) === 'same');
  const steps: EndorseStep[] = [];
  let unlisted = 0;
  for (const b of books) {
    const n = Number(b.number);
    const hand = manual.get(n);
    const want = hand ?? main;
    if (!want) continue;
    if (hand && main && hand !== main) kept.byHand++;
    if (isEndorsedCopy(b.source_id, want)) continue;
    // An import is nobody's copy: replaced only when an admin names the chapter, endorsed a copy of it by hand, or switched the main.
    if (!b.source_id && !o.numbers && !o.imports && !hand) continue;
    const l = listing.get(n);
    if (!l) unlisted++;
    // Only a copy that can be downloaded page by page (2026-12-23, the backfill's stuck series): not MangaDex's external link
    // (pages 0: Hunter x Hunter 417-420 are MangaPlus links, "0 pages" on every try), and nothing from a source with no pages at
    // all (the Comics source: an issue is a whole archive its engine finds, lib/comics/source.ts). Either is a chapter the source
    // cannot give, the same as one it lacks. Reintroduce by dropping the filter: "an external link or a whole-issue source is not
    // planned" in endorseReview.int.test.ts plans them.
    let copies = (l?.copies ?? []).filter((c) => c.source === want && downloadable(c));
    if (!copies.length) { if (!hand) kept.missing++; continue; }
    if (!hand) {
      copies = copies.filter((c) => !blocked(n, c));
      if (!copies.length) { kept.blocked++; continue; }
      // A placeholder the source posted before the real chapter (Frieren 148): not put over a file that holds more.
      // Not when the admin named the chapter: then the hand decides.
      const pages = (c: ListingCopy) => Number(c.pages) || 0;
      if (!o.numbers && copies.every((c) => pages(c) > 0 && pages(c) <= SHORT_PAGES && pages(c) < (Number(b.pages) || Infinity))) { kept.short++; continue; }
    }
    const copy = copies.find((c) => l?.source_id === want && c.sourceId === l?.chosen?.sourceId) ?? copies[0];
    steps.push({ bookId: b.id, number: n, source: want, sourceId: copy.sourceId, from: b.source_id });
  }
  return { steps, kept, unlisted };
}

/** Whether a listed copy can be fetched page by page: not an external link (pages 0), not from a whole-issue source. */
export function downloadable(c: { source: string; pages?: number | null }): boolean {
  if (c.pages === 0) return false;
  return !getSource(c.source)?.wholeIssue;
}

/** The steps of endorseReview alone. */
export async function endorsePlan(seriesId: string, o: EndorseOpts = {}): Promise<EndorseStep[]> {
  return (await endorseReview(seriesId, o)).steps;
}

/** Remove one kept copy: its file (only ever inside a `.versions` folder) and its row. */
export async function dropVersion(bookId: string, sourceId: string): Promise<boolean> {
  const v = await one<{ file: string; root: string }>('SELECT file, root FROM lib_book_versions WHERE book_id = $1 AND source_id = $2', [bookId, sourceId]);
  if (!v) return false;
  const abs = resolve(v.root || DL_ROOT, v.file);
  if (abs.startsWith(resolve(v.root || DL_ROOT) + '/') && v.file.split('/').includes('.versions')) await rm(abs, { force: true }).catch(() => {});
  await q('DELETE FROM lib_book_versions WHERE book_id = $1 AND source_id = $2', [bookId, sourceId]);
  return true;
}

/** Keep the file a chapter has now as a version under its source (or IMPORTED_KEY), before another copy is endorsed over it. */
export async function keepCurrent(bookId: string, abs: string): Promise<void> {
  const b = await one<{ source_id: string | null; scanlator: string | null; pages: number; file: string; folder: string }>(
    `SELECT b.source_id, b.scanlator, b.pages, b.file, s.folder FROM lib_books b JOIN lib_series s ON s.id = b.series_id WHERE b.id = $1`, [bookId]);
  if (!b) return;
  const key = b.source_id ?? IMPORTED_KEY;
  if (await one('SELECT 1 FROM lib_book_versions WHERE book_id = $1 AND source_id = $2', [bookId, key])) return;
  const st = await stat(abs).catch(() => null);
  if (!st?.isFile()) return;
  const rel = posix.join(versionsFolder(b.folder, key), posix.basename(b.file));
  const dest = join(DL_ROOT, rel);
  await mkdir(join(dest, '..'), { recursive: true });
  await rm(dest, { force: true });
  // A hard link: the refetch renames the original aside and deletes it once the new copy lands, and the link keeps the bytes.
  await link(abs, dest).catch(() => copyFile(abs, dest));
  await q(
    `INSERT INTO lib_book_versions (book_id, source_id, file, root, pages, scanlator, size) VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (book_id, source_id) DO NOTHING`,
    [bookId, key, rel, DL_ROOT, b.pages, b.scanlator, st.size]);
}

export type EndorseRun = { started: number; skipped: Array<{ id: string; reason: string }>; busy?: boolean };

/** Put the planned copies on their chapters' rows (one refetch job), keeping each current file as a version first. */
export async function runEndorse(
  seriesId: string, steps: EndorseStep[], by: string | null,
  extra: { onLanded?: (bookId: string) => Promise<void>; onFailed?: (bookId: string) => void; refresh?: boolean } = {},
): Promise<EndorseRun> {
  const take = steps.slice(0, JOB_MAX);
  if (!take.length) return { started: 0, skipped: [] };
  const target = new Map(take.map((t) => [t.bookId, t.source]));
  const r = await refetchChapters(seriesId, { picks: take.map((t) => ({ bookId: t.bookId, source: t.source, sourceId: t.sourceId })) }, {
    by,
    // false: the listing is not read again first (the backfill reads it once a night per series, not once per batch).
    ...(extra.refresh === false ? { refresh: false } : {}),
    beforeSetAside: async (rows) => { for (const row of rows) await keepCurrent(row.id, row.abs).catch(() => {}); },
    // The source just endorsed may have had a kept copy of this chapter: it IS the endorsed file now, so the kept one goes.
    onLanded: async (bookId) => {
      const src = target.get(bookId);
      if (src) await dropVersion(bookId, src).catch(() => false);
      if (extra.onLanded) await extra.onLanded(bookId).catch(() => {});
    },
    // The refetch job runs detached, so `skipped` only covers what was refused up front. A chapter that fails LATER lands here, and
    // gets the same one-day back-off; without it the 2-minute pending pass redid it forever (set aside, tombstoned, downloaded again).
    onFailed: (bookId) => {
      const src = target.get(bookId);
      if (src) failedAt.set(`${bookId}|${src}`, Date.now());
      // The older series' backfill counts its batch's chapters as they settle (lib/endorseBackfill.ts).
      if (extra.onFailed) { try { extra.onFailed(bookId); } catch { /* the caller's count only */ } }
    },
  });
  if (r.code === 200) return { started: r.body.total ?? take.length, skipped: r.body.skipped ?? [] };
  return { started: 0, skipped: r.body?.skipped ?? [], busy: r.body?.error === 'busy' };
}

/** An admin's endorsement of one chapter's copy (null: the main source's again), applied at once. */
export async function endorseChapter(
  seriesId: string, number: number, sourceId: string | null, by: string | null, extra: { onLanded?: (bookId: string) => Promise<void> } = {},
): Promise<EndorseRun & { already?: boolean }> {
  if (sourceId) {
    await q(`INSERT INTO series_chapter_endorse (series_id, number, source_id, set_by) VALUES ($1, $2, $3, $4)
             ON CONFLICT (series_id, number) DO UPDATE SET source_id = EXCLUDED.source_id, set_by = EXCLUDED.set_by, set_at = now()`,
      [seriesId, number, sourceId, by]);
  } else {
    await q('DELETE FROM series_chapter_endorse WHERE series_id = $1 AND number = $2', [seriesId, number]);
  }
  const plan = await endorsePlan(seriesId, { numbers: [number] });
  if (!plan.length) return { started: 0, skipped: [], already: true };
  return runEndorse(seriesId, plan, by, extra);
}

/** Chapters whose endorse failed recently are left alone for a day, so a copy that will not download is not asked for every pass. */
const failedAt = new Map<string, number>();
const RETRY_MS = 24 * 3600_000;

/** The scheduler's pending pass, once scheduleEndorser has run: kickEndorser calls it. */
let pendingNow: (() => Promise<void>) | null = null;

/**
 * Start a main-source switch's endorse NOW rather than at the next pass (2026-11-20: Tim switched Chainsaw Man's main source and saw
 * nothing change -- the first pass was up to 30 minutes away). A no-op until the scheduler is running; a pass already in flight
 * simply makes this one find the series busy, and the next tick takes it.
 */
export function kickEndorser(): void {
  if (pendingNow) setTimeout(() => { void pendingNow?.(); }, 1500).unref?.();
}

/**
 * Two passes. Every 2 minutes: the series whose main source changed (endorse_pending), one job (JOB_MAX chapters) at a time until
 * done -- a series busy with the previous job is a 409 and waits for the next tick, so the jobs follow each other closely without
 * overlapping. Every 30 minutes: the chapters added in the last three days across the library. Idle when everything already matches.
 */
export function scheduleEndorser(log: Log, delayMs = 12 * 60_000, everyMs = 30 * 60_000, pendingEveryMs = 2 * 60_000): void {
  const fresh = (steps: EndorseStep[]) => {
    // The map only ever needs the entries still inside the back-off window.
    const cutoff = Date.now() - RETRY_MS;
    for (const [k, t] of failedAt) if (t < cutoff) failedAt.delete(k);
    return freshOf(steps);
  };
  const freshOf = (steps: EndorseStep[]) => steps.filter((t) => (failedAt.get(`${t.bookId}|${t.source}`) ?? 0) < Date.now() - RETRY_MS);
  const run = async (id: string, steps: EndorseStep[]) => {
    const r = await runEndorse(id, steps, null);
    for (const sk of r.skipped) { const t = steps.find((x) => x.bookId === sk.id); if (t) failedAt.set(`${t.bookId}|${t.source}`, Date.now()); }
    if (r.started) log.info(`endorse: ${id}: putting the endorsed copy on ${r.started} chapter${r.started === 1 ? '' : 's'}`);
    else if (r.busy) log.info(`endorse: ${id}: a download for the series is running; next pass`);
    return r;
  };
  let pendingBusy = false;
  const pending = async () => {
    if (pendingBusy) return;
    pendingBusy = true;
    try {
      for (const { id, recent, imports } of await q<{ id: string; recent: boolean; imports: boolean }>(
        `SELECT id, COALESCE(endorse_pending_at > now() - interval '30 minutes', false) AS recent, endorse_imports AS imports
           FROM lib_series WHERE endorse_pending AND deleted_at IS NULL`)) {
        if (runtime.stopping) break;
        // A switch made by hand replaces imports too (EndorseOpts.imports, lib/mainSource.ts).
        const review = await endorseReview(id, { imports });
        const steps = fresh(review.steps);
        if (!steps.length) {
          // A switch that dropped the old main took its listing rows with it, and the refresh that lists the chapters again
          // through the new main takes a while: chapters with no listing row wait for it (half an hour at most) instead of
          // the flag being cleared with nothing done.
          if (review.unlisted && recent) continue;
          await q('UPDATE lib_series SET endorse_pending = false, endorse_imports = false WHERE id = $1', [id]);
          continue;
        }
        await run(id, steps);
      }
    } catch (e) { log.warn(`endorse: ${(e as Error)?.message || e}`); }
    finally { pendingBusy = false; }
  };
  pendingNow = pending;
  const pendingTick = async () => { await pending(); setTimeout(pendingTick, pendingEveryMs).unref?.(); };
  const tick = async () => {
    try {
      const since = new Date(Date.now() - 3 * 24 * 3600_000);
      for (const { id } of await q<{ id: string }>(
        `SELECT DISTINCT b.series_id AS id FROM lib_books b WHERE b.created_at > $1 AND b.pruned_at IS NULL`, [since])) {
        // The library-wide pass gives way to the backup, a repair or a full sweep (lib/quietGate.ts): the next tick goes on.
        if (runtime.stopping || busyWith()) break;
        const steps = fresh(await endorsePlan(id, { since }));
        if (steps.length) await run(id, steps);
      }
    } catch (e) { log.warn(`endorse: ${(e as Error)?.message || e}`); }
    setTimeout(tick, everyMs).unref?.();
  };
  // A switch left pending across a restart is picked up within a minute; the library-wide sweep keeps its long start delay.
  setTimeout(pendingTick, Math.min(delayMs, 60_000)).unref?.();
  setTimeout(tick, delayMs).unref?.();
}

// ---- The keep side: every source's copy of a chapter, for the series that asked (lib_series.keep_versions, the admin's switch) ----
//
// One pass over such a series: every chapter the library holds, against every source the series follows, fetches the copies
// not kept yet -- the source the endorsed copy came from is skipped (it IS the endorsed file). The downloader's own gates pace
// each source, so a pass is as polite as any download; a pass also stops after `budget` fetches, so a long series is a few
// passes, not one afternoon of requests. A source that does not list a chapter, or fails, is skipped and tried at the next
// pass. Never throws.

const running = new Set<string>();

export const keepingNow = (seriesId: string): boolean => running.has(seriesId);

export async function keepAllVersions(seriesId: string, log: Log, budget = 25): Promise<{ kept: number; failed: number; left: boolean }> {
  if (running.has(seriesId)) return { kept: 0, failed: 0, left: false };
  running.add(seriesId);
  let kept = 0, failed = 0, left = false;
  try {
    const flags = await one<{ keep_versions: boolean; colored_source: string | null; colored_ref_source: string | null }>(
      'SELECT keep_versions, colored_source, colored_ref_source FROM lib_series WHERE id = $1', [seriesId]);
    // Every followed source's copy for a series that keeps them all; otherwise only a followed colored source's. A colored edition that is
    // its own title on a source (lib_series.colored_ref_*) is a target of its own, under the reserved key, whatever the series follows.
    const targets: string[] = (await seriesSourcesFor(seriesId))
      .filter((s) => s.registered && (flags?.keep_versions || s.sourceId === flags?.colored_source)).map((s) => s.sourceId);
    if (flags?.colored_source === COLORED_KEY && flags.colored_ref_source) targets.push(COLORED_KEY);
    if (!targets.length) return { kept, failed, left };
    // The sweep's own gates: a series nobody monitors is left alone, and a source that is switched off or resting is not asked.
    if (!(await seriesIsMonitored(seriesId))) return { kept, failed, left };
    for (let i = targets.length - 1; i >= 0; i--) {
      const t = targets[i];
      if (t === COLORED_KEY) continue;
      if (await isDisabled(t).catch(() => false) || await blockedNow(t).catch(() => null)) targets.splice(i, 1);
    }
    if (!targets.length) return { kept, failed, left: true };
    const listings: ListingCache = new Map();
    const books = await q<{ number: number; source_id: string | null }>(
      `SELECT number::float8 AS number, source_id FROM lib_books WHERE series_id = $1 AND pruned_at IS NULL ORDER BY number`, [seriesId]);
    const have = new Set((await q<{ number: number; source_id: string }>(
      `SELECT b.number::float8 AS number, v.source_id FROM lib_book_versions v JOIN lib_books b ON b.id = v.book_id WHERE b.series_id = $1`, [seriesId]))
      .map((r) => `${r.number}|${r.source_id}`));
    const failedOnce = new Set<string>();
    for (const b of books) {
      for (const target of targets) {
        if (runtime.stopping) return { kept, failed, left: true };
        const key = `${b.number}|${target}`;
        if (isEndorsedCopy(b.source_id, target) || have.has(key) || failedOnce.has(target + '|' + b.number)) continue;
        if (kept + failed >= budget) { left = true; return { kept, failed, left }; }
        try {
          const r = await keepVersion(seriesId, b.number, target, listings);
          if (r === 'kept') kept++;
        } catch (e) {
          failed++;
          failedOnce.add(target + '|' + b.number);
          log.warn(`versions: ${seriesId} ch ${b.number} from ${target}: ${(e as Error)?.message || e}`);
        }
      }
    }
    return { kept, failed, left };
  } catch (e) {
    log.warn(`versions: ${seriesId}: ${(e as Error)?.message || e}`);
    return { kept, failed, left };
  } finally {
    running.delete(seriesId);
  }
}

/** Every 30 minutes, one pass over each series that keeps every copy or has a colored edition. Idle for a server with none. */
export function scheduleVersionKeeper(log: Log, delayMs = 10 * 60_000, everyMs = 30 * 60_000): void {
  const tick = async () => {
    if (!runtime.stopping) {
      const ids = await q<{ id: string }>('SELECT id FROM lib_series WHERE keep_versions OR colored_source IS NOT NULL').catch(() => []);
      // A colored edition's own chapter list, read again every six hours (lib/bookVersions.ts refreshColoredListing).
      for (const { id } of await q<{ id: string }>(
        `SELECT id FROM lib_series WHERE colored_source = '@colored' AND (colored_ref_listed_at IS NULL OR colored_ref_listed_at < now() - interval '6 hours')`).catch(() => [])) {
        if (runtime.stopping || busyWith()) break;
        await refreshColoredListing(id).catch(() => null);
      }
      for (const { id } of ids) {
        // Gives way to the backup, a repair or a full sweep (lib/quietGate.ts); the next half-hour tick goes on.
        if (runtime.stopping || busyWith()) break;
        const r = await keepAllVersions(id, log);
        if (r.kept) log.info(`versions: ${id}: kept ${r.kept} more cop${r.kept === 1 ? 'y' : 'ies'}${r.left ? ', more to come' : ''}`);
      }
    }
    setTimeout(tick, everyMs).unref?.();
  };
  setTimeout(tick, delayMs).unref?.();
}
