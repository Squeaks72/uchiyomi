'use client';
// A series page's first screen in ONE request (fork, 2026-12-21; review item #11's leftover).
//
// Opening a series asked about 18 questions at once -- the series, its chapters, the listing, versions, volumes, follow
// state, kept copies, groups, starred chapters, talk counts, other titles, source names... A browser asks one server six at
// a time, so on a phone most of them waited in line and each paid its own round trip before the chapter rows could draw.
// bff routes/seriesFirstScreen.ts answers them all in one (it asks the real routes itself, as the caller).
//
// How the page gets them without being rewritten: every query on the page keeps its own key and its own queryFn. Before
// any of them asks (a layout effect runs before every useQuery subscribes), `prefetchFirstScreen` starts each covered
// query with a fetch that waits for the bundle and takes that query's answer out of it. A query mounting meanwhile finds
// its fetch already running and joins it, so it asks nothing of its own. After that the query is an ordinary one: the
// page's own queryFn is what a refetch runs, so web/lib/liveUpdates.ts (which names these same keys) refreshes each part
// from its own route exactly as before. A part the bundle could not give (left out as slow, an error, an old server)
// is asked for from its own route on the spot -- never worse than before.
//
// Only parts that are missing or stale are asked for: a series opened again within its parts' fresh windows asks
// nothing. The `staleMs` below are the page's own staleTimes for those queries.
import { useEffect, useLayoutEffect } from 'react';
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './api';
import { canDownload, useAuth } from './auth';
import { isDesktop } from './desktop';
import { fetchAllBooks } from './seriesBooks';
import { seriesTalkKey, talkWantedOf } from './comments';

/** Who is looking: which parts their page would ask for at all. */
export interface Viewer { isAdmin: boolean; canDownload: boolean; talk: boolean }

interface Part {
  /** The name the bff knows it by (bff routes/seriesFirstScreen.ts FIRST_SCREEN_PARTS). */
  name: string;
  /** The page's own query key for it. */
  key: (id: string) => QueryKey;
  /** The URL the page's own queryFn asks (and the bundle's answer is keyed by). */
  url: (id: string) => string;
  /** The page's staleTime for it. */
  staleMs: number;
  /** Whether this viewer's page asks for it. */
  when?: (v: Viewer) => boolean;
}

const DEFAULT_STALE = 30_000; // providers.tsx
const enc = encodeURIComponent;

// Not the versions list: the page asks for it after the rows, and it is the biggest answer (bff routes/seriesFirstScreen.ts).
/** Every part, in the bff's order. Pinned against the bff table and the page's own keys in test/seriesFirstScreen.test.ts. */
export const PARTS: Part[] = [
  { name: 'series', key: (id) => ['series', id], url: (id) => `/api/series/${id}`, staleMs: DEFAULT_STALE },
  { name: 'books', key: (id) => ['series-books', id], url: (id) => `/api/series/${id}/books?page=0&size=1000&sort=metadata.numberSort,asc`, staleMs: DEFAULT_STALE },
  { name: 'listing', key: (id) => ['series-listing', id], url: (id) => `/api/series/${id}/listing`, staleMs: DEFAULT_STALE },
  { name: 'volumes', key: (id) => ['series-volumes', id], url: (id) => `/api/series/${enc(id)}/volumes`, staleMs: 5 * 60_000 },
  { name: 'subscription', key: (id) => ['subscription', id], url: (id) => `/api/series/${enc(id)}/subscription`, staleMs: 30_000 },
  { name: 'kept', key: (id) => ['kept', id], url: (id) => `/api/series/${enc(id)}/kept`, staleMs: 15_000 },
  { name: 'groups', key: (id) => ['series-groups', id], url: (id) => `/api/series/${id}/groups`, staleMs: 30_000, when: (v) => !v.isAdmin },
  { name: 'scanlators', key: (id) => ['series-scanlators', id], url: (id) => `/api/admin/series/${id}/scanlators`, staleMs: 30_000, when: (v) => v.isAdmin },
  { name: 'versionBlocks', key: (id) => ['series-version-blocks', id], url: (id) => `/api/admin/series/${enc(id)}/version-blocks`, staleMs: DEFAULT_STALE, when: (v) => v.isAdmin },
  { name: 'comicsRun', key: (id) => ['comics-run', id], url: (id) => `/api/admin/comics/runs/${enc(id)}`, staleMs: DEFAULT_STALE, when: (v) => v.isAdmin },
  { name: 'stars', key: (id) => ['chapterStars', id], url: (id) => `/api/bookmarks?seriesId=${enc(id)}&kind=chapter`, staleMs: DEFAULT_STALE },
  { name: 'comments', key: (id) => [...seriesTalkKey(id)], url: (id) => `/api/series/${id}/comments`, staleMs: 60_000, when: (v) => v.talk },
  { name: 'otherTitles', key: (id) => ['other-titles', id], url: (id) => `/api/series/${enc(id)}/other-titles`, staleMs: 10 * 60_000 },
  { name: 'sources', key: () => ['sources'], url: () => '/api/sources', staleMs: 60_000, when: (v) => v.canDownload },
  { name: 'translate', key: () => ['translate-available'], url: () => '/api/translate', staleMs: 5 * 60_000 },
];

type Answer = { status: number; body?: unknown };
export type Bundle = { answers: Record<string, Answer> } | null;

/** A series id the routes take; anything else is left to the page's own queries. */
const ID = /^[A-Za-z0-9_-]{1,80}$/;

/** Whether `key` needs asking: nothing cached, or cached longer ago than `staleMs`, or marked stale -- and not being asked now. */
export function needsAsking(qc: QueryClient, key: QueryKey, staleMs: number, now = Date.now()): boolean {
  const s = qc.getQueryState(key);
  if (!s) return true;
  if (s.fetchStatus === 'fetching') return false;
  return s.data === undefined || s.isInvalidated || now - s.dataUpdatedAt >= staleMs;
}

/**
 * One part's answer from the bundle, as its own route would have given it. A refusal the route gave (403/404) is thrown as
 * the same ApiError `api()` throws, so the page reads it as before (a 404 series is "gone"); anything else the bundle
 * lacks is asked for from the route itself.
 */
export async function answerFrom(b: Bundle, url: string, get: (url: string) => Promise<any> = api): Promise<any> {
  const a = b?.answers?.[url];
  if (a && a.status === 200 && 'body' in a) return a.body;
  if (a && (a.status === 403 || a.status === 404)) throw new ApiError(a.status, '');
  return get(url);
}

/** The data the page's own queryFn would have produced for `part`, taken from the bundle. */
export function partData(part: Part, id: string, b: Bundle, get: (url: string) => Promise<any> = api): Promise<any> {
  // The chapters come through fetchAllBooks, as the page's own query (lib/seriesPrefetch.ts): page 0 from the bundle,
  // any further thousand (One Piece) from the route.
  if (part.name === 'books') return fetchAllBooks(id, (u) => answerFrom(b, u, get));
  return answerFrom(b, part.url(id), get);
}

/** The parts this viewer's page would ask for now, missing or stale in `qc`. */
export function partsToAsk(qc: QueryClient, id: string, v: Viewer, now = Date.now()): Part[] {
  return PARTS.filter((p) => (p.when ? p.when(v) : true) && needsAsking(qc, p.key(id), p.staleMs, now));
}

/**
 * Start every missing or stale part of series `id`'s first screen as one bundle request. Each part's query is started
 * with a fetch that takes its answer from the bundle; a query that mounts meanwhile joins that fetch. Returns the part
 * names asked for (none: nothing to ask).
 */
export function prefetchFirstScreen(qc: QueryClient, id: string, v: Viewer, get: (url: string) => Promise<any> = api): string[] {
  if (!ID.test(id)) return [];
  const parts = partsToAsk(qc, id, v);
  if (!parts.length) return [];
  // A failed bundle is not an error the page sees: every part then asks its own route.
  const bundle: Promise<Bundle> = get(`/api/series/${id}/first-screen?parts=${parts.map((p) => p.name).join(',')}`).catch(() => null);
  for (const p of parts) {
    let used = false;
    void qc.prefetchQuery({
      queryKey: p.key(id),
      // Once only: if this fetch is ever run again before the page's own query has replaced it, it asks the route.
      queryFn: () => {
        if (used) return partData(p, id, null, get);
        used = true;
        return bundle.then((b) => partData(p, id, b, get));
      },
      staleTime: 0,
    });
  }
  return parts.map((p) => p.name);
}

// Before every useQuery on the page subscribes (they do in passive effects), and quietly on the server render.
const useEarlyEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/** The series page's one call: its first screen asked for in one request whenever it opens a series. */
export function useSeriesFirstScreen(id: string): void {
  const qc = useQueryClient();
  const { status, user, isAdmin } = useAuth();
  const viewer: Viewer = { isAdmin, canDownload: canDownload(user), talk: !isDesktop() && talkWantedOf(user?.settings) };
  const sig = `${viewer.isAdmin}|${viewer.canDownload}|${viewer.talk}`;
  useEarlyEffect(() => {
    if (!id || status !== 'authed') return;
    prefetchFirstScreen(qc, id, viewer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qc, id, status, sig]);
}
