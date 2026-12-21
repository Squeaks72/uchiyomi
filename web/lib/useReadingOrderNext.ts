'use client';
// "Next in reading order" at a chapter's end (fork, 2026-12-21; reading orders came in a1598521).
//
// A reading order (a list's chapter order, bff collection_order) can run across series: an event's tie-ins, a crossover,
// the order a story is best read in. The reader's own next chapter is the series' next number; at the end of a chapter
// that is in an order, this offers the order's next entry beside it (bff GET /api/books/:id/reading-orders). Out of the
// reader page (upstream's, edited several times a week) like lib/useReaderAuto.ts: the page makes one call and draws one
// key (components/ReadingOrderNext.tsx).
//
// Asked only once the chapter's end is reached -- most chapters are in no order, and every chapter open asking would be a
// request for nothing -- and kept per chapter. Not offered when the order's next IS the reader's next chapter (that one is
// on its way already), nor offline.
import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { useAuth } from './auth';

export interface OrderStep {
  listId: string;
  listName: string;
  position: number;
  total: number;
  next: { position: number; bookId: string; seriesId: string; seriesTitle: string; number: string; bookTitle: string | null; read: boolean } | null;
  skipped: number;
}

/** The query key (liveUpdates' 'collections' change refreshes every one: an order edited, a list shared or unshared). */
export const readingOrderNextKey = (bookId: string) => ['reading-order-next', bookId] as const;

/**
 * The steps worth offering: one per order that has a next entry, without the reader's own next chapter (already coming),
 * and each next chapter once (two orders that agree are one offer).
 */
export function offeredSteps(steps: readonly OrderStep[] | undefined, readerNextId: string | null | undefined): OrderStep[] {
  const seen = new Set<string>();
  const out: OrderStep[] = [];
  for (const s of steps ?? []) {
    const id = s.next?.bookId;
    if (!id || id === readerNextId || seen.has(id)) continue;
    seen.add(id);
    out.push(s);
  }
  return out;
}

/** What "Next in reading order" offers for the chapter being read: nothing until its end is reached. */
export function useReadingOrderNext({ bookId, atEnd, readerNextId }: { bookId: string | null | undefined; atEnd: boolean; readerNextId: string | null | undefined }): OrderStep[] {
  const { status } = useAuth();
  const { data } = useQuery({
    queryKey: readingOrderNextKey(bookId ?? ''),
    queryFn: () => api<{ content: OrderStep[] }>(`/api/books/${encodeURIComponent(bookId!)}/reading-orders`),
    enabled: !!bookId && atEnd && status === 'authed',
    staleTime: 5 * 60_000,
    retry: false,
  });
  return atEnd ? offeredSteps(data?.content, readerNextId) : [];
}
