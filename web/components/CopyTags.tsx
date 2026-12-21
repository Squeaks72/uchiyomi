// The squared tags on one copy of a chapter -- Endorsed, Colored, Stamped -- drawn the same in the accordion under a chapter row and in
// the Versions sheet (lib/chapterCopies.ts sheetCopies), so the two never describe one copy in two ways.
import type { ChapterCopy } from '@/lib/chapterCopies';
import { ignoredWhy } from '@/lib/chapterRows';
import { t as tr } from '@/lib/i18n';
import { IcEyeOff } from '@/components/icons';

/**
 * A version an admin ignored (Ignore this version, 2026-12-21): the copy tags' squared shape, so it reads as a fact about the copy, with
 * an eye-off mark and the word -- never colour alone -- and the reason as its tooltip and for a screen reader. fog-300 on every tone's
 * page and card surfaces is 8:1 or more (app/globals.css), and the row around it is dimmed by colour tokens, never by opacity.
 */
export function IgnoredTag() {
  const why = ignoredWhy();
  return (
    <span data-copy-ignored title={why}
      className="inline-flex shrink-0 items-center gap-1 rounded-[4px] border border-dashed border-fog-500/70 px-1 text-xs font-semibold uppercase tracking-wide text-fog-300">
      <IcEyeOff aria-hidden width={11} height={11} className="shrink-0" />
      <span aria-hidden>{tr('Ignored')}</span><span className="sr-only">{why}</span>
    </span>
  );
}

export function CopyTags({ copy: c }: { copy: Pick<ChapterCopy, 'endorsed' | 'colored' | 'stamped' | 'ignored'> }) {
  return (
    <>
      {c.ignored && <IgnoredTag />}
      {/* An ignored version is the endorsed file no longer: it says Ignored alone. */}
      {c.endorsed && !c.ignored && <span data-copy-endorsed className="shrink-0 rounded-[4px] border border-accent/50 px-1 text-xs font-semibold uppercase tracking-wide text-accent">{tr('Endorsed')}</span>}
      {c.colored && <span data-copy-colored className="shrink-0 rounded-[4px] border border-amber-300/50 px-1 text-xs font-semibold uppercase tracking-wide text-amber-300">{tr('Colored')}</span>}
      {/* The source stamped its banner or logo on this copy's pages (Admin → Health → Source stamps). */}
      {c.stamped && <span data-copy-stamped title={tr('This source put its banner or logo on the pages')} className="shrink-0 rounded-[4px] border border-fog-500/50 px-1 text-xs font-semibold uppercase tracking-wide text-fog-400">{tr('Stamped')}</span>}
    </>
  );
}

/** A copy's page count, as both places print it: nothing for a copy whose count is unknown. */
export const copyPages = (pages: number): string => (pages > 0 ? (pages === 1 ? tr('1 page') : tr('{n} pages', { n: pages })) : '');
