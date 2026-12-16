/**
 * Ignore this version (2026-12-16, fork): one source's copy of one chapter that an admin says is wrong, kept from coming
 * back until the source publishes a different one.
 *
 * WHY
 *   Frieren's chapter 148 landed as a single page: a placeholder the site posted before the real chapter. Deleting the
 *   file was not enough (a deleted chapter is a tombstone the sweep never fetches again, not even the real 148 later),
 *   and hiding the number hid the real chapter too. The owner asked for a block on THAT version only: gone from the list
 *   and from every download, gap and health count while it holds, and lifted by itself once the source publishes another.
 *
 * WHAT A BLOCK IS (table chapter_version_blocks)
 *   Keyed on the series, the source and the chapter number. It keeps the version's identity: the engine's chapter id
 *   (Suwayomi gives a new id to a new url, so the id stands for the url too), and as a fingerprint its upload date, its
 *   group and its page count. `source_id` is NULL for a file nobody stamped with its source (files downloaded before
 *   v0.55, Frieren 148 among them): such a block judges every source's copy at that number by the fingerprint alone.
 *
 * HOW IT ACTS
 *   - Ignore (ignoreVersion): the chapter file goes through Delete's undoable path (libraryAdmin.ts deleteChapterFiles with
 *     a hand run, lib/handUndo.ts): MOVED into .uchiyomi-undo/<run>/, journaled, Undo for UNDO_DAYS. Its tombstone's
 *     reason is 'ignored', which heldBooks does NOT count as held, so another source's copy of the number, or a new
 *     version of this one, is fetched like any missing chapter. The block itself is journaled too (kind ignore_version),
 *     so Undo puts the file back AND lifts the block. The stored listing loses the copy at once.
 *   - The sweep (updater.ts) drops every listed copy that is the blocked version (sameVersion) before it chooses what to
 *     download, so it is not downloaded, not "behind", not in the listing and not a ghost row. A listed copy of the
 *     block's source at that number that is a DIFFERENT version lifts the block (lifted_why 'new_version') and is taken
 *     as usual. Other sources' copies are never touched by a block that names its source.
 *   - Health's gaps and the repair read haveNumbers (lib/libraryNumbers.ts), which counts a blocked number between the
 *     series' chapters as held: no gap, no search.
 *   - Un-ignore (unignoreVersion): while the ignore can still be undone, it is (the file comes back); after that the block
 *     is lifted and the next check fetches the chapter again if a source still lists it.
 */
import type { FastifyRequest } from 'fastify';
import { q, one } from './db';
import { normGroup } from './releases';
import { numKey } from './postingOrder';
import type { SourceChapter } from './sources/types';
import type { ListingCopy } from './seriesListing';
import type { JournalCtx, UndoOutcome } from './repairJournal';

export interface VersionBlock {
  id: string;
  seriesId: string;
  sourceId: string | null;
  number: number;
  chapterId: string | null;
  publishedAt: string | null;
  scanlator: string | null;
  pages: number | null;
  bookId: string | null;
  runId: string | null;
  createdAt: string;
}

/** The identity of one listed copy, the way a block compares it. `source` is the adapter id, `sourceId` the chapter's. */
export interface CopyFacts {
  number: number;
  source?: string | null;
  sourceId?: string | null;
  publishedAt?: string | null;
  scanlator?: string | null;
  pages?: number | null;
}

/** Upload dates within this of each other are one date: a source that rounds to the second is not a new version. */
const SAME_DATE_MS = 60_000;

const timeOf = (s: string | null | undefined): number | null => {
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
};

/**
 * Is `c` the blocked version, another version of the blocked chapter, or nothing to do with this block?
 *   unrelated  another number, or (a block that names its source) another source's copy
 *   different  a new engine chapter id, or the same id whose upload date, group or page count changed
 *   same       everything the two both know agrees -- including a copy that says nothing comparable at all, which
 *              stays blocked (the conservative answer: un-ignore by hand is always there)
 * Pure: the sweep, the tests and the stored listing's clean-up all ask it.
 */
export function sameVersion(b: Pick<VersionBlock, 'sourceId' | 'number' | 'chapterId' | 'publishedAt' | 'scanlator' | 'pages'>, c: CopyFacts): 'same' | 'different' | 'unrelated' {
  if (numKey(Number(c.number)) !== numKey(Number(b.number))) return 'unrelated';
  if (b.sourceId && (c.source ?? null) !== b.sourceId) return 'unrelated';
  if (b.chapterId && c.sourceId && String(c.sourceId) !== b.chapterId) return 'different';
  const bt = timeOf(b.publishedAt);
  const ct = timeOf(c.publishedAt);
  if (bt != null && ct != null && Math.abs(bt - ct) > SAME_DATE_MS) return 'different';
  const bg = b.scanlator ? normGroup(b.scanlator) : '';
  const cg = c.scanlator ? normGroup(c.scanlator) : '';
  if (bg && cg && bg !== cg) return 'different';
  const bp = Number(b.pages) || 0;
  const cp = Number(c.pages) || 0;
  if (bp > 0 && cp > 0 && bp !== cp) return 'different';
  return 'same';
}

const COLS = `id::text AS id, series_id, source_id, number::float8 AS number, chapter_id, published_at, scanlator, pages, book_id,
              run_id::text AS run_id, created_at`;
const toBlock = (r: any): VersionBlock => ({
  id: String(r.id), seriesId: r.series_id, sourceId: r.source_id ?? null, number: Number(r.number), chapterId: r.chapter_id ?? null,
  publishedAt: r.published_at ? new Date(r.published_at).toISOString() : null, scanlator: r.scanlator ?? null,
  pages: r.pages == null ? null : Number(r.pages), bookId: r.book_id ?? null, runId: r.run_id ?? null,
  createdAt: new Date(r.created_at).toISOString(),
});

/** A series' blocks still in force, by number. */
export async function activeBlocks(seriesId: string): Promise<VersionBlock[]> {
  const rows = await q(`SELECT ${COLS} FROM chapter_version_blocks WHERE series_id = $1 AND lifted_at IS NULL ORDER BY number`, [seriesId]);
  return rows.map(toBlock);
}

/** The numbers a series has a block in force at: haveNumbers counts them as held, so they are no gap. */
export async function blockedNumbers(seriesId: string): Promise<number[]> {
  const rows = await q<{ number: number }>(
    'SELECT DISTINCT number::float8 AS number FROM chapter_version_blocks WHERE series_id = $1 AND lifted_at IS NULL', [seriesId],
  ).catch(() => []);
  return rows.map((r) => Number(r.number)).filter((n) => Number.isFinite(n));
}

async function lift(id: string, why: 'new_version' | 'by_hand' | 'undone' | 'replaced', by?: CopyFacts): Promise<boolean> {
  const r = await q(
    `UPDATE chapter_version_blocks SET lifted_at = now(), lifted_why = $2, lifted_by = $3::jsonb WHERE id = $1::bigint AND lifted_at IS NULL RETURNING id`,
    [id, why, by ? JSON.stringify({ chapterId: by.sourceId ?? null, source: by.source ?? null, publishedAt: by.publishedAt ?? null, scanlator: by.scanlator ?? null, pages: by.pages ?? null }) : null],
  );
  return r.length > 0;
}

/**
 * The sweep's filter (updater.ts, before the chooser): every listed copy that is a blocked version is dropped; a copy of
 * a blocked chapter that is a different version lifts the block, and stays. What it lifted, for the log. A read that
 * fails filters nothing: a series is never left un-updated over its blocks.
 */
export async function applyVersionBlocks<T extends SourceChapter>(seriesId: string, tagged: T[]): Promise<{ kept: T[]; dropped: number; lifted: VersionBlock[] }> {
  const blocks = await activeBlocks(seriesId).catch(() => [] as VersionBlock[]);
  if (!blocks.length) return { kept: tagged, dropped: 0, lifted: [] };
  const lifted: VersionBlock[] = [];
  const live: VersionBlock[] = [];
  for (const b of blocks) {
    const newer = tagged.find((c) => sameVersion(b, c) === 'different');
    if (newer && await lift(b.id, 'new_version', newer).catch(() => false)) lifted.push(b);
    else live.push(b);
  }
  const kept = live.length ? tagged.filter((c) => !live.some((b) => sameVersion(b, c) === 'same')) : tagged;
  return { kept, dropped: tagged.length - kept.length, lifted };
}

/**
 * Take the blocked copy out of the series' stored listing at once, rather than at its next check: until then it would
 * be a ghost row with a Fetch on it, and what the finishing sweep and the archive read. A number left with no copy goes;
 * one with others left keeps them, the first (the release rules' order) as its chosen copy.
 */
async function dropFromListing(b: VersionBlock): Promise<void> {
  const row = await one<{ number: number; title: string | null; copies: ListingCopy[] | null }>(
    `SELECT number::float8 AS number, title, copies FROM series_listing WHERE series_id = $1 AND number = $2::real`, [b.seriesId, b.number]);
  if (!row) return;
  const copies = (row.copies ?? []).filter((c) => sameVersion(b, { ...c, number: b.number }) !== 'same');
  if (copies.length === (row.copies ?? []).length && copies.length) return;
  if (!copies.length) {
    await q(`DELETE FROM series_listing WHERE series_id = $1 AND number = $2::real`, [b.seriesId, b.number]);
    return;
  }
  const first = copies[0];
  const { copyToChapter } = await import('./seriesListing.js');
  await q(
    `UPDATE series_listing SET copies = $3::jsonb, chosen = $4::jsonb, source_id = $5, scanlator = $6, published_at = $7, updated_at = now()
      WHERE series_id = $1 AND number = $2::real`,
    [b.seriesId, b.number, JSON.stringify(copies), JSON.stringify(copyToChapter(first, row)), first.source, first.scanlator ?? null, first.publishedAt ?? null]);
}

/** What the identity of a chapter file is, as well as it can be told: the listed copy it came from when that is known. */
async function identityOf(seriesId: string, book: {
  number: number; source_id: string | null; source_chapter_id: string | null; scanlator: string | null; published_at: string | null; pages: number;
}): Promise<Omit<VersionBlock, 'id' | 'seriesId' | 'bookId' | 'runId' | 'createdAt'>> {
  const own = {
    sourceId: book.source_id || null, number: book.number, chapterId: book.source_chapter_id || null,
    publishedAt: book.published_at ? new Date(book.published_at).toISOString() : null, scanlator: book.scanlator || null,
    pages: book.pages > 0 ? book.pages : null,
  };
  const row = await one<{ copies: ListingCopy[] | null }>(
    `SELECT copies FROM series_listing WHERE series_id = $1 AND number = $2::real`, [seriesId, book.number]).catch(() => null);
  const copies = row?.copies ?? [];
  // The copy the file came from: its chapter id when stamped; else the one copy of its source; else (no source stamped)
  // the copy released at the very time the file says. Its id and date are the source's own, which is what the next
  // listing will be compared with. The pages stay the file's: what is on disk is what was wrong.
  const pick = own.chapterId
    ? copies.find((c) => c.sourceId === own.chapterId && (!own.sourceId || c.source === own.sourceId))
    : own.sourceId
    ? (copies.filter((c) => c.source === own.sourceId).length === 1 ? copies.find((c) => c.source === own.sourceId) : undefined)
    : copies.find((c) => {
        const a = timeOf(c.publishedAt);
        const b = timeOf(own.publishedAt);
        return a != null && b != null && Math.abs(a - b) <= SAME_DATE_MS;
      });
  if (!pick) return own;
  return {
    ...own,
    sourceId: pick.source || own.sourceId,
    chapterId: pick.sourceId ? String(pick.sourceId) : own.chapterId,
    publishedAt: pick.publishedAt ?? own.publishedAt,
    scanlator: pick.scanlator ?? own.scanlator,
  };
}

export type IgnoreResult =
  | { ok: true; block: VersionBlock; undo: { runId: string; done: number; undone: number; total: number } | null }
  | { refused: { code: string; message: string; fix?: string } };

/** Why a chapter could not be ignored, from the delete's skip reason, in words. */
const SKIP_WORDS: Record<string, string> = {
  not_owned: 'That chapter is in the read library, not one this server downloaded, so it is not deleted from here.',
  bookmarked: 'Somebody has a bookmark in that chapter. Remove the bookmark first.',
  already_pruned: 'That chapter has no file any more.',
  not_found: 'That chapter is not in this series.',
  outside_root: 'That chapter file is outside the download folder.',
  unlink_failed: 'The chapter file could not be moved aside.',
};

/**
 * Ignore the version of one chapter that is on disk: the file set aside (undoable), the block written and journaled, the
 * copy gone from the stored listing. The caller holds the series' writer claim (routes/admin.ts).
 */
export async function ignoreVersion(seriesId: string, bookId: string, o: { userId: string | null; req?: FastifyRequest }): Promise<IgnoreResult> {
  const book = await one<{
    id: string; number: number; source_id: string | null; source_chapter_id: string | null; scanlator: string | null;
    published_at: string | null; pages: number; pruned_at: string | null; title: string;
  }>(
    `SELECT b.id, COALESCE(ov.number, b.number)::float8 AS number, b.source_id, b.source_chapter_id, b.scanlator, b.published_at,
            b.pages, b.pruned_at, s.title
       FROM lib_books b JOIN lib_series s ON s.id = b.series_id LEFT JOIN book_overrides ov ON ov.book_id = b.id
      WHERE b.series_id = $1 AND b.id = $2`, [seriesId, bookId]);
  if (!book) return { refused: { code: 'not_found', message: SKIP_WORDS.not_found } };
  if (book.pruned_at) return { refused: { code: 'already_pruned', message: SKIP_WORDS.already_pruned } };
  const ident = await identityOf(seriesId, { ...book, number: Number(book.number), pages: Number(book.pages) || 0 });

  const [{ handJournal, settleHand }, { deleteChapterFiles }, { record }, { say }, { logAudit }] = await Promise.all([
    import('./handUndo.js'), import('./libraryAdmin.js'), import('./repairJournal.js'), import('./said.js'), import('./audit.js'),
  ]);
  const startedAt = Date.now();
  // A run of its own, never a card's group: Un-ignore undoes this run, and must put back this chapter alone.
  const journal: JournalCtx = await handJournal(null);
  const del = await deleteChapterFiles(seriesId, [bookId], {
    userId: o.userId, req: o.req, undoable: journal, ...(journal.runId ? { runId: journal.runId } : {}), reason: 'ignored',
  });
  if ('refused' in del) return { refused: { code: 'refused', message: del.refused.reason, ...(del.refused.fix ? { fix: del.refused.fix } : {}) } };
  if (!del.applied) {
    const why = del.skipped[0]?.reason ?? 'unlink_failed';
    return { refused: { code: why, message: SKIP_WORDS[why] ?? SKIP_WORDS.unlink_failed } };
  }
  // One active block per (series, source, number): an older one for the same key is superseded by this one.
  const old = await q<{ id: string }>(
    `SELECT id::text AS id FROM chapter_version_blocks WHERE series_id = $1 AND COALESCE(source_id, '') = COALESCE($2, '') AND number = $3::real AND lifted_at IS NULL`,
    [seriesId, ident.sourceId, ident.number]);
  for (const r of old) await lift(r.id, 'replaced');
  const [ins] = await q(
    `INSERT INTO chapter_version_blocks (series_id, source_id, number, chapter_id, published_at, scanlator, pages, book_id, run_id, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::uuid, (SELECT u.id FROM users u WHERE u.id::text = $10))
     RETURNING ${COLS}`,
    [seriesId, ident.sourceId, ident.number, ident.chapterId, ident.publishedAt, ident.scanlator, ident.pages, bookId, journal.runId, o.userId ?? '']);
  const block = toBlock(ins);
  await record(journal, 'ignore_version', { blockId: block.id, seriesId, number: block.number }, {
    seriesIds: [seriesId], said: say('journal.ignoreVersion', { title: book.title, number: block.number, seriesIds: [seriesId] }),
  });
  await dropFromListing(block).catch((e) => console.warn(`[ignore-version] listing not cleaned: ${(e as Error)?.message || e}`));
  const undo = await settleHand(journal, { action: 'ignore_version', userId: o.userId, seriesId, startedAt });
  await logAudit('series.chapter_ignore_version', {
    userId: o.userId, req: o.req,
    detail: { seriesId, bookId, number: block.number, sourceId: block.sourceId, chapterId: block.chapterId, pages: block.pages, runId: journal.runId },
  }).catch(() => {});
  const { scheduleHealthSummaryRefresh } = await import('./healthSummary.js');
  scheduleHealthSummaryRefresh();
  return { ok: true, block, undo };
}

/** Undo's half of an ignore (repairJournal.ts undoEntry, kind ignore_version): the block is lifted. */
export async function undoIgnoreVersion(u: { blockId?: string }): Promise<UndoOutcome> {
  if (!u?.blockId) return { why: 'gone' };
  const was = await lift(String(u.blockId), 'undone');
  return { ok: true, detail: { lifted: was } };
}

/**
 * Un-ignore by hand. While the ignore's run can still be undone it is (the file comes back and the block lifts, as Undo
 * would); otherwise the block is lifted, and the next check fetches the chapter if a source still lists it.
 */
export async function unignoreVersion(seriesId: string, blockId: string, o: { userId: string | null; req?: FastifyRequest }): Promise<
  { ok: true; restored: boolean } | { notFound: true } | { busy: string }
> {
  if (!/^\d+$/.test(blockId)) return { notFound: true };
  const r = await one(`SELECT ${COLS} FROM chapter_version_blocks WHERE id = $1::bigint AND series_id = $2 AND lifted_at IS NULL`, [blockId, seriesId]);
  if (!r) return { notFound: true };
  const b = toBlock(r);
  let restored = false;
  if (b.runId) {
    const open = await one<{ n: number }>(
      `SELECT count(*)::int AS n FROM repair_journal WHERE run_id = $1::uuid AND state = 'done' AND kind = 'ignore_version' AND undo->>'blockId' = $2`,
      [b.runId, b.id]).catch(() => null);
    if (open?.n) {
      const { undoRun } = await import('./autofix.js');
      const u = await undoRun(b.runId, o.userId, { req: o.req });
      if ('busy' in u) return { busy: String(u.busy) };
      restored = 'undone' in u && u.undone > 0;
    }
  }
  await lift(b.id, 'by_hand');
  const { logAudit } = await import('./audit.js');
  await logAudit('series.chapter_unignore_version', { userId: o.userId, req: o.req, detail: { seriesId, blockId: b.id, number: b.number, restored } }).catch(() => {});
  const { scheduleHealthSummaryRefresh } = await import('./healthSummary.js');
  scheduleHealthSummaryRefresh();
  return { ok: true, restored };
}
