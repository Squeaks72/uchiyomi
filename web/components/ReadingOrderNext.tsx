'use client';
// The reader's "Next in reading order" key (lib/useReadingOrderNext.ts says when). At a chapter's end, in paged and webtoon
// modes alike: a pill at the foot of the screen, above the chapter-end star while the controls show and above the paged
// talk key while they are away. The reader's own next chapter is untouched: this is the other way on.
import { t as tr } from '@/lib/i18n';
import type { OrderStep } from '@/lib/useReadingOrderNext';

/** "Spider-Event #3" -- the series and the number the order gives, and the chapter's own name when it has one. */
export function stepLabel(s: OrderStep): string {
  const n = s.next!;
  const head = n.number ? `${n.seriesTitle} #${n.number}` : n.seriesTitle;
  return n.bookTitle ? `${head} · ${n.bookTitle}` : head;
}

export function ReadingOrderNext({ steps, chrome, raised, onGo }: {
  steps: OrderStep[];
  /** The reader's bars are showing (the star pill sits at the foot then). */
  chrome: boolean;
  /** The repeated-pages pill is up too: one row higher again. */
  raised: boolean;
  onGo: (bookId: string) => void;
}) {
  if (!steps.length) return null;
  const at = chrome ? (raised ? 'bottom-48' : 'bottom-40') : 'bottom-[max(3.75rem,calc(env(safe-area-inset-bottom)+3.25rem))]';
  return (
    <div data-reading-order-next className={`fixed inset-x-0 ${at} z-50 mx-auto flex w-fit max-w-[calc(100vw-2rem)] flex-col items-center gap-1.5`}>
      {steps.slice(0, 2).map((s) => (
        <button key={s.listId} type="button" data-reading-order-list={s.listId} onClick={() => onGo(s.next!.bookId)}
          aria-label={tr('Next in reading order {list}: {chapter}', { list: s.listName, chapter: stepLabel(s) })}
          className="flex max-w-full items-center gap-2 rounded-full bg-black/80 px-3.5 py-2 text-start text-xs text-fog-100 ring-1 ring-accent/40 backdrop-blur hover:bg-black/90 pointer-coarse:py-2.5">
          <span className="shrink-0 font-semibold uppercase tracking-[0.12em] text-accent">{tr('Next in reading order')}</span>
          <span dir="auto" className="min-w-0 truncate">
            {stepLabel(s)}
            <span className="text-fog-400"> · {s.listName}{s.skipped > 0 ? ` · ${s.skipped === 1 ? tr('1 not in library') : tr('{n} not in library', { n: s.skipped })}` : ''}</span>
          </span>
        </button>
      ))}
    </div>
  );
}
