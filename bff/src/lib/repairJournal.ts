/**
 * The undo journal (2026-12-14, fork): what a Fix everything run -- or an approved repair proposal -- changed, with what it
 * takes to put each change back, so "Undo this run" can.
 *
 * WHY
 *   The owner asked for automatic fixing to be safe: the unattended nightly does the reversible fixes itself and only
 *   PROPOSES the rest (lib/repairProposals.ts), and every run gets an "Undo this run" that reverses what it did -- a Fix
 *   everything pressed by hand still acts at once, but must be undoable too. Before this, merges, deletes and renumbers
 *   could not be undone at all (the dialog said so), and a main-source switch or a source turned off could only be put
 *   back by hand, one series at a time, from the audit log.
 *
 * WHAT IS JOURNALED (one row each, `kind`), and how it is put back (undoEntry):
 *   switch      a series' main source switched (lib/mainSource.ts): its old main followed again and switched back to; the
 *               new one stays a follower. A language the switch pinned is unpinned.
 *   source_off  a source turned off (lib/retireSource.ts `off`): turned on again, and the follows it dropped come back.
 *   link        two series linked as language editions: unlinked (lib/editions.ts unlinkEdition).
 *   install     an extension a run installed and kept: removed again, unless a series still reads it as its main source.
 *   delete      chapter files deleted (libraryAdmin.ts deleteChapterFiles): the files were MOVED into the download folder's
 *               .uchiyomi-undo/<run>/ instead of unlinked (moveAside); they go back, and the rows are live again.
 *   merge       two series merged (libraryAdmin.ts mergeSeries): split again (unmergeSeries) -- the absorbed row back, its
 *               chapters, favourites, ratings, collections, subscriptions, trackers, marks and history moved back, the
 *               chapter copies the merge kept once put back from .uchiyomi-undo/.
 *   renumber    a series renumbered (numbering.ts): its files renamed back and its rows restored (revertRenumber).
 *   keep_once   Keep one of each pressed on Health (heldTwice.ts): the copies it took off the list back, their files from
 *               .uchiyomi-undo/ (libraryAdmin.ts undoKeepOnce).
 *   delete_series  a series deleted from the library (2026-12-16, lib/deleteFromLibrary.ts, One by one's Delete from
 *               library): every row the library held about it put back from the snapshot, its files from .uchiyomi-undo/.
 *   ignore_version  a chapter version an admin ignored (2026-12-16, lib/versionBlocks.ts): its block lifted. The file went
 *               by the `delete` row journaled just before it, which the same Undo puts back.
 *   A merge, a delete or a Keep one of each pressed on ONE Health card is journaled too (2026-12-14, lib/handUndo.ts),
 *   under a small run of its own (repair_runs kind `hand:<action>`), so Recent repairs lists it with its Undo.
 *   What is NOT journaled, and why: chapters fetched, failures reset, short chapters re-downloaded, names, reading
 *   directions, Tests, cleared cooldowns and solver resets -- each only adds or repairs, and "undoing" a download would be
 *   deleting a chapter someone may already be reading. An extension a run installed and removed again leaves nothing.
 *
 * THE RULES
 *   - Newest first: a run that turned a source off after moving its series away is undone by turning it on first, then
 *     switching each series back. Each row is undone at most once (`state`), and a row that cannot be undone any more --
 *     the series was changed by hand since, the file was fetched again -- says why (`failed`, result.why) and the rest go
 *     on: never something other than what was done.
 *   - UNDO_DAYS: undo is offered for two weeks. Then the set-aside files are deleted (purgeUndo) and the row is `expired`.
 *   - What was undone is not done again by itself for UNDONE_QUIET_DAYS: the nightly does not propose it, and a run does
 *     not merge, delete or renumber it again (undoneLately, by `target_key`, the proposal dedupe key of the same change).
 */
import { mkdir, rename, copyFile, rm, stat, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { q, one } from './db';
import { DL_ROOT } from './library';
import { containedPath } from './fsGuard';
import { saidOf, type Part, type Said } from './said';
import { targetKey, type ProposalTargets } from './repairProposals';

export type JournalKind = 'switch' | 'source_off' | 'link' | 'install' | 'delete' | 'merge' | 'renumber' | 'keep_once' | 'delete_series' | 'ignore_version' | 'endorse';
export const JOURNAL_KINDS: readonly JournalKind[] = ['switch', 'source_off', 'link', 'install', 'delete', 'merge', 'renumber', 'keep_once', 'delete_series', 'ignore_version', 'endorse'];
export type JournalState = 'done' | 'undone' | 'failed' | 'expired';

/** Who a change is journaled under: the run that made it, and the proposal an admin approved (null: the run itself). */
export interface JournalCtx { runId: string | null; proposalId?: string | null }

/** How long a change can be undone; its set-aside files are kept as long. */
export const UNDO_DAYS = 14;
/** How long an undone change is not done or proposed again by itself. */
export const UNDONE_QUIET_DAYS = 30;
/** The folder under the download root that set-aside files wait in. Starts with a dot: the scanner skips it (SKIP_DIR). */
export const UNDO_DIR = '.uchiyomi-undo';

export interface JournalRow {
  id: string;
  run_id: string | null;
  proposal_id: string | null;
  at: Date;
  kind: JournalKind;
  target_key: string | null;
  series_ids: string[];
  said: Said | null;
  undo: Record<string, unknown>;
  state: JournalState;
  undone_at: Date | null;
  result: Record<string, unknown> | null;
}

/**
 * Journal one change. Best effort, as the audit log is: a change whose row could not be written still stands (and says
 * so in the server log), it just cannot be undone from here.
 */
export async function record(
  ctx: JournalCtx | null | undefined, kind: JournalKind, undo: Record<string, unknown>,
  o: { seriesIds?: string[]; said?: Part; targets?: ProposalTargets } = {},
): Promise<void> {
  if (!ctx || (!ctx.runId && !ctx.proposalId)) return;
  await q(
    `INSERT INTO repair_journal (run_id, proposal_id, kind, target_key, series_ids, said, undo)
     VALUES ($1::uuid, $2::uuid, $3, $4, $5::text[], $6::jsonb, $7::jsonb)`,
    [ctx.runId ?? null, ctx.proposalId ?? null, kind, o.targets ? targetKey(o.targets) : null, o.seriesIds ?? [],
      o.said ? JSON.stringify(saidOf(o.said)) : null, JSON.stringify(undo)],
  ).catch((e) => console.warn(`[journal] could not journal a ${kind}: ${(e as Error)?.message || e}`));
}

const COLS = `id::text AS id, run_id::text AS run_id, proposal_id::text AS proposal_id, at, kind, target_key, series_ids, said, undo,
              state, undone_at, result`;

/** A run's own changes (not those of the proposals it left), oldest first. */
export async function runJournal(runId: string): Promise<JournalRow[]> {
  if (!/^[0-9a-f-]{36}$/i.test(runId)) return [];
  return q<JournalRow>(`SELECT ${COLS} FROM repair_journal WHERE run_id = $1::uuid AND proposal_id IS NULL ORDER BY repair_journal.id`, [runId]);
}

/** What approving one proposal changed, oldest first. */
export async function proposalJournal(proposalId: string): Promise<JournalRow[]> {
  if (!/^[0-9a-f-]{36}$/i.test(proposalId)) return [];
  return q<JournalRow>(`SELECT ${COLS} FROM repair_journal WHERE proposal_id = $1::uuid ORDER BY repair_journal.id`, [proposalId]);
}

/** How many changes each of these runs (or proposals) still has to undo, and how many it had: for the run lists. */
export async function undoCounts(ids: string[], by: 'run' | 'proposal' = 'run'): Promise<Map<string, { done: number; undone: number; total: number }>> {
  const ok = ids.filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  if (!ok.length) return new Map();
  const col = by === 'run' ? 'run_id' : 'proposal_id';
  const rows = await q<{ id: string; done: number; undone: number; total: number }>(
    `SELECT ${col}::text AS id, count(*) FILTER (WHERE state = 'done')::int AS done, count(*) FILTER (WHERE state = 'undone')::int AS undone,
            count(*)::int AS total
       FROM repair_journal WHERE ${col} = ANY($1::uuid[]) ${by === 'run' ? 'AND proposal_id IS NULL' : ''} GROUP BY ${col}`, [ok]).catch(() => []);
  return new Map(rows.map((r) => [r.id, { done: Number(r.done), undone: Number(r.undone), total: Number(r.total) }]));
}

/** Mark a row undone (or failed, with why): once -- of two presses, one undoes. False when it was no longer `done`. */
export async function settleEntry(id: string, state: 'undone' | 'failed', userId: string | null, result: Record<string, unknown>): Promise<boolean> {
  const r = await q(
    `UPDATE repair_journal SET state = $2, undone_at = now(), undone_by = (SELECT u.id FROM users u WHERE u.id::text = $3), result = $4::jsonb
      WHERE id = $1::bigint AND state = 'done' RETURNING id`, [id, state, userId ?? '', JSON.stringify(result)]);
  return r.length > 0;
}

/**
 * An undone change of this kind and targets, within UNDONE_QUIET_DAYS: a person said no to it, so it is not done or
 * proposed again by itself for a while.
 */
export async function undoneLately(kind: JournalKind, targets: ProposalTargets): Promise<boolean> {
  const r = await one<{ n: number }>(
    `SELECT count(*)::int AS n FROM repair_journal WHERE kind = $1 AND target_key = $2 AND state = 'undone'
        AND undone_at > now() - ($3 || ' days')::interval`, [kind, targetKey(targets), String(UNDONE_QUIET_DAYS)]).catch(() => null);
  return (r?.n ?? 0) > 0;
}

/**
 * The series whose switch off `from` was undone within UNDONE_QUIET_DAYS: a Replace of `from` leaves them on it (a person
 * moved them back), whichever source it would move them to.
 */
export async function undoneSwitchSeries(from: string): Promise<Set<string>> {
  const rows = await q<{ id: string }>(
    `SELECT DISTINCT undo->>'seriesId' AS id FROM repair_journal WHERE kind = 'switch' AND state = 'undone' AND undo->>'from' = $1
        AND undone_at > now() - ($2 || ' days')::interval`, [from, String(UNDONE_QUIET_DAYS)]).catch(() => []);
  return new Set(rows.map((r) => r.id).filter(Boolean));
}

// ── set-aside files ────────────────────────────────────────────────────────────────────────────────────────────────

/** The bucket a change's files wait in: its run, else its proposal. */
export const bucketOf = (ctx: JournalCtx): string => (ctx.runId ?? ctx.proposalId ?? 'manual').replace(/[^0-9a-zA-Z-]/g, '');

const exists = (p: string) => stat(p).then(() => true, () => false);

/**
 * Move a file of the download folder into .uchiyomi-undo/<bucket>/, keeping its path under it: what a journaled delete
 * does in place of unlinking it. The set-aside path, relative to the download root; null when the file could not be moved
 * (nothing was changed then). A file already set aside at that path keeps its place: the new one gets a `.N` suffix.
 */
export async function moveAside(rel: string, bucket: string): Promise<string | null> {
  const abs = containedPath(DL_ROOT, rel);
  if (!abs) return null;
  let asideRel = `${UNDO_DIR}/${bucket}/${rel}`;
  let asideAbs = containedPath(DL_ROOT, asideRel);
  for (let n = 2; asideAbs && await exists(asideAbs) && n < 100; n++) {
    asideRel = `${UNDO_DIR}/${bucket}/${rel}.${n}`;
    asideAbs = containedPath(DL_ROOT, asideRel);
  }
  if (!asideAbs) return null;
  try {
    await mkdir(dirname(asideAbs), { recursive: true });
    try { await rename(abs, asideAbs); }
    catch (e) {
      // Another disk under the same share (a union filesystem): copied, then the original removed.
      if ((e as NodeJS.ErrnoException)?.code !== 'EXDEV') throw e;
      await copyFile(abs, asideAbs);
      await rm(abs, { force: true });
    }
    return asideRel;
  } catch (e) {
    console.warn(`[journal] could not set ${rel} aside: ${(e as Error)?.message || e}`);
    return null;
  }
}

/** Put a set-aside file back where it was. `occupied`: something is at its place now (left as it is). */
export async function putBack(asideRel: string, rel: string): Promise<'ok' | 'gone' | 'occupied' | 'outside'> {
  const from = containedPath(DL_ROOT, asideRel);
  const to = containedPath(DL_ROOT, rel);
  if (!from || !to || !asideRel.startsWith(`${UNDO_DIR}/`)) return 'outside';
  if (!(await exists(from))) return 'gone';
  if (await exists(to)) return 'occupied';
  await mkdir(dirname(to), { recursive: true });
  try { await rename(from, to); }
  catch (e) {
    if ((e as NodeJS.ErrnoException)?.code !== 'EXDEV') throw e;
    await copyFile(from, to);
    await rm(from, { force: true });
  }
  return 'ok';
}

/**
 * Past UNDO_DAYS: every change still `done` is `expired` (no longer offered), and the set-aside folders of buckets with
 * nothing left to undo are deleted. Run at the start of every Fix everything and by the nightly tick. What it removed.
 */
export async function purgeUndo(): Promise<{ expired: number; folders: number }> {
  const gone = await q<{ id: string }>(
    `UPDATE repair_journal SET state = 'expired', result = '{"why":"expired"}'::jsonb
      WHERE state = 'done' AND at < now() - ($1 || ' days')::interval RETURNING id`, [String(UNDO_DAYS)]).catch(() => []);
  const base = containedPath(DL_ROOT, UNDO_DIR);
  let folders = 0;
  if (!base) return { expired: gone.length, folders };
  const names = await readdir(base).catch(() => [] as string[]);
  if (!names.length) return { expired: gone.length, folders };
  const live = new Set((await q<{ b: string }>(
    `SELECT DISTINCT COALESCE(run_id, proposal_id)::text AS b FROM repair_journal WHERE state = 'done'`).catch(() => null) ?? [])
    .map((r) => r.b));
  for (const n of names) {
    if (live.has(n)) continue;
    // A bucket nothing can undo any more -- expired, undone (its files went back), or failed -- is let go.
    await rm(join(base, n), { recursive: true, force: true }).catch(() => {});
    folders++;
  }
  return { expired: gone.length, folders };
}

// ── putting each kind back ─────────────────────────────────────────────────────────────────────────────────────────

/** An undo's answer: done, or why not (a code the web words: web/lib/undo.ts). */
export type UndoOutcome = { ok: true; detail?: Record<string, unknown> } | { why: string; detail?: Record<string, unknown> };

/**
 * Put one journaled change back. Never throws for a situation that moved: it says why. `userId`: the admin undoing it.
 */
export async function undoEntry(row: JournalRow, userId: string | null): Promise<UndoOutcome> {
  const u = row.undo as any;
  switch (row.kind) {
    case 'switch': return undoSwitch(u, userId);
    case 'source_off': return undoSourceOff(u);
    case 'link': return undoLink(u);
    case 'install': return undoInstall(u, userId);
    case 'delete': return undoDelete(u);
    case 'merge': {
      const { unmergeSeries } = await import('./libraryAdmin.js');
      return unmergeSeries(u, userId);
    }
    case 'renumber': {
      const { revertRenumber } = await import('./numbering.js');
      return revertRenumber(u);
    }
    case 'keep_once': {
      const { undoKeepOnce } = await import('./libraryAdmin.js');
      return undoKeepOnce(u, userId);
    }
    case 'delete_series': {
      const { undoDeleteSeries } = await import('./deleteFromLibrary.js');
      return undoDeleteSeries(u);
    }
    case 'ignore_version': {
      const { undoIgnoreVersion } = await import('./versionBlocks.js');
      return undoIgnoreVersion(u);
    }
    // 2026-12-21: the older series' backfill moved imported chapters onto the main source (lib/endorseBackfill.ts).
    case 'endorse': {
      const { undoEndorse } = await import('./endorseBackfill.js');
      return undoEndorse(u);
    }
    default: return { why: 'unknown_kind' };
  }
}

/** What a switch's journal row holds (lib/mainSource.ts). */
export interface SwitchUndo {
  seriesId: string; title?: string; from: string | null; fromRef: string | null; to: string; toRef: string;
  langPinned?: string; fromName?: string; toName?: string;
}

async function undoSwitch(u: SwitchUndo, userId: string | null): Promise<UndoOutcome> {
  const s = await one<{ source_id: string | null; lang: string | null; title: string; deleted_at: Date | null; merged_into: string | null }>(
    'SELECT source_id, lang, title, deleted_at, merged_into FROM lib_series WHERE id = $1', [u.seriesId]);
  if (!s || s.deleted_at || s.merged_into) return { why: 'gone' };
  if (s.source_id !== u.to) return { why: 'moved' };
  if (!u.from || !u.fromRef) {
    // It had no main source: it goes back to none, keeping the new one as a source it follows.
    await q(`INSERT INTO series_sources (series_id, source_id, source_series_id, title) VALUES ($1, $2, $3, $4)
             ON CONFLICT (series_id, source_id) DO NOTHING`, [u.seriesId, u.to, u.toRef, s.title]);
    await q('UPDATE lib_series SET source_id = NULL, source_series_id = NULL WHERE id = $1 AND source_id = $2', [u.seriesId, u.to]);
    return { ok: true };
  }
  // The old main, followed again (above the follower cap if need be: it was this series' main a moment ago).
  await q(`INSERT INTO series_sources (series_id, source_id, source_series_id, title) VALUES ($1, $2, $3, $4)
           ON CONFLICT (series_id, source_id) DO NOTHING`, [u.seriesId, u.from, u.fromRef, s.title]);
  const { switchMainSource } = await import('./mainSource.js');
  const { SYSTEM_CTX } = await import('./visibility.js');
  const r = await switchMainSource(u.seriesId, u.from, { old: 'keep', ctx: SYSTEM_CTX, userId, via: 'undo', expect: u.to });
  if ('refused' in r) return { why: r.refused === 'source_unavailable' ? 'source_off' : r.refused };
  if (u.langPinned) await q('UPDATE lib_series SET lang = NULL WHERE id = $1 AND lang = $2', [u.seriesId, u.langPinned]).catch(() => {});
  // Back on an Adult only main, a series the switch filed as all ages (lib/libraryFiling.ts refileOffAdultSource) is 18+
  // again: re-filed now, not at the next six-hourly sweep, so the Undo puts it back behind Show 18+ at once.
  await import('./libraryFiling.js').then((m) => m.refileSeries({ ids: [u.seriesId] })).catch(() => null);
  return { ok: true };
}

/** What a source turned off holds (lib/retireSource.ts): the follows it dropped. */
export interface SourceOffUndo {
  sourceId: string; name?: string;
  follows: Array<{ series_id: string; source_series_id: string; title: string | null; coverage: number | null; added_by: string | null }>;
}

async function undoSourceOff(u: SourceOffUndo): Promise<UndoOutcome> {
  const { setDisabled } = await import('./sourceHealth.js');
  const { visibleToAll } = await import('./visibility.js');
  await setDisabled(u.sourceId, false);
  let back = 0;
  for (const f of u.follows ?? []) {
    const r = await q(
      `INSERT INTO series_sources (series_id, source_id, source_series_id, title, coverage, added_by)
       SELECT s.id, $2, $3, $4, $5, $6::uuid FROM lib_series s WHERE s.id = $1 AND ${visibleToAll('s')}
          AND s.source_id IS DISTINCT FROM $2
       ON CONFLICT (series_id, source_id) DO NOTHING RETURNING series_id`,
      [f.series_id, u.sourceId, f.source_series_id, f.title, f.coverage, f.added_by]).catch(() => []);
    back += r.length;
  }
  const { scheduleHealthSummaryRefresh } = await import('./healthSummary.js');
  scheduleHealthSummaryRefresh();
  return { ok: true, detail: { follows: back } };
}

async function undoLink(u: { joiner: string; of: string; workId: string }): Promise<UndoOutcome> {
  const s = await one<{ work_id: string | null }>('SELECT work_id::text AS work_id FROM lib_series WHERE id = $1', [u.joiner]);
  if (!s) return { why: 'gone' };
  if (s.work_id !== u.workId) return { why: 'moved' };
  const { unlinkEdition } = await import('./editions.js');
  await unlinkEdition(u.joiner);
  return { ok: true };
}

async function undoInstall(u: { pkg: string; name?: string; ids?: string[] }, userId: string | null): Promise<UndoOutcome> {
  const { SW_PREFIX } = await import('./sources/index.js');
  const { visibleToAll } = await import('./visibility.js');
  const main = await one<{ n: number }>(
    `SELECT count(*)::int AS n FROM lib_series s WHERE ${visibleToAll('s')}
        AND s.source_id IN (SELECT '${SW_PREFIX}' || source_id FROM suwayomi_sources WHERE pkg_name = $1)`, [u.pkg]).catch(() => null);
  if ((main?.n ?? 0) > 0) return { why: 'in_use', detail: { series: main!.n } };
  const installed = await one<{ n: number }>('SELECT count(*)::int AS n FROM suwayomi_sources WHERE pkg_name = $1', [u.pkg]).catch(() => null);
  if (!installed?.n) return { ok: true, detail: { already: true } };
  const { removePackage } = await import('./backupExtensions.js');
  const { BUSY } = await import('./sources/suwayomi/installLock.js');
  const r = await removePackage(u.pkg, { via: 'autofix', why: 'undo', who: 'Undo', waitMs: 5 * 60_000, userId, ids: u.ids });
  return r === BUSY ? { why: 'busy' } : { ok: true };
}

/** What a journaled delete holds (libraryAdmin.ts deleteChapterFiles): each chapter's file and where it was set aside. */
export interface DeleteUndo { seriesId: string; title?: string; items: Array<{ bookId: string; file: string; aside: string | null }> }

async function undoDelete(u: DeleteUndo): Promise<UndoOutcome> {
  let back = 0;
  const left: Array<{ bookId: string; why: string }> = [];
  for (const it of u.items ?? []) {
    const row = await one<{ pruned: boolean; reason: string | null; file: string }>(
      'SELECT pruned_at IS NOT NULL AS pruned, pruned_reason AS reason, file FROM lib_books WHERE id = $1', [it.bookId]);
    if (!row) { left.push({ bookId: it.bookId, why: 'gone' }); continue; }
    if (!row.pruned || row.file !== it.file) { left.push({ bookId: it.bookId, why: 'refetched' }); continue; }
    if (it.aside) {
      const r = await putBack(it.aside, it.file);
      if (r !== 'ok') { left.push({ bookId: it.bookId, why: r === 'occupied' ? 'refetched' : 'file_gone' }); continue; }
    }
    await q(`UPDATE lib_books SET pruned_at = NULL, pruned_reason = NULL WHERE id = $1 AND pruned_at IS NOT NULL`, [it.bookId]);
    back++;
  }
  if (back) {
    await q(
      `UPDATE lib_series SET cover_book_id = (
         SELECT id FROM lib_books WHERE series_id = $1 ORDER BY (pruned_at IS NOT NULL), number ASC, file ASC LIMIT 1
       ) WHERE id = $1`, [u.seriesId]).catch(() => {});
  }
  if (!back && left.length) return { why: left[0].why, detail: { left } };
  return { ok: true, detail: { restored: back, ...(left.length ? { left } : {}) } };
}
