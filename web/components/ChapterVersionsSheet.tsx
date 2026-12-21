'use client';
// One chapter number, every copy of it: the sheet a ghost row opens on tap and a chapter row opens from
// ⋯ → Versions. It replaces the `{n} versions` pill and the list that unfolded under the row (VersionStrip),
// which put three bordered lines of source names and state chips inside the chapter list itself.
//
// One row per copy -- since v0.49.0 under its own title when the titles differ (#116) -- the squared markers that
// tell them apart, and one action key: Fetch on a copy the server lacks (for
// anyone who may download -- a blocked copy included, since a pick names the copy and the server takes it
// as an explicit choice), or Replace… on a copy of a chapter already here (admins, and only a file Uchiyomi
// downloaded). ⚠️ Replace… CLOSES THIS SHEET before the confirm opens: the confirm is a Modal at z-50 and
// this is a Sheet at z-60 in the same stacking context, so a confirm opened over it paints underneath the
// backdrop and cannot be tapped. The page's `onReplace` does the closing; the sheet only asks.
import { useId } from 'react';
import type { Book, Ghost, VersionCopy } from '@/lib/types';
import { Sheet } from '@/components/ui';
import { GroupAvatar } from '@/components/GroupAvatar';
import { SourceIcon } from '@/components/SourcePicker';
import { IcCloudDownload, IcUser } from '@/components/icons';
import { chapterLabel, languageName, relativeTime } from '@/lib/format';
import { t as tr } from '@/lib/i18n';
import { copyTitlesDiffer, postsShareNumber } from '@/lib/versions';
import { copyName, type ChapterCopy, type SheetCopy } from '@/lib/chapterCopies';
import { CopyTags, copyPages } from '@/components/CopyTags';

/**
 * A pre-v0.33 listing row carries no `copies`; the sheet still has the ghost's or the book's own fields to
 * show as the one copy it knows. `key: ''` marks it: there is no per-source chapter id to pick, so Fetch on
 * it goes by number (`onFetch(undefined)`), and a book's own row is the on-disk copy, which Replace… skips.
 */
function ownCopy(ghost?: Ghost, book?: Book, sourceName?: string): VersionCopy {
  if (ghost) {
    return { key: '', source: ghost.sourceId, sourceName: ghost.sourceName, groups: ghost.groups, scanlator: ghost.scanlator, lang: null,
             pages: null, publishedAt: ghost.publishedAt, chosen: false, blocked: ghost.why === 'blocked', onDisk: false };
  }
  return { key: '', source: book?.sourceId ?? '', sourceName: sourceName ?? '', groups: [], scanlator: book?.scanlator ?? null, lang: null,
           pages: book?.media.pagesCount ?? null, publishedAt: book?.metadata?.releaseDate ?? null, chosen: false, blocked: false, onDisk: true };
}

export function ChapterVersionsSheet({ number, ghost, book, copies, held, onReadHeld, onEndorse, canEndorse, sourceNames, isAdmin, mayFetch, mayReplace, onKeep, keptSources, onFetch, onFetchRead, onReplace, onDelete, onRead, canRead, onNumbering, onClose }: {
  number: number;
  ghost?: Ghost;
  book?: Book;
  /**
   * A chapter on the server: its copies exactly as the accordion under its row lists them (lib/chapterCopies.ts sheetCopies), so
   * the two say the same thing -- the same names, Endorsed/Colored/Stamped tags, group, pages and order. Without it (a grey row) the
   * sheet lists the sources' listings.
   */
  held?: SheetCopy[];
  /** Read a copy the server holds, as a press on its accordion row does: this account's pick is saved, then the reader opens. */
  onReadHeld?: (copy: ChapterCopy) => void;
  /** An admin's Endorse on a held row: that source's copy becomes the chapter's file. Absent when it may not be endorsed. */
  onEndorse?: (sourceId: string) => void;
  /** Whether a held row's source may be endorsed: one the series follows, as the copy menu asks. */
  canEndorse?: (sourceId: string) => boolean;
  /** Every copy the versions route knows for this number; empty on an older listing. */
  copies: VersionCopy[];
  /** Source id -> display name, for a book's own row (a book carries only the id). */
  sourceNames: Record<string, string>;
  isAdmin: boolean;
  /** A ghost row for a viewer who may download: every copy gets Fetch. */
  mayFetch: boolean;
  /** A chapter row for an admin, on a file Uchiyomi downloaded: every other copy gets Replace…. */
  mayReplace: boolean;
  /** `copy` names the pick; undefined is "this number, whatever the rules choose" (the synthesized row). */
  onFetch: (copy?: VersionCopy) => void;
  /** Fetch the copy into the library, then open it in the reader. */
  onFetchRead?: (copy?: VersionCopy) => void;
  onReplace: (copy: VersionCopy) => void;
  /** An admin's Also keep on a copy of a chapter the server has: that source's copy is stored beside the endorsed one (bff lib/bookVersions.ts). */
  onKeep?: (copy: VersionCopy) => void;
  /** The sources whose copies of this chapter are already kept. */
  keptSources?: ReadonlySet<string>;
  /**
   * An admin's Delete file on the copy that is on the server (a file Uchiyomi downloaded): the page closes this sheet and opens
   * its confirm, like Replace. Absent when the chapter has no deletable file. Other copies are the source's own: nothing to delete.
   */
  onDelete?: () => void;
  /** Read this copy: the file on the server opens in the reader; any other is previewed from its source, read-only, nothing saved. */
  onRead?: (copy: VersionCopy) => void;
  /** Whether `onRead` has somewhere to go for this copy (its source is one the series follows). */
  canRead?: (copy: VersionCopy) => boolean;
  /** An admin's way to the numbering plan, when these copies look like different posts (#116). */
  onNumbering?: () => void;
  onClose: () => void;
}) {
  const rowId = useId();
  const label = chapterLabel(book ?? { number });
  // Most sources title a chapter "Chapter 12", which under "Ch. 12" says nothing twice.
  const title = (book ? book.metadata?.title || book.name : ghost?.title)?.trim() || '';
  const showTitle = !!title && !/^(ch(apter)?\.?\s*)?[\d.]+$/i.test(title);
  const rows = copies.length ? copies : [ownCopy(ghost, book, book?.sourceId ? sourceNames[book.sourceId] : undefined)];
  // Each copy's own title (v0.49.0), as its first line, only when the titles differ: twenty identical "—" rows
  // under one number were how #116 looked, and three groups' "Chapter 5" would only repeat the heading.
  const titled = copyTitlesDiffer(rows);
  const sharing = titled && postsShareNumber(rows);
  return (
    <Sheet title={label} onClose={onClose} overBottomNav>
      {/* A held chapter's rows carry each copy's own title, as the accordion's do. */}
      {showTitle && !titled && !held && <p className="-mt-2 mb-3 text-sm text-fog-400">{title}</p>}
      {/* One group does not release one chapter twice under two names: these are different posts the source
          numbered the same. A plain note, and for an admin the way to the numbering plan. */}
      {sharing && (
        <div data-posts-share-number className="mb-3 border-s-2 border-ink-600 py-1.5 pe-2 ps-2.5 text-[12px] leading-relaxed text-fog-300">
          {tr('These look like different posts that share a number, not versions of one chapter.')}
          {onNumbering && (
            <button type="button" onClick={onNumbering} className="ms-1.5 font-medium text-accent hover:underline">{tr('Number by posting order')}</button>
          )}
        </div>
      )}
      {/* The downloader's last error, for admins: it used to ride on the pill's hover title, which no phone
          can reach. The server sends `reason` to nobody else. */}
      {isAdmin && ghost?.why === 'failed' && ghost.reason && (
        <p className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs leading-relaxed text-amber-200">
          {tr('Last error: {reason}', { reason: ghost.reason })}
        </p>
      )}
      {held ? (
        <HeldRows rows={held} rowId={rowId} isAdmin={isAdmin} onReadHeld={onReadHeld} onEndorse={onEndorse} canEndorse={canEndorse} onKeep={onKeep}
          keptSources={keptSources} onDelete={onDelete} onRead={onRead} canRead={canRead} />
      ) : (
      <div className="divide-y divide-ink-800/70">
        {rows.map((c, i) => {
          const who = c.groups.join(' & ') || c.scanlator || '';
          const own = c.key === '';
          return (
            // One copy per line; at 390 px the facts wrap under the name rather than compete with it.
            <div key={c.key || `own${i}`} className="flex items-center gap-2.5 py-2.5 text-xs">
              <GroupAvatar name={who || '?'} size={18} />
              <span className="min-w-0 flex-1">
                {titled && <span id={`${rowId}-${i}`} dir="auto" className="block truncate text-sm text-fog-100" data-copy-title>{c.title?.trim() || '—'}</span>}
                <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span id={titled ? undefined : `${rowId}-${i}`} className={titled ? 'truncate text-[12px] text-fog-400' : 'truncate text-sm text-fog-100'}>{who || (titled ? '' : '—')}</span>
                  {/* In another language than the series' (v0.62.0): never the server's pick, and the tag says why. */}
                  {c.otherLanguage
                    ? <span title={tr('Another language than the series’: the server never takes it')} className="rounded-[4px] border border-amber-500/40 px-1.5 text-xs leading-4 text-amber-300" data-copy-other-language>{languageName(c.otherLanguage)}</span>
                    : c.lang && <span className="rounded border border-ink-700 px-1 text-xs uppercase leading-4 text-fog-500">{c.lang}</span>}
                  {c.onDisk && <span className="rounded-[4px] border border-ink-700 px-1.5 text-xs leading-4 text-fog-300">{tr('on server')}</span>}
                  {c.chosen && <span className="rounded-[4px] border border-accent/40 px-1.5 text-xs leading-4 text-accent">{tr("server's pick")}</span>}
                  {c.blocked && <span className="rounded-[4px] border border-rose-500/40 px-1.5 text-xs leading-4 text-rose-300">{tr('blocked group')}</span>}
                </span>
                <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-fog-500">
                  {c.pages != null && <span>{c.pages === 1 ? tr('1 page') : tr('{n} pages', { n: c.pages })}</span>}
                  {c.publishedAt && <span>{relativeTime(c.publishedAt)}</span>}
                  {c.source && (
                    <span className="inline-flex min-w-0 items-center gap-1">
                      <SourceIcon id={c.source} name={c.sourceName || c.source} size={16} />
                      <span className="truncate">{c.sourceName || c.source}</span>
                    </span>
                  )}
                </span>
              </span>
              {/* The copy's keys: they wrap under each other on a phone rather than squeeze the names. */}
              <span className="flex max-w-[48%] shrink-0 flex-wrap items-center justify-end gap-1.5">
              {onRead && (canRead ? canRead(c) : true) && (
                <button type="button" onClick={() => onRead(c)} aria-describedby={`${rowId}-${i}`} data-read-version className="btn-key"
                  title={c.onDisk ? tr('Open the file on the server in the reader') : tr('Read this version from its source. Nothing is saved.')}>
                  {tr('Read')}
                </button>
              )}
              {mayFetch && !c.onDisk && (
                <button type="button" onClick={() => onFetch(own ? undefined : c)} aria-describedby={`${rowId}-${i}`} className="btn-key">
                  <IcCloudDownload aria-hidden width={14} height={14} />{tr('Fetch')}
                </button>
              )}
              {mayFetch && !c.onDisk && onFetchRead && (
                <button type="button" onClick={() => onFetchRead(own ? undefined : c)} aria-describedby={`${rowId}-${i}`} data-fetch-read className="btn-key">
                  {tr('Fetch and read')}
                </button>
              )}
              {mayReplace && !own && (
                <button type="button" onClick={() => onReplace(c)} disabled={c.onDisk} aria-describedby={`${rowId}-${i}`} className="btn-key"
                  title={c.onDisk ? undefined : tr('Make this copy the chapter’s file on the server')} data-endorse-version>{tr('Endorse')}</button>
              )}
              {onKeep && !own && !c.onDisk && c.source && (keptSources?.has(c.source)
                ? <span className="text-xs text-fog-500" data-version-kept>{tr('Kept')}</span>
                : <button type="button" onClick={() => onKeep(c)} aria-describedby={`${rowId}-${i}`} data-keep-version className="btn-key"
                    title={tr('Keep this copy beside the endorsed one, so readers can choose it')}>{tr('Also keep')}</button>)}
              {onDelete && c.onDisk && (
                <button type="button" onClick={onDelete} aria-describedby={`${rowId}-${i}`} data-delete-version className="btn-key btn-key-danger"
                  title={tr('Delete the file on the server')}>{tr('Delete file')}</button>
              )}
              </span>
            </div>
          );
        })}
      </div>
      )}
    </Sheet>
  );
}

/**
 * The rows of a chapter on the server: the accordion's copies (one per source, the endorsed file first, then the kept copies and
 * the ones not here yet, each by source name), then under "Also listed" what else the sources list for the number.
 */
function HeldRows({ rows, rowId, isAdmin, onReadHeld, onEndorse, canEndorse, onKeep, keptSources, onDelete, onRead, canRead }: {
  rows: SheetCopy[];
  rowId: string;
  isAdmin: boolean;
  onReadHeld?: (copy: ChapterCopy) => void;
  onEndorse?: (sourceId: string) => void;
  canEndorse?: (sourceId: string) => boolean;
  onKeep?: (copy: VersionCopy) => void;
  keptSources?: ReadonlySet<string>;
  onDelete?: () => void;
  onRead?: (copy: VersionCopy) => void;
  canRead?: (copy: VersionCopy) => boolean;
}) {
  const main = rows.filter((r) => !r.extra);
  const extra = rows.filter((r) => r.extra);
  const row = ({ copy: c, listing }: SheetCopy, i: number) => {
    const id = `${rowId}-h${i}`;
    // A held copy reads as its accordion row does; one not here yet is previewed from its source, read-only.
    // An ignored version (2026-12-21) has no Read: nothing serves its file. Its row stays, dimmed and tagged, to say what happened to it.
    const read = c.ignored ? undefined : c.held ? (onReadHeld ? () => onReadHeld(c) : undefined)
      : listing && onRead && (canRead ? canRead(listing) : true) ? () => onRead(listing) : undefined;
    return (
      <div key={`${c.endorsed ? 'endorsed' : c.sourceId}-${listing?.key ?? i}`} data-sheet-copy={c.endorsed ? 'endorsed' : c.sourceId ?? ''}
        data-held={c.held ? '' : undefined} data-ignored-version={c.ignored ? '' : undefined} className="flex items-center gap-2.5 py-2.5 text-xs">
        <GroupAvatar name={c.group || '?'} size={18} className={c.ignored ? 'opacity-60' : undefined} />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span id={id} dir="auto" aria-current={c.reading ? 'true' : undefined}
              className={`truncate text-sm font-medium ${c.reading ? 'text-accent' : c.ignored ? 'text-fog-500' : c.held ? 'text-fog-100' : 'text-fog-300'}`}>{copyName(c, tr('This server'))}</span>
            <CopyTags copy={c} />
            {listing?.otherLanguage && <span title={tr('Another language than the series’: the server never takes it')} className="rounded-[4px] border border-amber-500/40 px-1.5 text-xs leading-4 text-amber-300" data-copy-other-language>{languageName(listing.otherLanguage)}</span>}
            {listing?.blocked && !c.held && <span className="rounded-[4px] border border-rose-500/40 px-1.5 text-xs leading-4 text-rose-300">{tr('blocked group')}</span>}
            {c.reading && <span className="sr-only">{tr('Reading')}</span>}
          </span>
          {(c.title || c.group) && (
            <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-fog-300">
              {c.title && <span dir="auto" data-copy-title className="truncate">{c.title}</span>}
              {c.group && (
                <span className="flex min-w-0 items-center gap-1 text-fog-400">
                  <IcUser aria-hidden width={11} height={11} className="shrink-0" />
                  <span dir="auto" className="truncate">{c.group}</span>
                </span>
              )}
            </span>
          )}
          <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-fog-500">
            {copyPages(c.pages) && (c.ignored
              ? <span className="tabular-nums text-fog-600"><s aria-hidden>{copyPages(c.pages)}</s><span className="sr-only">{copyPages(c.pages)}</span></span>
              : <span className="tabular-nums">{copyPages(c.pages)}</span>)}
            {listing?.publishedAt && <span>{relativeTime(listing.publishedAt)}</span>}
            {!c.held && <span>{tr('Not on the server yet')}</span>}
          </span>
        </span>
        <span className="flex max-w-[48%] shrink-0 flex-wrap items-center justify-end gap-1.5">
          {read && (
            <button type="button" onClick={read} aria-describedby={id} data-read-version className="btn-key"
              title={c.held ? tr('Open this copy in the reader') : tr('Read this version from its source. Nothing is saved.')}>{tr('Read')}</button>
          )}
          {onEndorse && isAdmin && !c.endorsed && c.sourceId && !c.sourceId.startsWith('@') && (canEndorse ? canEndorse(c.sourceId) : true) && (
            <button type="button" onClick={() => onEndorse(c.sourceId!)} aria-describedby={id} className="btn-key"
              title={tr('Make this copy the chapter’s file on the server')} data-endorse-version>{tr('Endorse')}</button>
          )}
          {onKeep && !c.held && listing && (keptSources?.has(listing.source)
            ? <span className="text-xs text-fog-500" data-version-kept>{tr('Kept')}</span>
            : <button type="button" onClick={() => onKeep(listing)} aria-describedby={id} data-keep-version className="btn-key"
                title={tr('Keep this copy beside the endorsed one, so readers can choose it')}>{tr('Also keep')}</button>)}
          {onDelete && c.endorsed && (
            <button type="button" onClick={onDelete} aria-describedby={id} data-delete-version className="btn-key btn-key-danger"
              title={tr('Delete the file on the server')}>{tr('Delete file')}</button>
          )}
        </span>
      </div>
    );
  };
  return (
    <>
      <div data-sheet-copies className="divide-y divide-ink-800/70">{main.map(row)}</div>
      {extra.length > 0 && (
        <>
          <p className="mt-3 border-t border-ink-800/70 pt-3 text-xs font-medium uppercase tracking-wide text-fog-500">{tr('Also listed')}</p>
          <div data-sheet-extra className="divide-y divide-ink-800/70">{extra.map((r, i) => row(r, main.length + i))}</div>
        </>
      )}
    </>
  );
}
