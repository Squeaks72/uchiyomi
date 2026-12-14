// The squared tags on one copy of a chapter -- Endorsed, Colored, Stamped -- drawn the same in the accordion under a chapter row and in
// the Versions sheet (lib/chapterCopies.ts sheetCopies), so the two never describe one copy in two ways.
import type { ChapterCopy } from '@/lib/chapterCopies';
import { t as tr } from '@/lib/i18n';

export function CopyTags({ copy: c }: { copy: Pick<ChapterCopy, 'endorsed' | 'colored' | 'stamped'> }) {
  return (
    <>
      {c.endorsed && <span data-copy-endorsed className="shrink-0 rounded-[4px] border border-accent/50 px-1 text-xs font-semibold uppercase tracking-wide text-accent">{tr('Endorsed')}</span>}
      {c.colored && <span data-copy-colored className="shrink-0 rounded-[4px] border border-amber-300/50 px-1 text-xs font-semibold uppercase tracking-wide text-amber-300">{tr('Colored')}</span>}
      {/* The source stamped its banner or logo on this copy's pages (Admin → Health → Source stamps). */}
      {c.stamped && <span data-copy-stamped title={tr('This source put its banner or logo on the pages')} className="shrink-0 rounded-[4px] border border-fog-500/50 px-1 text-xs font-semibold uppercase tracking-wide text-fog-400">{tr('Stamped')}</span>}
    </>
  );
}

/** A copy's page count, as both places print it: nothing for a copy whose count is unknown. */
export const copyPages = (pages: number): string => (pages > 0 ? (pages === 1 ? tr('1 page') : tr('{n} pages', { n: pages })) : '');
