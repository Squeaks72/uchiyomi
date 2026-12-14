// The series page's chapter order (#408, @julieminer): Oldest or Newest first, one choice for every series. Stored on the
// account (`app_settings.data.chapterOrder`, PUT /api/settings), like the Library's sort, so it follows the reader to every
// device they sign in on. The series page reads it on its first paint (the shell waits for the account), so a series never
// opens in the other order for a moment. Oldest first unless the account chose Newest, as every series opened before.

import { continueChoice, type ContinueBook } from './continueLabel';

export type ChapterOrder = 'oldest' | 'newest';

/** Whether the account's chapter lists run oldest first. Newest first unless the account chose Oldest (the default since v0.110). */
export function chapterOrderAsc(settings: Record<string, unknown> | null | undefined): boolean {
  return settings?.chapterOrder === 'oldest';
}

// Fork (570f8e0a, restored 2026-12-08): a series the reader has read nothing in opens oldest first, so chapter 1 is the top
// row on the first page -- but only while the account has not chosen an order (Tim, 2026-12-14): an account that picked
// Oldest or Newest gets what it picked on every series. The order a series page shows is decided here, in this
// precedence (first that applies wins):
//
//   1. the page's own Oldest/Newest key, tapped on this visit -- the reader's word for what they are looking at now
//      (the tap is also saved as the account's order, #408, so from then on the account has chosen);
//   2. a series with nothing read in it, on an account with no order saved: oldest first (`nothingRead`);
//   3. the account's order (`chapterOrderAsc`).
//
// Step 2 is decided once per visit, when the chapters arrive: reading chapter 1 mid-visit does not turn the list over
// under the reader; the next visit to the series simply follows the account.

/** Whether nothing on the list is read: no chapter finished and none started (page 1 or later), tombstones included. */
export function nothingRead(books: readonly ContinueBook[]): boolean {
  // `continueChoice` with every chapter openable says `start` exactly when nothing is read -- `none` for an empty list,
  // which has nothing read either.
  const kind = continueChoice(books, () => true).kind;
  return kind === 'start' || kind === 'none';
}

/** Whether the account has chosen an order (Oldest or Newest saved), rather than running on the default. */
export function chapterOrderChosen(settings: Record<string, unknown> | null | undefined): boolean {
  return settings?.chapterOrder === 'oldest' || settings?.chapterOrder === 'newest';
}

/**
 * The order a series page shows, oldest first when true: the visit's tap, else an unread series' oldest first (only on an
 * account that has not chosen an order), else the account's.
 */
export function seriesChapterAsc(o: { tapped: boolean | null; unread: boolean; account: boolean; chosen: boolean }): boolean {
  if (o.tapped !== null) return o.tapped;
  if (o.unread && !o.chosen) return true;
  return o.account;
}
