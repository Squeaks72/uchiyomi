// Remove from series (the fork's "purge", 2026-10-06; lost in the squashes, restored 2026-12-08 beside upstream's Hide).
//
// Upstream rebuilt the fork's #240 to hide only (lib/hiddenChapters.ts): the number leaves every surface and is never
// fetched, and nothing is deleted. Remove from series is that hide AND the file: for a chapter that is not part of the
// work and should not take space either (a wrong 0.5 from another title, a chapter a bad migration brought in). So it is
// built on the hide, not beside it -- every rule the hide keeps, a removal keeps by the same clauses:
//   - not listed anywhere (the chapter list and its grey rows, Continue, counts, Updates, OPDS, the Komga-compatible API
//     kouchiyomi and Mihon read), neither held nor missing for Health, the repair and Fill;
//   - never fetched: the sweep, the finishing sweep, Check, Fetch newest, the slow archive and POST /api/sources/fetch
//     skip a hidden number, and the download helper reads the hidden numbers again at the source's door.
// What a removal adds:
//   - the files go, through deleteChapterFiles (lib/libraryAdmin.ts), the Delete from server rules in one place: the
//     download folder only (a library you assembled yourself is never touched), contained paths re-resolved at the
//     unlink, the download root itself never, a stray REFETCH_BAK copy with its file, and the rows kept as tombstones so
//     reading history survives. A number with a bookmarked chapter or a file outside the download folder is not removed
//     at all (said so, `skipped`): Hide is the answer for those, and a half-removed number would be neither;
//   - the tombstones are marked pruned_reason 'removed' (held, as a Delete's 'deleted' is) and the number is recorded in
//     lib_series.removed_numbers, so the series page's Removed chapters lists it apart from the hidden ones.
// Restore (Removed chapters, or any unhide of the number) shows it again and turns the removal's own tombstones into
// 'missing', so the next sweep fetches the chapter back (hiddenChapters.ts releaseRemoved).
//
// The caller holds the series' folder-writer claim (routes/admin.ts claimSeriesWriter), as Delete from server does: no
// download lands in the folder while its files are being removed.
import type { FastifyRequest } from 'fastify';
import { q } from './db';
import { logAudit } from './audit';
import { DL_ROOT } from './library';
import { deleteChapterFiles } from './libraryAdmin';
import { hideNumbers, hiddenChapters, type HiddenChapter } from './hiddenChapters';
import { numKey } from './postingOrder';
import { rangeEnd } from './chapterRanges';

/** Why a number was not removed. */
export type RemoveSkip = 'not_owned' | 'bookmarked' | 'range' | string;

export type RemoveResult =
  | { removed: number[]; skipped: Array<{ number: number; reason: RemoveSkip }>; applied: number; bytes: number }
  | { refused: 'not_found' | 'merged' | 'deleted' }
  | { refused: { reason: string; fix?: string } };

/**
 * Remove numbers from a series: delete their files (download folder only) and hide them, recorded as removed. Answers the
 * numbers removed (a number removed already is answered again: it is removed), the ones skipped and why, and how many
 * files and bytes went.
 */
export async function removeNumbers(
  seriesId: string, numbers: readonly number[], o: { userId: string | null; req?: FastifyRequest },
): Promise<RemoveResult> {
  const want = [...new Map(numbers.filter(Number.isFinite).map((n) => [numKey(n), n])).values()].sort((a, b) => a - b);
  const [s] = await q<{ deleted_at: string | null; merged_into: string | null }>(
    'SELECT deleted_at, merged_into FROM lib_series WHERE id = $1', [seriesId]);
  if (!s) return { refused: 'not_found' };
  if (s.merged_into) return { refused: 'merged' };
  if (s.deleted_at) return { refused: 'deleted' };

  // Every chapter row at the numbers, by the effective number (as the series page and the hide read it).
  const rows = await q<{ id: string; number: number; root: string | null; pruned_at: string | null; range_end: number | null; bookmarked: boolean }>(
    `SELECT b.id, COALESCE(ov.number, b.number) AS number, b.root, b.pruned_at, ${rangeEnd('b', 'ov')} AS range_end,
            EXISTS (SELECT 1 FROM bookmarks bm WHERE bm.book_id = b.id) AS bookmarked
       FROM lib_books b LEFT JOIN book_overrides ov ON ov.book_id = b.id
      WHERE b.series_id = $1 AND COALESCE(ov.number, b.number) = ANY($2::real[])`, [seriesId, want]);
  const byNumber = new Map<number, typeof rows>();
  for (const r of rows) {
    const k = numKey(Number(r.number));
    byNumber.set(k, [...(byNumber.get(k) ?? []), r]);
  }

  const skipped: Array<{ number: number; reason: RemoveSkip }> = [];
  const go: number[] = [];
  const deleteIds = new Map<number, string[]>();
  for (const n of want) {
    const live = (byNumber.get(numKey(n)) ?? []).filter((r) => !r.pruned_at);
    // A file holding a range (`Batman 01-07`) is never one number's to delete -- the hide leaves ranges alone too.
    if (live.some((r) => r.range_end != null)) { skipped.push({ number: n, reason: 'range' }); continue; }
    // A chapter in a library you assembled yourself: its file is never ours to delete (deleteChapterFiles' rule), and a
    // number whose copy stays on disk is not removed. Checked here, for the whole number, before anything goes.
    if (live.some((r) => r.root !== DL_ROOT)) { skipped.push({ number: n, reason: 'not_owned' }); continue; }
    // The bookmark veto, the same as Delete from server's: a bookmark names a page inside the file.
    if (live.some((r) => r.bookmarked)) { skipped.push({ number: n, reason: 'bookmarked' }); continue; }
    go.push(n);
    if (live.length) deleteIds.set(numKey(n), live.map((r) => r.id));
  }

  let applied = 0;
  let bytes = 0;
  const ids = [...deleteIds.values()].flat();
  const removed: number[] = [];
  if (ids.length) {
    const d = await deleteChapterFiles(seriesId, ids, { userId: o.userId, req: o.req });
    if ('refused' in d) return { refused: d.refused };
    applied = d.applied;
    bytes = d.bytes;
    // A file that could not go (unlink failed, a path that escapes the root): its number is not removed, and says why.
    const failed = new Map(d.skipped.filter((x) => x.reason !== 'already_pruned').map((x) => [x.id, x.reason]));
    for (const n of go) {
      const why = (deleteIds.get(numKey(n)) ?? []).map((id) => failed.get(id)).find(Boolean);
      if (why) skipped.push({ number: n, reason: why });
      else removed.push(n);
    }
    // The tombstones this removal left: 'removed', so Restore can make these, and only these, fetchable again.
    const gone = ids.filter((id) => !failed.has(id));
    if (gone.length) {
      await q(`UPDATE lib_books SET pruned_reason = 'removed' WHERE id = ANY($1) AND pruned_at IS NOT NULL AND pruned_reason = 'deleted'`, [gone]);
    }
  } else {
    removed.push(...go);
  }

  if (removed.length) {
    // The hide: every surface, every fetcher (lib/hiddenChapters.ts). Then the record that it was a removal.
    const h = await hideNumbers(seriesId, removed, { userId: o.userId, req: o.req });
    if ('refused' in h) return { refused: h.refused };
    await q(
      `UPDATE lib_series SET removed_numbers = (
         SELECT array_agg(DISTINCT x ORDER BY x) FROM unnest(COALESCE(removed_numbers, '{}'::real[]) || $2::real[]) AS x)
        WHERE id = $1`, [seriesId, removed]);
  }
  skipped.sort((a, b) => a.number - b.number);
  await logAudit('series.chapters_remove', { userId: o.userId, detail: { id: seriesId, removed, skipped, applied, bytes }, req: o.req });
  return { removed, skipped, applied, bytes };
}

/** A series' removed numbers, lowest first, with what each one is: the series page's Removed chapters. */
export async function removedChapters(seriesId: string): Promise<HiddenChapter[]> {
  return (await hiddenChapters(seriesId)).filter((h) => h.removed);
}
