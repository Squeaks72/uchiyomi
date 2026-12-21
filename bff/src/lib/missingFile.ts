// A chapter row whose file is not on disk (2026-12-21, experience review #5).
//
// Keep reading's first card was Frieren Ch. 301: a lib_books row with a page count and no file behind it. The reader opened
// on "Page did not load" for every page, Health's "Chapter files" card said nothing (it lists rows the nightly count stamped
// unreadable, and this one had been counted before its file went), and nothing said what was wrong.
//
// The fix is the stamp the nightly count already writes for a file it cannot open -- `pages = 0` with `pages_checked_at` --
// written the moment a missing file is SEEN: by the reader's page list (routes/catalog.ts), by the page route, and by Health's
// look at every on-deck chapter (lib/healthFiles.ts). That one stamp then does everything: Keep reading and Continue skip the
// row (lib/onDeck.ts), Health's Chapter files card lists it with Fetch again, and a refetch clears it (persistScan resets
// the stamp when the file's mtime moves; recountUnreadable takes it back when the file is readable again).
//
// ⚠️ Only a definite ENOENT/ENOTDIR, and only while the library root itself is there: an unmounted share or a NAS that did
// not answer is not a missing chapter, and stamping thousands of rows on a mount hiccup would empty everyone's Keep reading.
import { stat } from 'node:fs/promises';
import { q } from './db';
import { containedPath } from './fsGuard';
import { LIBRARY_ROOT } from './library';

const gone = (e: NodeJS.ErrnoException) => e?.code === 'ENOENT' || e?.code === 'ENOTDIR';

/** true: the file is certainly not there (and its root is); false: it is there; null: cannot tell. */
export async function fileMissing(root: string | null, file: string): Promise<boolean | null> {
  const base = root || LIBRARY_ROOT;
  const abs = containedPath(base, file);
  if (!abs) return null;
  const here = await stat(abs).then(() => true, (e: NodeJS.ErrnoException) => (gone(e) ? false : null));
  if (here !== false) return here === true ? false : null;
  // The root must answer, or this is a mount problem and not this chapter's.
  const rootOk = await stat(base).then((s) => s.isDirectory(), () => false);
  return rootOk ? true : null;
}

/** Stamp a live row unreadable (the nightly count's own mark). Returns whether a row changed. */
export async function stampMissing(bookId: string): Promise<boolean> {
  const r = await q(
    `UPDATE lib_books SET pages = 0, pages_checked_at = now()
      WHERE id = $1 AND pruned_at IS NULL AND NOT (pages = 0 AND pages_checked_at IS NOT NULL) RETURNING id`, [bookId],
  ).catch(() => []);
  return r.length > 0;
}

/**
 * The reader's question for one chapter it is about to open: is its file there? Looks the row up itself (canonical file,
 * not a member's chosen copy -- that copy is another file the page route checks on its own). Stamps the row when it is not.
 */
export async function checkBookFile(bookId: string): Promise<'present' | 'missing' | 'unknown'> {
  if (!bookId.startsWith('b_')) return 'unknown';
  const rows = await q<{ root: string | null; file: string }>(
    'SELECT root, file FROM lib_books WHERE id = $1 AND pruned_at IS NULL', [bookId]).catch(() => []);
  if (!rows.length) return 'unknown';
  const m = await fileMissing(rows[0].root, rows[0].file);
  if (m === true) { await stampMissing(bookId); return 'missing'; }
  return m === false ? 'present' : 'unknown';
}
