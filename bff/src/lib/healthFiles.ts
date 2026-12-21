// Health: "Chapter files" (v0.72.0, rebuilt from @Squeaks72's #252).
//
// The nightly repair's count step opens every chapter file once (lib/repair.ts stepCount, up to 2,000 a night) and
// stamps what it found: `pages`, and `pages_checked_at` even when the answer is 0 -- a file that is empty, cut short by a
// download nobody finished, damaged, an archive with no pages in it, or gone (lib/pageCount.ts). Nothing read those
// zeros: the short-chapter card starts at one page, so a chapter nobody can open was invisible to Health and to every
// repair step. #252 saw that gap. This card lists those chapters, by series, from the stamps alone.
//
// ⚠️ ZERO NEW I/O. #252 looked at up to 3,000 files on every run of the card -- some 190 MB of reads every six hours
// and after every scan -- to learn what the count had already stamped. Here it is one query on a partial index
// (lib/migrate.ts lib_books_unreadable_idx). A file that changes is counted again: lib/library.ts persistScan clears
// the stamp when the mtime moves, so a chapter fetched again leaves the card at once and comes back only if the new
// copy cannot be read either. Reintroduce a file read: "the card opens no file" in healthFiles.int.test.ts finds the
// planted file's change noticed.
//
// ⚠️ NO DELETE, here or in Fix everything. #252's Fix everything step removed such files unattended -- the bad-file
// delete the owner had already turned down. The way out is Fetch again, per row, through the series page's own route
// (POST /api/admin/series/{id}/chapters/refetch): it sets the old file aside until the new copy lands and puts it back
// when it does not, and it only takes a file Uchiyomi downloaded and named itself (`owned`, the short-chapter card's
// rule). A file in a library somebody built is theirs to replace. Fix everything lists the card under Needs you.
import { q } from './db';
import { visibleToAll } from './visibility';
import { DL_ROOT } from './library';
import { isOwnFile } from './chapterFile';
import { containedPath } from './fsGuard';
import { countPagesOrNull } from './pageCount';
import { fileMissing, stampMissing } from './missingFile';
import { numKey } from './postingOrder';
import { atHiddenNumber } from './noticeChapters';
import { applyIgnores, noIgnores, type IgnoreCtx } from './healthIgnore';
import { MAX_BOOK_IDS, hiddenPart, ignoredPart, truncate, verdict, withAll } from './healthKit';
import { detailOf, noteOf, say, summaryOf } from './said';
import type { HealthAction, HealthCheck, HealthItem } from './health';

/** The numbers a row names before "and 3 more". */
const NAMED = 5;

interface Unreadable { id: string; series_id: string; title: string; folder: string; number: number; root: string | null; file: string }

/**
 * Count the flagged files again, and take back the ones that turn out to be readable. The card is built from stamps alone (above), and
 * until v0.87 a failed READ stamped 0 like a broken file, so a night with trouble left thousands of good chapters on it. This opens
 * each flagged file (bounded: `max`, `conc` at a time) and stamps what it finds: pages when it can now be read, the same 0 (and a fresh
 * date) when it truly cannot, nothing when the read fails again. Recheck on the card runs up to a thousand, oldest stamp first (each is
 * re-stamped, so repeated Rechecks walk the whole list); boot runs the rest once; and every full Health run looks at up to 200 flagged
 * files a day old (`healthFiles` below calls it before building the card), so a wrong stamp can never outlive the next run.
 */
export async function recountUnreadable(o: { max?: number; conc?: number; staleMs?: number } = {}): Promise<{ checked: number; fixed: number }> {
  // `staleMs`: only files whose stamp is older than that -- the automatic runs pass a day, so a file that truly cannot be read is
  // looked at once a day and not at every health run; Recheck and boot pass none and look at the oldest stamps first.
  const rows = await q<{ id: string; root: string; file: string }>(
    `SELECT id, root, file FROM lib_books
      WHERE pages = 0 AND pages_checked_at IS NOT NULL AND pruned_at IS NULL
        AND ($2::bigint IS NULL OR pages_checked_at < now() - ($2::bigint * interval '1 millisecond'))
      ORDER BY pages_checked_at LIMIT $1`, [o.max ?? 400, o.staleMs ?? null]);
  let next = 0; let checked = 0; let fixed = 0;
  await Promise.all(Array.from({ length: Math.min(o.conc ?? 4, rows.length) }, async () => {
    while (next < rows.length) {
      const b = rows[next++];
      const abs = containedPath(b.root, b.file);
      if (!abs) continue;
      const pages = await countPagesOrNull(abs);
      if (pages === null) continue;
      checked++;
      if (pages > 0) {
        const done = await q('UPDATE lib_books SET pages = $1, pages_checked_at = now() WHERE id = $2 AND pages = 0 RETURNING id', [pages, b.id]).catch(() => []);
        if (done.length) fixed++;
      } else {
        await q('UPDATE lib_books SET pages_checked_at = now() WHERE id = $1 AND pages = 0', [b.id]).catch(() => {});
      }
    }
  }));
  return { checked, fixed };
}

/** At most this many on-deck chapters are looked at per run (a stat each, sixteen at a time). */
export const ON_DECK_FILES = 600;

/**
 * Review #5 (2026-12-21): the chapters somebody is about to open -- every chapter part-read in the last 90 days, and the next
 * chapter after the highest one each reader finished there -- are looked for on disk on EVERY run, not left to the random
 * sample (lib/healthExtra.ts filesPresent) or to the nightly count, which had counted Frieren Ch. 301 before its file went
 * and so never looked again. A missing one is stamped as the count stamps it (lib/missingFile.ts): the card below lists it
 * with Fetch again, and Keep reading stops offering it. A stat per chapter, no reads.
 */
export async function checkOnDeckFiles(): Promise<{ checked: number; missing: number }> {
  const rows = await q<{ id: string; root: string | null; file: string }>(
    `WITH deck AS (
       SELECT rp.book_id AS id FROM read_progress rp
        WHERE NOT rp.completed AND rp.updated_at > now() - interval '90 days'
       UNION
       SELECT nb.id FROM (
         SELECT rp.user_id, rp.series_id, max(b.number) AS hi FROM read_progress rp JOIN lib_books b ON b.id = rp.book_id
          WHERE rp.completed AND rp.updated_at > now() - interval '90 days' GROUP BY rp.user_id, rp.series_id) t
       CROSS JOIN LATERAL (SELECT b2.id FROM lib_books b2
                            WHERE b2.series_id = t.series_id AND b2.number > t.hi AND b2.pruned_at IS NULL
                            ORDER BY b2.number, b2.file LIMIT 1) nb
     )
     SELECT b.id, b.root, b.file FROM lib_books b JOIN deck d ON d.id = b.id
      WHERE b.pruned_at IS NULL AND NOT (b.pages = 0 AND b.pages_checked_at IS NOT NULL)
      LIMIT ${ON_DECK_FILES}`).catch(() => []);
  let missing = 0;
  for (let i = 0; i < rows.length; i += 16) {
    await Promise.all(rows.slice(i, i + 16).map(async (r) => {
      if (await fileMissing(r.root, r.file) === true && await stampMissing(r.id)) missing++;
    }));
  }
  return { checked: rows.length, missing };
}

export async function chapterFiles(ctx: IgnoreCtx = noIgnores()): Promise<HealthCheck> {
  await checkOnDeckFiles().catch(() => null);
  // Self-healing, bounded: before the card is built, a few flagged files (at most 200, stamped a day ago or more) are counted again.
  // The card is built from stamps, and a stamp is only as good as the read behind it; this is what keeps a wrong one from standing.
  // (Recheck, which calls this too, has just done a bigger pass of its own; the day's filter makes this one a no-op then.)
  await recountUnreadable({ max: 200, conc: 2, staleMs: 24 * 60 * 60 * 1000 }).catch(() => null);
  const rows = await q<Unreadable>(
    `SELECT b.id, b.series_id, s.title, s.folder, b.number::float8 AS number, b.root, b.file
       FROM lib_books b JOIN lib_series s ON s.id = b.series_id AND ${visibleToAll('s')}
      WHERE b.pages = 0 AND b.pages_checked_at IS NOT NULL AND b.pruned_at IS NULL
        -- Not a chapter at a number an admin hid (#240): no chapter here, and its Fetch again would be refused.
        AND NOT ${atHiddenNumber('b')}
      ORDER BY s.title, b.number`,
  );
  const bySeries = new Map<string, Unreadable[]>();
  for (const r of rows) bySeries.set(r.series_id, [...(bySeries.get(r.series_id) ?? []), r]);
  const all: Array<HealthItem & { members?: string[] }> = [...bySeries.values()]
    .sort((a, b) => b.length - a.length || a[0].title.localeCompare(b[0].title))
    .map((books) => {
      const s = books[0];
      // Fetch again replaces the file, so it is offered ONLY for a file this server downloaded and named itself: the
      // download root, under exactly the name chapterFileRel writes -- what the refetch route itself refuses otherwise.
      const owned = books.filter((b) => b.root === DL_ROOT && isOwnFile(b.file, b.folder, Number(b.number)));
      const others = books.length - owned.length;
      return {
        seriesId: s.series_id,
        title: s.title,
        ...detailOf([
          say('files.detail', {
            n: books.length, numbers: books.slice(0, NAMED).map((b) => numKey(Number(b.number))), more: Math.max(0, books.length - NAMED),
          }),
          others > 0 && say('files.notOurs', { n: others }),
        ]),
        ...(owned.length ? {
          bookIds: owned.slice(0, MAX_BOOK_IDS).map((b) => b.id),
          numbers: owned.slice(0, MAX_BOOK_IDS).map((b) => numKey(Number(b.number))),
          actions: ['refetch'] as HealthAction[],
        } : {}),
        // Ignored while these are the chapters: another one that cannot be read is a new finding.
        key: `series:${s.series_id}`,
        members: books.map((b) => b.id).sort(),
      };
    });
  const ignored = applyIgnores('files', all, ctx);
  const live = all.filter((i) => !i.info);
  const chapters = live.reduce((n, i) => n + (bySeries.get(i.seriesId!)?.length ?? 0), 0);
  const { items, hidden } = truncate(all);
  return withAll({
    id: 'files',
    title: 'Chapter files',
    status: verdict(all),
    ...summaryOf([
      live.length ? say('files.live', { n: chapters, m: live.length }) : say('files.none'),
      ignoredPart(ignored),
    ]),
    ...noteOf([say('files.note'), hiddenPart(hidden)]),
    items,
  }, all);
}
