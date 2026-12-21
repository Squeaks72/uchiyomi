/**
 * Make main (v0.54.0): a series' main source, switched to one it already follows (POST
 * /api/admin/series/:id/main-source) -- the part with no React in it, so a test can hold the words and the rules.
 *
 * Until v0.54.0 nothing could change a series' main source. Find other sources only ADDED followers, so after a full
 * run aqua was still the main source of all 189 of the owner's series: every count, Library filter and sweep queue
 * still grouped them under a site that had been offline for a week. The Sources sheet now offers Make main on a
 * follower that works, and Replace does it for a whole source (components/ReplaceDialog.tsx).
 */
import { t as tr } from './i18n';
import type { SeriesSource } from './types';

/** A follower updates can use: working, or only cooling down for a while. */
export const usableStanding = (s: Pick<SeriesSource, 'standing'>): boolean => s.standing === 'usable' || s.standing === 'cooling';

/**
 * Whether a source row of the Sources sheet offers Make main: a followed source (never the main one) that works. A
 * server older than v0.54.0 sends no `standing`, and its sheet offers nothing it could not do.
 */
export const mayMakeMain = (s: Pick<SeriesSource, 'primary' | 'standing' | 'registered'>): boolean =>
  !s.primary && s.registered !== false && usableStanding(s);

/**
 * A refused Make main is said in the server's own words: its 409 carries the refusal as a code (`messageSaid`, bff
 * lib/said.ts `main.*`, the follow route's language sentences, 'renumber.checking' for a series being checked), which
 * `msgOf` words in the reader's language -- the Sources sheet's key and a Replace review's Make main alike.
 *
 * What Make main asks first, in one sentence: the new main source, and what becomes of the old one. The server keeps
 * the old main as a backup while it works (`old: 'auto'`) and drops it when it is switched off, failing or gone, so
 * the sentence says what the press will do.
 */
export function makeMainQuestion(next: Pick<SeriesSource, 'name'>, old: Pick<SeriesSource, 'name' | 'standing'> | null | undefined): string {
  const name = `⁨${next.name}⁩`;
  if (!old) return tr('Make {name} this series’ main source?', { name });
  const was = `⁨${old.name}⁩`;
  return usableStanding(old)
    ? tr('Make {name} this series’ main source? {old} is kept as a backup.', { name, old: was })
    : tr('Make {name} this series’ main source? {old} is dropped.', { name, old: was });
}

/** What a switch re-endorses (bff routes/admin.ts main-source `endorse`, lib/endorse.ts endorseReview). */
export interface MainSwitchEndorse {
  chapters: number;
  kept: { byHand: number; blocked: number; short: number; missing: number };
}

/**
 * The notice after Make main (2026-12-21): the new main, how many chapters take its version, and how many keep another and why --
 * endorsed by hand (those stand across a switch), its version ignored, a placeholder, or not on the new main at all. A server that
 * sends no `endorse` gets the old one-liner.
 */
export function mainSwitchedText(name: string, e: MainSwitchEndorse | null | undefined): string {
  const who = `⁨${name}⁩`;
  const head = tr('{name} is now the main source', { name: who });
  if (!e) return head;
  const parts: string[] = [];
  parts.push(e.chapters === 1 ? tr('1 chapter takes its version') : tr('{n} chapters take its version', { n: e.chapters }));
  const k = e.kept;
  if (k.byHand) parts.push(k.byHand === 1 ? tr('1 endorsed by hand is kept') : tr('{n} endorsed by hand are kept', { n: k.byHand }));
  if (k.missing) parts.push(k.missing === 1 ? tr('1 it does not have keeps its version') : tr('{n} it does not have keep their version', { n: k.missing }));
  if (k.blocked) parts.push(k.blocked === 1 ? tr('1 whose version you ignored is kept') : tr('{n} whose version you ignored are kept', { n: k.blocked }));
  if (k.short) parts.push(k.short === 1 ? tr('1 placeholder is not taken') : tr('{n} placeholders are not taken', { n: k.short }));
  return `${head}. ${parts.join(' · ')}.`;
}
