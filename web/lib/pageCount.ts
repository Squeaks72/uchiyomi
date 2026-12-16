/**
 * A chapter's page count on its row (2026-12-16, fork): "24 p", and a chapter of one or two pages marked, because that is
 * what a failed download or a placeholder looks like (Frieren's one-page chapter 148). A chapter on the server says what
 * its file holds; one that is only listed says what the source's engine reports, when it reports more than nothing
 * (Suwayomi's pageCount is -1 until a chapter is opened, and the server sends nothing then). Unknown draws nothing.
 */
import { t as tr } from './i18n';

/** At or below this many pages a chapter is marked short on its row: the server's Health card asks the same (1 to 2). */
export const SHORT_PAGES = 2;

export interface PagesLabel { text: string; full: string; short: boolean }

export function pagesLabel(n: number | null | undefined): PagesLabel | null {
  const p = Number(n);
  if (!Number.isFinite(p) || p <= 0) return null;
  const count = Math.round(p);
  return {
    text: tr('{n} p', { n: count }),
    full: count === 1 ? tr('1 page') : tr('{n} pages', { n: count }),
    short: count <= SHORT_PAGES,
  };
}
