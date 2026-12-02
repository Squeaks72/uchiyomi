'use client';
import type { ReactNode } from 'react';
import { Sheet } from '@/components/ui';
import { IcCheck, IcDownload, IcStar } from '@/components/icons';
import { t as tr } from '@/lib/i18n';

/**
 * One chapter in the list. The marks (2026-12-02) come from what the reader already has -- the series' chapter list it loads
 * for next and previous, the downloads it asks for there, and the stars it holds -- so the list costs no request of its own:
 * `read` / `partly` (finished, or started), `offline` (a copy on this device), `starred` (the chapter's star).
 */
export interface ChapterRow { id: string; label: string; read?: boolean; partly?: boolean; offline?: boolean; starred?: boolean }

/**
 * The chapter list, at every width.
 *
 * It replaces a `<select className="hidden ... lg:block">` outright rather than sitting beside it. Two
 * reasons, and the first is the one that matters: the select was desktop-only, so on a phone -- which is
 * where this app is mostly read -- the only way through a series was prev/next, one chapter at a time. Two
 * mechanisms for one action is how that happened in the first place.
 *
 * The second is that a `<select>`'s options are rendered by the operating system and never pass through
 * `tr()`, so nothing inside it could ever be translated.
 *
 * `keepOffline`: "Keep the next 5 chapters offline", the series page's Save offline for the chapters after this one.
 */
export function ChapterSheet({ title, chapters, activeId, onPick, onClose, header, keepOffline }: {
  title: string;
  chapters: ChapterRow[];
  activeId?: string;
  onPick: (id: string) => void;
  onClose: () => void;
  /** Above the list (v0.52.0): the reader's language editions of the work, to read this chapter in another. */
  header?: ReactNode;
  keepOffline?: { label: string; busy: boolean; done: boolean; onSelect: () => void };
}) {
  return (
    <Sheet title={title} onClose={onClose}>
      {header}
      {keepOffline && (
        <button type="button" onClick={keepOffline.onSelect} disabled={keepOffline.busy || keepOffline.done} data-keep-offline
          className="mb-2 flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl border border-ink-700 px-3 text-sm text-fog-200 disabled:text-fog-400">
          <IcDownload width={16} height={16} aria-hidden />
          {keepOffline.busy ? tr('Saving…') : keepOffline.label}
        </button>
      )}
      <ul className="-mx-1 divide-y divide-ink-800/70">
        {chapters.map((c) => {
          const active = c.id === activeId;
          return (
            <li key={c.id}>
              <button
                onClick={() => { onPick(c.id); onClose(); }}
                aria-current={active ? 'true' : undefined}
                data-read={c.read ? '' : undefined}
                className={`flex w-full items-center gap-2 px-3 py-2.5 text-start text-sm
                  ${active ? 'text-accent' : c.read ? 'text-fog-400 hover:text-fog-200' : 'text-fog-100 hover:text-fog-50'}`}
              >
                {/* Unread is the bright row with a dot; read is dimmed and says so; started, a hollow dot. */}
                <span aria-hidden className={`size-2 shrink-0 rounded-full ${c.read ? '' : c.partly ? 'border border-accent' : 'bg-accent'}`} />
                <span className="min-w-0 flex-1 truncate">{c.label}</span>
                {c.read && <span className="shrink-0 text-xs text-fog-500">{tr('Read')}</span>}
                {c.starred && <IcStar width={14} height={14} fill="currentColor" className="shrink-0 text-accent" aria-label={tr('Starred chapter')} />}
                {c.offline && <IcDownload width={14} height={14} className="shrink-0 text-fog-400" aria-label={tr('On this device')} />}
                {active && <IcCheck width={15} height={15} className="shrink-0" />}
              </button>
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}
