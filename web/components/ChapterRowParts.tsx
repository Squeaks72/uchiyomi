'use client';
// Fork (Squeaks72/uchiyomi): the parts of a chapter row on the series page that are the fork's -- its page count, its endorsed
// source, its group tag, and the copies listed under it -- out of upstream's app/series/page.tsx so the nightly upstream rebase
// meets fewer fork lines there (audit batch 3, 2026-12-21). Moved as they were.
import { IcUser, IcCloudDownload } from '@/components/icons';
import { t as tr } from '@/lib/i18n';
import { ignoredWhy } from '@/lib/chapterRows';
import { pagesLabel } from '@/lib/pageCount';
import { copyName, type ChapterCopy } from '@/lib/chapterCopies';
import { CopyTags, copyPages } from '@/components/CopyTags';
import { GroupAvatar } from '@/components/GroupAvatar';
import { useContextMenu, type MenuItem } from '@/components/ContextMenu';

/**
 * A chapter's page count, "24 p" (lib/pageCount.ts). One or two pages are marked in amber with a border: that is what a
 * placeholder or a failed download looks like, and Ignore this version (the ⋯ menu) is the way out. Nothing when unknown.
 */
export function PageCount({ n, ignored }: { n: number | null | undefined; ignored?: boolean }) {
  const l = pagesLabel(n);
  if (!l) return null;
  if (ignored) {
    return (
      <span data-page-count="ignored" title={`${l.full} · ${ignoredWhy()}`} className="shrink-0 text-xs tabular-nums text-fog-600">
        <s aria-hidden>{l.text}</s><span className="sr-only">{l.full}</span>
      </span>
    );
  }
  return (
    <span data-page-count={l.short ? 'short' : ''} title={l.full}
      className={`shrink-0 text-xs tabular-nums ${l.short ? 'rounded-[4px] border border-amber-400/60 px-1 font-semibold text-amber-300' : 'text-fog-500'}`}>
      <span aria-hidden>{l.text}</span><span className="sr-only">{l.full}</span>
    </span>
  );
}

/**
 * The endorsed version's source on a chapter row (2026-12-21), beside the page count: its name, grey when it is the series' main
 * source, and in sky blue with a border when it is another -- the chapters a main-source switch left on their old version stand out.
 */
export function SourceTag({ name, other }: { name: string; other: boolean }) {
  const full = other ? tr('Endorsed version from {name}, not the main source', { name }) : tr('Endorsed version from {name}', { name });
  return (
    <span data-endorsed-source={other ? 'other' : 'main'} title={full}
      className={`min-w-0 max-w-[40%] shrink truncate text-xs ${other ? 'rounded-[4px] border border-sky-400/50 px-1 text-sky-300' : 'text-fog-500'}`}>
      <span aria-hidden>{name}</span><span className="sr-only">{full}</span>
    </span>
  );
}

/** The group a chapter came from, as a squared tag beside its title (mangadot's): avatar and name, cut with an ellipsis when long. */
export function GroupTag({ name }: { name: string }) {
  return (
    <span data-group-tag title={name} className="block min-w-0 max-w-[45%] shrink truncate rounded-[4px] border border-ink-700 px-1 text-xs leading-4 text-fog-400">
      <GroupAvatar name={name} size={14} className="me-1 align-text-bottom" />{name}
    </span>
  );
}

/**
 * The copies of one chapter the server holds, under its row (lib/chapterCopies.ts): each says its source, the group that released it,
 * its pages, and whether it is the endorsed copy, the colored edition, and the one this account reads. A press reads that copy.
 */
export function CopyRows({ copies, fetching, onRead, onReadNewTab, menuFor }: {
  copies: ChapterCopy[];
  fetching?: string | null;
  onRead: (c: ChapterCopy) => void;
  /** A middle click: the copy in the reader in a new tab. */
  onReadNewTab: (c: ChapterCopy) => void;
  /** The copy's own menu (right-click, a press-and-hold, or its ⋯ key): read, download, endorse, read the series from it, filter, delete. */
  menuFor: (c: ChapterCopy) => MenuItem[];
}) {
  return (
    <ul data-chapter-copies className="-mt-1 pb-2 ps-3">
      {copies.map((c) => <CopyRow key={c.sourceId ?? 'endorsed'} copy={c} fetching={fetching} onRead={onRead} onReadNewTab={onReadNewTab} items={() => menuFor(c)} />)}
    </ul>
  );
}

export function CopyRow({ copy: c, fetching, onRead, onReadNewTab, items }: { copy: ChapterCopy; fetching?: string | null; onRead: (c: ChapterCopy) => void; onReadNewTab: (c: ChapterCopy) => void; items: () => MenuItem[] }) {
  const menu = useContextMenu(items, { label: tr('Version actions') });
  return (
    <li className="flex min-w-0 items-center gap-1" {...menu.bind}>
      <button type="button" onClick={() => onRead(c)} data-chapter-copy={c.sourceId ?? 'endorsed'} data-held={c.held ? '' : undefined}
        // Middle click: this copy in the reader, in a new tab. The middle button's press is taken so the browser does not start autoscroll.
        onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }}
        onAuxClick={(e) => { if (e.button === 1 && !fetching) { e.preventDefault(); onReadNewTab(c); } }}
        aria-current={c.reading ? 'true' : undefined} disabled={!!fetching}
        // An ignored version (2026-12-21): dimmed by colour, tagged, and a press says what else there is rather than opening it.
        aria-label={c.ignored ? `${copyName(c, tr('This server'))}: ${ignoredWhy()}` : undefined} data-ignored-version={c.ignored ? '' : undefined}
        title={c.ignored ? ignoredWhy() : c.held ? undefined : tr('Not on the server yet: download it and read')}
        // Wraps on a phone (2026-12-14): one line at 390 px cut every part to a stub -- "Weeb Ce… S… O..".
        className={`flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-start text-xs transition-colors max-lg:flex-wrap max-lg:gap-y-0.5 hover:bg-white/[0.05] disabled:cursor-wait pointer-coarse:py-2.5 ${c.reading ? 'bg-accent/[0.07]' : ''} ${c.held ? '' : 'opacity-70 hover:opacity-100'}`}>
        <span aria-hidden className="shrink-0 text-fog-600">└</span>
        <span dir="auto" className={`min-w-0 truncate font-medium ${c.reading ? 'text-accent' : c.ignored ? 'text-fog-500' : c.held ? 'text-fog-100' : 'text-fog-300'}`}>{copyName(c, tr('This server'))}</span>
        {/* Endorsed, Colored, Stamped: the Versions sheet draws the same tags (components/CopyTags.tsx). */}
        <CopyTags copy={c} />
        {/* The chapter's title as this copy's source lists it: sources name the same chapter differently. */}
        {c.title && <span dir="auto" data-copy-title className={`min-w-0 truncate ${c.ignored ? 'text-fog-600' : 'text-fog-300'}`}>{c.title}</span>}
        {c.group && (
          <span className={`flex min-w-0 items-center gap-1 ${c.ignored ? 'text-fog-600' : 'text-fog-400'}`}>
            <span aria-hidden className="text-fog-600 max-lg:hidden">·</span>
            <IcUser aria-hidden width={11} height={11} className="shrink-0" />
            <span dir="auto" className="truncate">{c.group}</span>
          </span>
        )}
        <span className={`ms-auto shrink-0 tabular-nums ${c.ignored ? 'text-fog-600' : 'text-fog-500'}`}>
          {c.ignored && copyPages(c.pages) ? <s>{copyPages(c.pages)}</s> : copyPages(c.pages)}
        </span>
        {/* Not here yet: a press downloads it, then reads it. */}
        {!c.held && (fetching === c.sourceId
          ? <span className="shrink-0 text-accent" aria-label={tr('Downloading')}>…</span>
          : <IcCloudDownload aria-label={tr('Not on the server yet: download it and read')} width={14} height={14} className="shrink-0 text-fog-500" />)}
        {c.reading && <span className="sr-only">{tr('Reading')}</span>}
      </button>
      <button type="button" onClick={(e) => menu.openFrom(e.currentTarget)} aria-label={tr('Version actions')} aria-haspopup="menu" aria-expanded={menu.open}
        data-copy-menu className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-fog-500 hover:bg-white/[0.06] hover:text-fog-100 pointer-coarse:h-9 pointer-coarse:w-9">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
      </button>
      {menu.element}
    </li>
  );
}
