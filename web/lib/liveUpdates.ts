// What a change on the server means for the screen: ONE map from "what changed" to every cached answer that draws it.
//
// Tim, 2026-12-21: "I selected 'mark previous as read' on a chapter record on a series page and expected the chapter listing
// to change and the rows to darken as read, but I needed to reload the page first. Make sure any content change that would
// change how content looks on the screen is responsive and shows the change on demand."
//
// Before this, every action listed the query keys it remembered by hand, each list a little different: Mark read refreshed
// the chapters, the series and Home, but not the Library's unread badges, the Keep reading hero, Updates or the collection
// rails; a download refreshed the chapters but not Health; and so on. Every one of those was a place that went on showing
// the old state until a reload. Now an action names WHAT changed (a `Change`), and `keysFor` -- the one table, pinned in
// test/liveUpdates.test.ts -- says which answers depend on it. `applyChange` refreshes them: the ones on screen are asked
// again at once, the rest are marked stale so the next page that draws them asks first.
//
// Two more pieces, both here so no caller does it its own way:
// - Read marks are OPTIMISTIC (`markBooks`): the rows darken, the series' counts and the Continue button move in the same
//   frame as the tap, the writes go out a few at a time (they used to go one after another, so marking 35 chapters showed
//   nothing for seconds), and anything the server refused is put back as it was.
// - Other tabs follow (`listenForChanges`): a change is also said on a BroadcastChannel, and every other tab of the same
//   account applies the same map. Other devices catch up the way they already did, on focus and reconnect (providers.tsx).
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { api, getCurrentUser } from './api';
import type { Book, Page, Series } from './types';

export type Change =
  /** Read state or progress on chapters of one series (Mark read/unread/previous/all, the reader, a select-mode mark). */
  | { kind: 'read'; seriesId: string }
  /** The chapters of a series themselves: download, delete, fetch, ignore/un-ignore a version, endorse, main source, hide. */
  | { kind: 'chapters'; seriesId: string }
  /** What a series is or says: rating, follow/unfollow a source, details, cover, subscription, favourite, privacy. */
  | { kind: 'series'; seriesId: string }
  /** What is in the library and where, or what whole series say: add, remove, move, file, hide, a card's or the Library's
   * bulk Mark read/unread, favourite; no ids = any series. */
  | { kind: 'library'; seriesIds?: string[] }
  /** A reader's own stars on a series. Its page already shows them (RatingsPanel is optimistic); everywhere else follows. */
  | { kind: 'rating'; seriesId: string }
  /** A series taken out of Keep reading, or put back. */
  | { kind: 'keep-reading' }
  /** Lists and collections, and which series are in them. */
  | { kind: 'collections'; collectionId?: string; seriesId?: string }
  /** A source switched on or off, a source's settings, an extension. */
  | { kind: 'sources' }
  /** Health's findings: a fix applied, an Undo, an ignore, a Re-check. */
  | { kind: 'health'; seriesId?: string }
  /** An account or server setting that can change what any page draws (Show 18+, the adult filter, libraries). */
  | { kind: 'settings' };

/** Every answer that draws read state anywhere: rows, counts, Continue, Keep reading, Home, Library badges, Updates. */
const READ_EVERYWHERE: QueryKey[] = [
  ['home'], ['hero'], ['library'], ['collection'], ['updates'], ['history'], ['stats'], ['keep-reading-hidden'],
  ['favorites'], ['foryou'], ['because'], ['loved'], ['search'], ['search-all'],
];
/** Health's own answers. */
const HEALTH: QueryKey[] = [['health-summary'], ['admin-health'], ['repair-proposals'], ['repair-journal'], ['admin-health-history'], ['endorse-backfill']];

/** The query keys that draw what `c` changed. Prefix keys: `['series', id]` covers `['series', id, …]` too. */
export function keysFor(c: Change): QueryKey[] {
  switch (c.kind) {
    case 'read': {
      const id = c.seriesId;
      return [['series-books', id], ['series', id], ['series-listing', id], ['reader-upnext', id], ['reading-pace', id], ...READ_EVERYWHERE];
    }
    case 'chapters': {
      const id = c.seriesId;
      return [
        ['series-books', id], ['series', id], ['series-listing', id], ['series-versions', id], ['series-groups', id],
        ['series-scanlators', id], ['series-removed', id], ['series-version-blocks', id], ['series-hidden', id], ['series-gaps', id],
        ['series-volumes', id], ['kept', id], ['reader-upnext', id], ['chapters-unlisted', id],
        ['source-jobs'], ...READ_EVERYWHERE, ...HEALTH,
      ];
    }
    case 'series': {
      const id = c.seriesId;
      return [
        ['series', id], ['series-groups', id], ['series-listing', id], ['series-scanlators', id], ['kept', id], ['subscription', id],
        ['featured'], ['favorite-ids'], ['subscriptions'], ['follow-notify'], ['source-jobs'], ...READ_EVERYWHERE,
      ];
    }
    case 'library':
      return [
        ...seriesKeys(c.seriesIds, ['series', 'series-books', 'series-listing']),
        ['collections'], ['lists-all'], ['featured'], ['favorite-ids'], ['libraries'], ['genres-overview'], ['genre-names'],
        ['member-search'], ['source-browse'], ['src-latest'], ['discover-trending'], ['discover-because'], ['trending'],
        ...READ_EVERYWHERE, ...HEALTH,
      ];
    case 'rating':
      // Not ['series', id]: the panel holds the new stars already, and a refetch racing a second tap would show the first.
      return [['rated'], ...READ_EVERYWHERE];
    case 'keep-reading':
      return [['home'], ['hero'], ['keep-reading-hidden']];
    case 'collections':
      return [
        ['collections'], ['lists-all'], ['collection'], ['home'], ['reading-order-next'],
        ...(c.seriesId ? [['series', c.seriesId] as QueryKey] : []),
      ];
    case 'sources':
      return [
        ['sources'], ['admin-sources'], ['ext-status'], ['ext-sources'], ['ext-installed'], ['src-list'], ['src-detail'],
        ['source-jobs'], ['turn-off-preview'], ['series'], ['series-groups'], ['series-listing'], ['library', 'sources'], ...HEALTH,
      ];
    case 'health':
      return [...HEALTH, ...(c.seriesId ? keysFor({ kind: 'chapters', seriesId: c.seriesId }) : [['series'], ['series-books'], ['series-listing'], ['library'], ['home']])];
    case 'settings':
      // Anything may draw differently: every cached answer is stale (only the ones on screen are asked again).
      return [[]];
  }
}

/** `['<name>', id]` for each id and name, or `['<name>']` (every series) when the ids are not known. */
function seriesKeys(ids: string[] | undefined, names: string[]): QueryKey[] {
  if (!ids?.length) return names.map((n) => [n]);
  return ids.flatMap((id) => names.map((n) => [n, id]));
}

/** The keys of several changes, each once (by its JSON). A wider prefix does not swallow a narrower one: both are cheap. */
export function keysForAll(changes: Change[]): QueryKey[] {
  const seen = new Map<string, QueryKey>();
  for (const c of changes) for (const k of keysFor(c)) seen.set(JSON.stringify(k), k);
  return [...seen.values()];
}

const CHANNEL = 'yomi-changes';
let channel: BroadcastChannel | null | undefined;
function bus(): BroadcastChannel | null {
  if (channel !== undefined) return channel;
  channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);
  // Node has BroadcastChannel too (the tests): it must not hold the process open.
  (channel as unknown as { unref?: () => void } | null)?.unref?.();
  return channel;
}

/** Refresh everything that draws `changes`, here and in this account's other tabs. Resolves once the visible ones have their answers. */
export async function applyChange(qc: QueryClient, ...changes: Change[]): Promise<void> {
  try { bus()?.postMessage({ owner: getCurrentUser(), changes }); } catch { /* a closed channel: this tab still refreshes */ }
  await invalidate(qc, changes);
}

/**
 * `applyChange` without asking anything again now: every answer that draws the change is only marked stale, so the page
 * that draws it asks as it mounts. For a stream of small changes on a page that does not draw them -- the reader's progress
 * pings, every page turn. `tell` says it to the other tabs as well (the reader does for a finished chapter).
 */
export function markStale(qc: QueryClient, changes: Change[], tell = false): void {
  if (tell) { try { bus()?.postMessage({ owner: getCurrentUser(), changes }); } catch { /* ignore */ } }
  void invalidate(qc, changes, 'none');
}

function invalidate(qc: QueryClient, changes: Change[], refetchType: 'active' | 'none' = 'active'): Promise<unknown> {
  const keys = keysForAll(changes);
  if (keys.some((k) => k.length === 0)) return qc.invalidateQueries({ refetchType });
  return Promise.all(keys.map((queryKey) => qc.invalidateQueries({ queryKey, refetchType })));
}

/** Another tab's changes, applied here (the same account only). Mounted once, in providers.tsx; returns the cleanup. */
export function listenForChanges(qc: QueryClient): () => void {
  const ch = bus();
  if (!ch) return () => {};
  const on = (e: MessageEvent) => {
    const d = e.data as { owner?: string | null; changes?: Change[] } | null;
    if (!d || !Array.isArray(d.changes) || !d.owner || d.owner !== getCurrentUser()) return;
    void invalidate(qc, d.changes);
  };
  ch.addEventListener('message', on);
  return () => ch.removeEventListener('message', on);
}

/** `applyChange` bound to this tree's client. */
export function useApplyChange(): (...changes: Change[]) => Promise<void> {
  const qc = useQueryClient();
  return useCallback((...changes: Change[]) => applyChange(qc, ...changes), [qc]);
}

// ---- optimistic read marks ----

/** A chapter's progress once marked: read is its last page, unread is page 0 (what the reader's Continue reads as unread). */
export function markedProgress(b: Book, completed: boolean): { page: number; completed: boolean } {
  return { page: completed ? b.media?.pagesCount || 1 : 0, completed };
}

type ReadState = 'read' | 'reading' | 'unread';
const stateOf = (b: Book): ReadState => (b.readProgress?.completed ? 'read' : b.readProgress && b.readProgress.page >= 1 ? 'reading' : 'unread');
type Counts = Pick<Series, 'booksReadCount' | 'booksUnreadCount' | 'booksInProgressCount'>;
const FIELD: Record<ReadState, keyof Counts> = { read: 'booksReadCount', unread: 'booksUnreadCount', reading: 'booksInProgressCount' };

/** The counts with chapters moved between states: each move takes one from `from` and adds one to `to`. Pure. */
function shifted(counts: Counts, moves: { from: ReadState; to: ReadState }[]): Counts {
  const next: Counts = { booksReadCount: counts.booksReadCount ?? 0, booksUnreadCount: counts.booksUnreadCount ?? 0, booksInProgressCount: counts.booksInProgressCount ?? 0 };
  for (const { from, to } of moves) {
    if (from === to) continue;
    next[FIELD[from]] = Math.max(0, next[FIELD[from]] - 1);
    next[FIELD[to]] += 1;
  }
  return next;
}

/**
 * The series' counts after the chapters in `changed` moved from their own state to `completed`: what the header's
 * "N unread" and the Library badge say. Pure, so the test can hold it.
 */
export function countsAfter(series: Counts, changed: Book[], completed: boolean): Counts {
  return shifted(series, changed.map((b) => ({ from: stateOf(b), to: completed ? 'read' : 'unread' })));
}

/**
 * How the viewer's own unread count (`yomi.unread`, what the header and the Library card say first: every chapter not
 * finished) moves when `books` are marked `completed`. Pure.
 */
export function unreadDelta(books: Book[], completed: boolean): number {
  let d = 0;
  for (const b of books) {
    const was = !!b.readProgress?.completed;
    if (completed && !was) d--;
    else if (!completed && was) d++;
  }
  return d;
}
const withUnread = (s: Series, delta: number): Series =>
  (s.yomi && typeof s.yomi.unread === 'number' ? { ...s, yomi: { ...s.yomi, unread: Math.max(0, s.yomi.unread + delta) } } : s);

/** The chapter list with `ids` marked. Pure. */
export function booksMarked(page: Page<Book>, ids: Set<string>, completed: boolean): Page<Book> {
  return {
    ...page,
    content: page.content.map((b) => (ids.has(b.id)
      ? { ...b, readProgress: { ...(b.readProgress ?? {}), ...markedProgress(b, completed), lastModified: new Date().toISOString() } }
      : b)),
  };
}

/**
 * Show `books` as `completed` at once on every cached answer of their series that draws them (its chapter list and its
 * counts). Returns the undo: put back the books named (or all of them) as they were before.
 */
export function patchRead(qc: QueryClient, seriesId: string, books: Book[], completed: boolean): (ids?: string[]) => void {
  const booksKey = ['series-books', seriesId], seriesKey = ['series', seriesId];
  const before = new Map(books.map((b) => [b.id, b]));
  const ids = new Set(before.keys());
  void qc.cancelQueries({ queryKey: booksKey, exact: true });
  qc.setQueryData<Page<Book>>(booksKey, (old) => (old ? booksMarked(old, ids, completed) : old));
  const delta = unreadDelta(books, completed);
  qc.setQueryData<Series>(seriesKey, (old) => (old && typeof old.booksReadCount === 'number'
    ? withUnread({ ...old, ...countsAfter(old, books, completed) }, delta) : old));
  return (only?: string[]) => {
    const back = (only ?? [...ids]).map((id) => before.get(id)).filter((b): b is Book => !!b);
    if (!back.length) return;
    const backIds = new Set(back.map((b) => b.id));
    qc.setQueryData<Page<Book>>(booksKey, (old) => (old ? { ...old, content: old.content.map((b) => (backIds.has(b.id) ? before.get(b.id) ?? b : b)) } : old));
    const to: ReadState = completed ? 'read' : 'unread';
    qc.setQueryData<Series>(seriesKey, (old) => (old && typeof old.booksReadCount === 'number'
      ? withUnread({ ...old, ...shifted(old, back.map((b) => ({ from: to, to: stateOf(b) }))) }, -unreadDelta(back, completed)) : old));
  };
}

/** Run `work` over `items`, `width` at a time; resolves to the items whose work threw. */
export async function pool<T>(items: T[], width: number, work: (item: T) => Promise<unknown>): Promise<T[]> {
  const failed: T[] = [];
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const item = items[next++];
      try { await work(item); } catch { failed.push(item); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, lane));
  return failed;
}

/** How many progress writes go out at once: enough to make a long mark quick, few enough not to crowd the reader's pages. */
export const MARK_WIDTH = 6;

/**
 * Mark chapters of one series read or unread the way the series page does: on screen at once, written `MARK_WIDTH` at a
 * time through the progress endpoint the reader uses (`silent`, so a bulk mark is not "read this week"), anything refused
 * put back, then every answer that draws read state refreshed. Resolves to how many writes failed.
 */
export async function markBooks(qc: QueryClient, seriesId: string, books: Book[], completed: boolean, actor: string): Promise<number> {
  if (!books.length) return 0;
  const undo = patchRead(qc, seriesId, books, completed);
  const failed = await pool(books, MARK_WIDTH, async (b) => {
    if (getCurrentUser() !== actor) throw new Error('account changed');
    await api(`/api/books/${b.id}/progress`, {
      method: 'PUT',
      expectedOwnerId: actor,
      json: { ...markedProgress(b, completed), seriesId, silent: true },
    });
  });
  if (failed.length) undo(failed.map((b) => b.id));
  await applyChange(qc, { kind: 'read', seriesId });
  return failed.length;
}
