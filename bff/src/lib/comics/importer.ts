// Western comics (fork): put a fetched comic into its series as issue N.
//
// The file lands where the downloader would have written the chapter -- `<DL_ROOT>/<series folder>/Chapter N.cbz`
// (or .cbr / .cb7 / .pdf, the archive kept as it came) -- so the scanner, the reader, Komga's API and KOReader see an
// issue exactly as they see a chapter. It is checked first the way an upload is (routes/upload.ts): the bytes start
// the way the kind says, the archive has pages. Never over an existing file: a second copy is the next search's to
// replace through Versions, not this importer's.
import { promises as fs, constants } from 'node:fs';
import { posix, dirname } from 'node:path';
import { one, q } from '../db';
import { DL_ROOT, cbzPages, persistScan } from '../library';
import { chapterFileName } from '../chapterFile';
import { realContainedPath } from '../fsGuard';
import { claimWriterFolders } from '../bulkNewest';
import { folderBusy } from '../numbering';
import { visibleToAll } from '../visibility';

const MAGIC: Array<{ ext: string; bytes: number[] }> = [
  { ext: 'cbz', bytes: [0x50, 0x4b, 0x03, 0x04] },
  { ext: 'cbr', bytes: [0x52, 0x61, 0x72, 0x21] },
  { ext: 'cb7', bytes: [0x37, 0x7a, 0xbc, 0xaf] },
  { ext: 'pdf', bytes: [0x25, 0x50, 0x44, 0x46] },
];

/** What a file really is, by its first bytes: cbz / cbr / cb7 / pdf, or null for anything else (a web page, a video). */
export async function kindOf(file: string): Promise<string | null> {
  const fh = await fs.open(file, 'r');
  try {
    const head = Buffer.alloc(8);
    const { bytesRead } = await fh.read(head, 0, 8, 0);
    return MAGIC.find((m) => bytesRead >= m.bytes.length && m.bytes.every((b, i) => head[i] === b))?.ext ?? null;
  } finally { await fh.close(); }
}

export type ImportResult =
  | { ok: true; rel: string; bookId: string | null }
  | { ok: false; retry: boolean; note: string };

/**
 * Import `file` as issue `number` of the series. The file is copied (it may sit on another filesystem: SABnzbd's
 * folder, the comics drop) and removed once the copy is in place; a refused file is left where it was.
 */
export async function importIssue(seriesId: string, number: string, file: string): Promise<ImportResult> {
  const n = Number(number);
  if (!Number.isFinite(n)) return { ok: false, retry: false, note: `issue "${number}" has no number this library can file` };
  const s = await one<{ folder: string }>(`SELECT s.folder FROM lib_series s WHERE s.id = $1 AND ${visibleToAll('s')}`, [seriesId]);
  if (!s) return { ok: false, retry: false, note: 'the series is gone' };
  const kind = await kindOf(file).catch(() => null);
  if (!kind) return { ok: false, retry: false, note: 'not a comic archive (a web page or an unknown file came back)' };
  const pages = kind === 'pdf' ? ['pdf'] : await cbzPages(file, `x.${kind}`).catch(() => [] as string[]);
  if (!pages.length) return { ok: false, retry: false, note: 'the archive has no pages' };

  const base = chapterFileName(s.folder, n).replace(/\.cbz$/, `.${kind}`);
  const rel = posix.join(s.folder, base);
  const claim = claimWriterFolders([s.folder], folderBusy);
  if (!claim) return { ok: false, retry: true, note: 'the series is busy (a download or repair is writing to it)' };
  try {
    await fs.mkdir(DL_ROOT, { recursive: true });
    const abs = await realContainedPath(DL_ROOT, rel);
    if (!abs) return { ok: false, retry: false, note: 'that file name cannot be stored' };
    await fs.mkdir(dirname(abs), { recursive: true });
    if (await realContainedPath(DL_ROOT, rel) !== abs) return { ok: false, retry: false, note: 'that file name cannot be stored' };
    try {
      await fs.copyFile(file, abs, constants.COPYFILE_EXCL);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') return { ok: false, retry: false, note: `${base} is already in the series` };
      throw e;
    }
    await fs.chmod(abs, 0o664).catch(() => {});
    await fs.rm(file, { force: true }).catch(() => {});
  } finally {
    claim.release();
  }
  await persistScan(s.folder).catch(() => {});
  // The scan files a chapter without opening it, at 0 pages, for the nightly count to fill in (lib/repair.ts stepCount),
  // and Health lists every 0-page chapter until then. The pages were counted above, so they are stored now, as the
  // downloader stores the chapters it writes. A PDF is left to the count: its "page" above only said it opens.
  if (kind !== 'pdf') {
    await q('UPDATE lib_books SET pages = $3, pages_checked_at = now() WHERE root = $1 AND file = $2 AND pages = 0', [DL_ROOT, rel, pages.length]).catch(() => {});
  }
  const book = await one<{ id: string }>('SELECT id FROM lib_books WHERE root = $1 AND file = $2', [DL_ROOT, rel]);
  return { ok: true, rel, bookId: book?.id ?? null };
}
