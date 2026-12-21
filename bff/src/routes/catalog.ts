import { sharedActivitySql } from '../lib/contentScope';
import { chosenVersion } from '../lib/bookVersionsRead';
import { numKey } from '../lib/postingOrder';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { q, one } from '../lib/db';
import { cleanLibraryReader } from '../lib/libraryReader';
import { junkPagesFor, setPageOverride } from '../lib/junkPages';
import { panelsFor } from '../lib/panelJob';
import { spreadsFor } from '../lib/spreadMeasure';
import { marksFor, marksJson, setMark } from '../lib/spreadMarks';
import { komgaImage } from '../lib/komga';
import { otherTitlesFor } from '../lib/otherTitles';
import { similarFacets, similarFor, MAX_SELECTED } from '../lib/anilistSimilar';
import { searchAniListPicks } from '../lib/anilist';
import { adultOk } from '../lib/anilistRelated';
import { NO_SIGNALS, railOf, rankMoreLikeThis, signalsFor } from '../lib/moreLikeThis';
import { linkSeriesWith } from '../lib/trackers';
import { logAudit } from '../lib/audit';
import { content as komga, NATIVE_PROGRESS, OWNED } from '../lib/backend';
import { booksByIdsFor, seriesByIdsFor } from '../lib/byIds';
import { UnsupportedFilter, owned } from '../lib/ownedCatalog';
import { cleanDescription } from '../lib/htmlText';
import { viewCtxFor, SYSTEM_CTX, type ViewCtx, hideAdult, browsableIds, browsable, Params, adultFilterConfigured, adultHidingOn, seriesVisible } from '../lib/visibility';

/** The viewer attached by the preHandler above. */
const vc = (req: FastifyRequest): ViewCtx => (req as any).viewCtx as ViewCtx;
import { dominantHex } from '../lib/color';
import { runtime } from '../lib/runtime';
import { scheduleHealthSummaryRefresh } from '../lib/healthSummary';
import { sourceLabel } from '../lib/health';
import { actsAsAdmin, authenticate, roleOf, userIdOf } from '../lib/auth';
import { warmHeroBackdrops } from './images';
import { writeProgress, reachedEnd } from '../lib/progress';
import { onDeckPicks, keepReadingHidden, type DeckPick } from '../lib/onDeck';
import { checkBookFile } from '../lib/missingFile';
import { enrichSeries, newSinceSeen, seenCounts, seriesSeen } from '../lib/enrich';
import { queueTitleLogos } from '../lib/titleArt';
import { seriesSourcesFor } from '../lib/seriesSources';
import { readSeriesPrefs, effectivePrefsFor } from '../lib/scanlatorPrefs';
import { listingFor, type ListingCopy } from '../lib/seriesListing';
import { archiveSummaryFor } from '../lib/archive';
import { chapterName } from '../lib/naming';
import { numberingSummary } from '../lib/numbering';
import { markNumbers, unmarkNumbers, LISTING_MARK_MAX } from '../lib/listingProgress';
import { pushSeriesProgressAsync } from '../lib/trackers';
import { ghostsEnabled } from '../lib/komgaGhosts';
import { deletedAsGhostsOn } from '../lib/deletedGhosts';
import { groupStats, type StatCopy } from '../lib/groupStats';
import { groupsOf, normGroup } from '../lib/releases';
import { getSource } from '../lib/sources';
import { cleanSourceOrder } from '../lib/sourcePrefs';
import { editionInfo } from '../lib/editions';
import { effectiveLang, seriesLanguage } from '../lib/seriesLang';
import { copyLang, languageRulesFor, type LanguageRules } from '../lib/copyLanguage';
import { isOwnFile } from '../lib/chapterFile';
import { DL_ROOT, LIBRARY_ROOT, lastScanFailure, lastScanReport, scanProgress, scanRunning } from '../lib/library';
import { noticeBook, noticeListed, noticesShortOnly } from '../lib/noticeChapters';
import { noticeTypes, hiddenCount } from '../lib/noticeSettings';
import { relatedFor } from '../lib/anilistRelated';
import { seriesGaps } from '../lib/seriesGaps';
import { favoriteOrder } from '../lib/favorites';
import { followedIds } from '../lib/follow';
import { runSweep } from '../lib/updater';
import { join } from 'node:path';
import { refreshVolumes, setManual, volumesFor } from '../lib/volumes';
import { setWaitsForVolumes, waitsForVolumes } from '../lib/volumes/watch';
import { parseManual } from '../lib/volumes/units';



// Per-user tracking: the admin reads native Komga progress (so nothing resets and it stays in sync
// with other Komga clients); sub-accounts get fully independent progress from read_progress.
async function userProgress(userId: string, bookIds: string[]): Promise<Map<string, { page: number; completed: boolean }>> {
  if (!bookIds.length) return new Map();
  const rows = await q<{ book_id: string; page: number; completed: boolean }>(
    'SELECT book_id, page, completed FROM read_progress WHERE user_id = $1 AND book_id = ANY($2)',
    [userId, bookIds],
  );
  return new Map(rows.map((r) => [r.book_id, { page: r.page, completed: r.completed }]));
}

function overlay(books: any[], map: Map<string, { page: number; completed: boolean }>): any[] {
  return books.map((b) => {
    const p = map.get(b.id);
    return { ...b, readProgress: p ? { page: p.page, completed: p.completed } : null };
  });
}

/** Apply this user's reading state to a set of Komga books (no-op for admin = native Komga state). */
async function booksForUser(req: FastifyRequest, books: any[]): Promise<any[]> {
  if ((NATIVE_PROGRESS && actsAsAdmin(req)) || !books.length) return books;
  return overlay(books, await userProgress(userIdOf(req), books.map((b) => b.id)));
}



const searchBody = z.object({
  query: z.string().optional(),
  sort: z.string().optional(),
  page: z.coerce.number().int().min(0).default(0),
  size: z.coerce.number().int().min(1).max(100).default(40),
  condition: z.any().optional(),
  // v0.52.0 (#72): one card per work, the edition this viewer read last (lib/ownedCatalog.ts collapsedSearch).
  collapseEditions: z.boolean().optional(),
});

/**
 * Where a chapter's file is on the server, for an admin (#136): the root it was found under (or the read library,
 * as OPDS resolves a row with none) and its path below it, in the platform's own separators -- what Explorer or a
 * shell takes. One query for the page of chapters.
 */
async function bookPaths(ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = await q<{ id: string; root: string | null; file: string }>('SELECT id, root, file FROM lib_books WHERE id = ANY($1)', [ids]).catch(() => []);
  return new Map(rows.map((r) => [r.id, join(r.root || LIBRARY_ROOT, r.file)]));
}

const progressBody = z.object({
  page: z.coerce.number().int().min(0),
  completed: z.boolean().default(false),
  seriesId: z.string().optional(),
  deviceId: z.string().max(128).optional(),
  // manual mark-as-read: update read_progress but skip the reading_events append, so bulk-marking a
  // backlog doesn't inflate the weekly leaderboard / stats (events = chapters actually read in the app)
  silent: z.boolean().default(false),
  // When the event actually happened, in client ms. The offline outbox replays events minutes or days after
  // the fact, and without this the server cannot tell a queued page-12 from a live one and lets it overwrite
  // a position the reader has since moved well past. Absent means "now", which is every live ping.
  at: z.coerce.number().int().positive().optional(),
  // v0.61.0: read under Incognito reading. The account's switch is the server's own to read (lib/progress.ts); this is
  // for a chapter read while it was on and sent after it went off -- the offline outbox, a retried page turn.
  incognito: z.boolean().optional(),
});

const forYouCache = new Map<string, { ts: number; pool: any[] }>();

/** Raw recommendation pool from the genres of what the user favorites + finishes (cached 10m). */
async function tasteRecs(req: FastifyRequest): Promise<any[]> {
  const uid = userIdOf(req);
  // Keyed by the reveal state as well as the user: the pool is built from filtered queries, so a pool built
  // while 18+ was revealed would otherwise be handed straight back after it was hidden again.
  const key = `${uid}:${vc(req).hideAdultLibraries ? 'safe' : 'all'}`;
  const cached = forYouCache.get(key);
  if (cached && Date.now() - cached.ts < 10 * 60 * 1000) {
    // Re-judged for THIS request: the pool was built under the grants and age cap the member had then, and an admin
    // may have narrowed them since (or moved or re-rated a series). Without this For you and Featured kept listing a
    // series the member had just lost, name and summary included, for up to ten minutes. Reintroduce by returning
    // cached.pool: "For you drops a series the member just lost" in visibilityGaps.int.test.ts still lists it.
    const ok = new Set(await browsableIds(cached.pool.map((s: any) => s.id), vc(req)));
    return cached.pool.filter((s: any) => ok.has(s.id));
  }
  const favIds = (await q<{ series_id: string }>('SELECT series_id FROM favorites WHERE user_id = $1', [uid])).map((r) => r.series_id);
  const doneIds = (await q<{ series_id: string }>('SELECT DISTINCT series_id FROM read_progress WHERE user_id = $1 AND completed = true', [uid])).map((r) => r.series_id);
  const sourceIds = Array.from(new Set([...favIds, ...doneIds])).slice(0, 30);
  const sources = (await Promise.all(sourceIds.map((id) => komga.series(vc(req), id).catch(() => null)))).filter(Boolean) as any[];
  const counts = new Map<string, number>();
  for (const s of sources) for (const g of s.metadata?.genres ?? []) counts.set(g, (counts.get(g) ?? 0) + 1);
  const topGenres = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map((e) => e[0]);
  let pool: any[];
  if (topGenres.length) {
    const res = await komga.searchSeries(vc(req), { condition: { anyOf: topGenres.map((g) => ({ genre: { operator: 'is', value: g } })) } }, 0, 60);
    pool = res.content;
  } else {
    pool = (((await komga.seriesUpdated(vc(req), 0, 40).catch(() => ({ content: [] }))) as any).content) ?? [];
  }
  const exclude = new Set([...favIds, ...doneIds]);
  pool = pool.filter((s) => !exclude.has(s.id));
  forYouCache.set(key, { ts: Date.now(), pool });
  return pool;
}

// How many series the Continue Reading rail carries. 20 hid 33 of the heaviest user's 53 in progress.
const ON_DECK_LIMIT = 60;
/** v0.61.0: how many series Pick back up offers; a rail of things you put down should not be a backlog. */
const PICK_UP_LIMIT = 20;

/**
 * How long POST /api/refresh waits for the library scan before it answers that the scan is still running (v0.55.6):
 * under every proxy's own limit (nginx 60 s, Cloudflare 100 s), over a small library's whole scan. Read when asked,
 * so a test can shorten it.
 */
const refreshFirstAnswerMs = (): number => Number(process.env.REFRESH_FIRST_ANSWER_MS) || 15_000;
/** How old the last scan must be before Home's scan on open runs one (admins only). */
const AUTO_SCAN_EVERY_MS = 60 * 60_000;

export default async function catalogRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authenticate);
  // Resolve the viewer once per request. Everything below reads it rather than deriving its own, so there
  // is one decision about what this person may see instead of a predicate each handler has to remember.
  app.addHook('preHandler', async (req) => {
    (req as any).viewCtx = await viewCtxFor(userIdOf(req), roleOf(req), { hideAdult: hideAdult(req) });
  });

  app.get('/api/libraries', async (req) => komga.libraries(vc(req)));

  // Whether "Show 18+" would reveal anything beyond 18+ libraries: an admin-named genre or source. The
  // toggle renders only where there is something to reveal, and `/api/libraries` can only say that about
  // libraries -- so without this, an install whose only adult content is a genre on the 18+ filter hid it
  // with no off switch on the Library or Home page. A boolean, never the lists themselves.
  // `hiding` (#406): whether this server hides 18+ at all. Off, there is nothing to reveal, `configured` is false, and
  // the web app drops every Show 18+ button and the banner.
  app.get('/api/adult-filter', async (req) => {
    const ctx = await viewCtxFor(userIdOf(req), roleOf(req), { hideAdult: true });
    return { configured: adultFilterConfigured(ctx), hiding: adultHidingOn() };
  });

  // No re-sort. SQL already ordered these by the database collation; sorting again in JS is byte order, so
  // every lowercase genre jumped to the end of the grid after every uppercase one.
  app.get('/api/genres', async (req) => ({ content: await komga.genres(vc(req)) }));

  // The same list, with the numbers and the cover ids the browse page needs to be worth looking at.
  //
  // Deliberately not cached. The obvious cache key is the user id, which is what the recommendation pool
  // above uses -- but this result depends on the whole ViewCtx (which libraries they hold, what age cap
  // they carry), so a key that omits those serves one member's genre list to another the moment either
  // changes. It is a single aggregate over lib_series that never touches lib_books, so the query is cheap
  // enough that the correct cache is no cache.
  app.get('/api/genres/overview', async (req) => {
    const n = Math.max(1, Math.min(8, Number((req.query as { covers?: string }).covers) || 4));
    return { content: await komga.genreOverview(vc(req), n) };
  });

  // The sources the viewer's library comes from, with how many series each is the main source of and how
  // many read from it at all: the library's "Main source" and "Any source" filters. Empty on a Komga
  // backend, which has no notion of a source -- the filters then do not render, and never send a condition
  // Komga would refuse. Each source is named as Health and Providers name it (#115): the registered adapter, then
  // the name the engine gave an extension source that is not loaded now, then the id. A source that is only ever
  // followed, never a main source, read as a raw `sw:4709…` while the engine was down or the source was off.
  // `none` (#149): the series with no main source at all, the Main source filter's "No source" -- counted over the same
  // series as the rest. Beside `content` rather than a row of it: a row is a source, and no id can mean "none" (a site
  // added by address takes its id from its name). Never counted on Komga, so the chip never offers a condition there.
  app.get('/api/library/sources', async (req) => {
    if (!OWNED) return { content: [], none: 0 };
    const [rows, none] = await Promise.all([owned.librarySources(vc(req)), owned.seriesWithoutSource(vc(req))]);
    return {
      content: rows.map((r) => ({ id: r.id, name: sourceLabel(r.id, r.engine_name), main: r.main, any: r.any, installed: !!getSource(r.id) })),
      none,
    };
  });

  // What everyone in the household is reading (cross-user, last 14 days).
  app.get('/api/trending', async (req) => {
    // Over-fetch, then filter, then take twelve. The LIMIT used to run BEFORE the per-id visibility check,
    // so the rail quietly came back short for anyone who could not see one of the twelve -- and now also for
    // anyone hiding 18+.
    const rows = await q<{ series_id: string }>(
      `SELECT e.series_id FROM reading_events e LEFT JOIN lib_series s ON s.id=e.series_id WHERE e.origin='web' AND ${sharedActivitySql('s','e')} AND e.created_at > now() - interval '14 days'
       GROUP BY series_id ORDER BY count(*) DESC LIMIT 60`,
    );
    // 2026-12-02: how many people read in the window, so Home can leave "Top 10 in your library" out in a small household
    // -- with one or two readers it is Keep reading again. A count, never who.
    const readers = (await one<{ n: number }>(
      `SELECT count(DISTINCT e.user_id)::int AS n FROM reading_events e LEFT JOIN lib_series s ON s.id=e.series_id
        WHERE e.origin='web' AND ${sharedActivitySql('s','e')} AND e.created_at > now() - interval '14 days'`).catch(() => null))?.n ?? 0;
    const ok = await browsableIds(rows.map((r) => r.series_id), vc(req));
    const ids = rows.map((r) => r.series_id).filter((id) => ok.has(id)).slice(0, 12);
    const series = (await Promise.all(ids.map((id) => komga.series(vc(req), id).catch(() => null)))).filter(Boolean) as any[];
    return { content: await enrichSeries(req, series), readers };
  });

  // Weekly reading leaderboard across accounts.
  app.get('/api/leaderboard', async () => {
    const rows = await q(
      `SELECT u.id, u.display_name, u.username, u.avatar,
              count(DISTINCT e.book_id) FILTER (WHERE e.origin='web' AND ${sharedActivitySql('s','e')} AND e.completed AND e.created_at > now() - interval '7 days')::int AS week,
              count(DISTINCT e.book_id) FILTER (WHERE e.origin='web' AND ${sharedActivitySql('s','e')} AND e.completed)::int AS total
       FROM users u LEFT JOIN reading_events e ON e.user_id = u.id LEFT JOIN lib_series s ON s.id=e.series_id
       GROUP BY u.id ORDER BY week DESC, total DESC`,
    );
    return { content: rows };
  });

  // Random series (Surprise me).
  app.get('/api/random', async (req) => {
    const first = await komga.searchSeries(vc(req), {}, 0, 1);
    const total = first.totalElements ?? 0;
    if (!total) return { seriesId: null };
    const idx = Math.floor(Math.random() * total);
    const page = await komga.searchSeries(vc(req), {}, idx, 1);
    return { seriesId: page.content?.[0]?.id ?? null };
  });

  // Taste-based recommendations rail.
  app.get('/api/foryou', async (req) => {
    const pool = [...(await tasteRecs(req))];
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    return { content: await enrichSeries(req, pool.slice(0, 20)) };
  });

  // Daily recommendation set for the home hero (taste + fresh, stable through the day).
  app.get('/api/featured', async (req) => {
    const today = new Date().toISOString().slice(0, 10);
    const [taste, updated] = await Promise.all([
      tasteRecs(req),
      komga.seriesUpdated(vc(req), 0, 20).catch(() => ({ content: [] as any[] })),
    ]);
    const seen = new Set<string>();
    const merged: any[] = [];
    for (const s of [...taste, ...((updated as any).content ?? [])]) if (s && !seen.has(s.id)) { seen.add(s.id); merged.push(s); }
    const h = (str: string) => { let x = 0; for (let i = 0; i < str.length; i++) x = (x * 131 + str.charCodeAt(i)) >>> 0; return x; };
    merged.sort((a, b) => h(a.id + today) - h(b.id + today));
    const picks = merged.slice(0, 7);
    // pre-generate both hero frames for today's picks so the carousel never waits on sharp/remote fetches
    void warmHeroBackdrops(picks.map((s) => s.id));
    // Queued, not awaited: it stats each pick's artwork on the library mount, and the rail is filled for the
    // next request either way. A failed lookup is retried by the title-art worker, so nothing is lost here.
    void queueTitleLogos(picks.map((s) => s.id)).catch(() => undefined);
    return { content: await enrichSeries(req, picks) };
  });

  // The Home banner, built to the reader's own settings (web lib/heroSlides.ts, the gear on the banner). Four kinds of slide,
  // in the order asked for: `new` -- the next chapter of a series they read a lot, released lately and not yet started (the
  // banner that says "Chapter 1198 is out"); `continue` -- a chapter part-way through; `picks` -- the daily taste picks
  // (/api/featured); `recent` -- newly added to the library. `new` is ranked by how many chapters the reader has finished in the
  // series, so what they read most speaks first. A chapter slide carries the chapter, so the button opens it, not the series.
  app.get('/api/hero', async (req) => {
    const uid = userIdOf(req);
    const KINDS = ['new', 'continue', 'picks', 'recent'] as const;
    type Kind = (typeof KINDS)[number];
    const qs = (req.query ?? {}) as { sources?: string; count?: string };
    const asked = String(qs.sources ?? 'new,continue,picks').split(',').map((k) => k.trim());
    const kinds = [...new Set(asked)].filter((k): k is Kind => (KINDS as readonly string[]).includes(k)).slice(0, KINDS.length);
    if (!kinds.length) kinds.push('picks');
    const count = Math.max(2, Math.min(12, Math.round(Number(qs.count)) || 7));
    const FRESH_MS = 21 * 86_400_000;
    const chapterOf = (b: any) => ({
      id: b.id as string, number: b.number as number, label: (b.metadata?.number ?? String(b.number)) as string,
      name: (b.chapterName ?? null) as string | null, releasedAt: (b.metadata?.releaseDate ?? null) as string | null,
      page: (b.readProgress?.page ?? 0) as number, pages: (b.media?.pagesCount ?? 0) as number,
    });

    let deck: any[] = [];
    if (kinds.includes('new') || kinds.includes('continue')) {
      const picks = await onDeckPicks(uid, vc(req), { window: 'recent', limit: 40 }).catch(() => [] as DeckPick[]);
      // One query for every pick (lib/byIds.ts), not one per chapter.
      const books = (await booksByIdsFor(vc(req), picks.map((r) => r.bookId)).catch(() => [] as any[])).filter((b) => b && !b.pruned) as any[];
      deck = overlay(books, await userProgress(uid, books.map((b) => b.id)));
    }
    const resolveSeries = async (ids: string[]) => new Map(
      (await seriesByIdsFor(vc(req), ids).catch(() => [] as any[])).map((s: any) => [s.id as string, s]));

    const cand: Record<Kind, { id: string; chapter?: ReturnType<typeof chapterOf> }[]> = { new: [], continue: [], picks: [], recent: [] };
    if (kinds.includes('new')) {
      const ids = [...new Set(deck.map((b) => b.seriesId as string))];
      const reads = ids.length ? await q<{ series_id: string; n: number }>(
        'SELECT series_id, count(*)::int AS n FROM read_progress WHERE user_id = $1 AND completed AND series_id = ANY($2) GROUP BY series_id', [uid, ids]).catch(() => []) : [];
      const readN = new Map(reads.map((r) => [r.series_id, r.n]));
      const now = Date.now();
      cand.new = deck
        .filter((b) => !(b.readProgress?.page > 0) && b.metadata?.releaseDate && now - Date.parse(b.metadata.releaseDate) < FRESH_MS)
        .sort((a, b) => (readN.get(b.seriesId) ?? 0) - (readN.get(a.seriesId) ?? 0) || Date.parse(b.metadata.releaseDate) - Date.parse(a.metadata.releaseDate))
        .map((b) => ({ id: b.seriesId as string, chapter: chapterOf(b) }));
    }
    if (kinds.includes('continue')) {
      cand.continue = deck.filter((b) => b.readProgress?.page > 0 && !b.readProgress?.completed).map((b) => ({ id: b.seriesId as string, chapter: chapterOf(b) }));
    }
    if (kinds.includes('picks')) {
      const today = new Date().toISOString().slice(0, 10);
      const [taste, updated] = await Promise.all([tasteRecs(req), komga.seriesUpdated(vc(req), 0, 20).catch(() => ({ content: [] as any[] }))]);
      const seen = new Set<string>(); const merged: any[] = [];
      for (const s of [...taste, ...((updated as any).content ?? [])]) if (s && !seen.has(s.id)) { seen.add(s.id); merged.push(s); }
      const h = (str: string) => { let x = 0; for (let i = 0; i < str.length; i++) x = (x * 131 + str.charCodeAt(i)) >>> 0; return x; };
      merged.sort((a, b) => h(a.id + today) - h(b.id + today));
      cand.picks = merged.map((s) => ({ id: s.id as string }));
    }
    if (kinds.includes('recent')) {
      cand.recent = (((await komga.seriesNew(vc(req), 0, 12).catch(() => ({ content: [] }))) as any).content ?? []).map((s: any) => ({ id: s.id as string }));
    }

    // Each kind gets an equal share, in the order asked; what a kind cannot fill is made up from the others, in that order.
    const quota = Math.ceil(count / kinds.length);
    const taken = new Set<string>();
    const out: { kind: Kind; id: string; chapter?: ReturnType<typeof chapterOf> }[] = [];
    const take = (k: Kind, limit: number) => {
      for (const c of cand[k]) { if (out.length >= count || limit <= 0) break; if (taken.has(c.id)) continue; taken.add(c.id); out.push({ kind: k, id: c.id, chapter: c.chapter }); limit--; }
    };
    for (const k of kinds) take(k, quota);
    for (const k of kinds) take(k, count);

    // The slides in the order this account last read each series, newest first (2026-11-18): the series being read now leads, whatever
    // kind of slide it is. Never-read series keep their place after them.
    const lastRead = new Map((await q<{ series_id: string; at: Date }>(
      'SELECT series_id, max(updated_at) AS at FROM read_progress WHERE user_id = $1 AND series_id = ANY($2) GROUP BY series_id',
      [uid, out.map((o) => o.id)]).catch(() => [])).map((r) => [r.series_id, new Date(r.at).getTime()]));
    out.sort((a, b) => (lastRead.get(b.id) ?? -1) - (lastRead.get(a.id) ?? -1));
    const bySeries = await resolveSeries(out.map((o) => o.id));
    const rows = out.filter((o) => bySeries.has(o.id));
    const enriched = await enrichSeries(req, rows.map((o) => bySeries.get(o.id)));
    void warmHeroBackdrops(rows.map((o) => o.id));
    await queueTitleLogos(rows.map((o) => o.id));
    return { content: rows.map((o, i) => ({ kind: o.kind, series: enriched[i], chapter: o.chapter ?? null })) };
  });

  app.post('/api/refresh', async (req) => {
    const now = Date.now();
    // Home's scan on open (`{ auto: true }`, 2026-12-21 review #3): it walked the whole library over Unraid's FUSE
    // mount (26.5 s for 29,100 books) for anyone who opened Home, once a minute, and held the request 15 s. Now only
    // for an admin, only when the last scan is over an hour old, and answered at once as running. Downloads, uploads
    // and the sweep write their own rows; Scan library now and pull-to-refresh still scan on demand.
    // Reintroduce by dropping the guard: "Home's scan on open" in repairRoutes.int.test.ts scans for a member.
    const auto = (req.body as any)?.auto === true;
    if (auto) {
      const lastAt = Math.max(runtime.lastScan, Date.parse(lastScanReport()?.at ?? '') || 0);
      if (!actsAsAdmin(req) || now - lastAt < AUTO_SCAN_EVERY_MS || scanRunning()) return { scanned: false, reason: 'rate_limited' };
    }
    if (now - runtime.lastScan < 60_000) return { scanned: false, reason: 'rate_limited' };
    runtime.lastScan = now;
    // A rescan walks the disk on everyone's behalf, so it is deliberately not a per-viewer read.
    const libs = await komga.libraries(SYSTEM_CTX).catch(() => [] as any[]);
    // ⚠️ The owned library has ONE scan, of every root, whatever library id it is handed (lib/ownedCatalog.ts):
    // one call per library started that whole scan once per library, all at the same time. Komga scans each.
    const targets = NATIVE_PROGRESS ? libs : [libs[0] ?? { id: 'lib' }];
    const admin = actsAsAdmin(req);
    // Each library's answer, or why its scan failed: v0.49.0 swallowed a failure into "scanned" without counts.
    const run = Promise.all(targets.map((l: any) => komga.scanLibrary(SYSTEM_CTX, l.id)
      .then((a: any) => ({ a }), (e: unknown) => ({ a: null, failed: (e as Error)?.message || String(e) }))));
    void run.then(() => scheduleHealthSummaryRefresh());
    // v0.55.6 (#150, Kedryn): answered within refreshFirstAnswerMs, the scan going on when it takes longer. A big
    // library on a slow disk (Unraid's FUSE) scanned for longer than the proxy in front of the server would hold the
    // request: the proxy cut it off and the button said "Scan failed", every time, while the scan went on. GET
    // /api/refresh follows the rest (web lib/refresh.ts). Reintroduce by awaiting `run`: "a scan longer than the first
    // answer is answered running" in repairRoutes.int.test.ts waits the whole scan out.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const answers = await Promise.race([run, new Promise<null>((r) => { timer = setTimeout(() => r(null), auto ? 0 : refreshFirstAnswerMs()); })]);
    clearTimeout(timer);
    if (!answers) return { scanned: true, running: true, since: new Date(now).toISOString(), libraries: libs.length };
    const failed = answers.find((x) => 'failed' in x) as { failed: string } | undefined;
    // The reason is the server's own words, for an admin: a member learns that it failed, not the server's insides.
    if (failed) return { scanned: false, reason: 'error', ...(admin ? { message: failed.failed } : {}) };
    // v0.49.0: the owned scan's counts, so "Scan library now" can say "212 series, 4,310 chapters, 1 folder
    // skipped" rather than nothing (Komga answers no body: no counts, as before). And the header's summary
    // catches up with what the scan found -- "folders the scan cannot index" is one of its checks.
    // Reintroduce by answering without them: "Scan library now answers what it found" in
    // repairRoutes.int.test.ts finds no `series`.
    // ⚠️ Admins only. Members press this too (home, library, the top bar, the command palette), and the counts
    // are the WHOLE library's, restricted and 18+ libraries included: a member limited to one library would
    // learn how big the ones they cannot open are. Reintroduce by dropping the role check: the member half of
    // that test finds a `series` key.
    const counts = !admin ? undefined : answers.map((x) => x.a).find((a: any) => a && typeof a.series === 'number') as
      { series: number; books: number; ms: number; skipped: number } | undefined;
    return {
      scanned: true, libraries: libs.length,
      ...(counts ? { series: counts.series, books: counts.books, ms: counts.ms, skipped: counts.skipped } : {}),
    };
  });

  // v0.55.6 (#150): the scan POST /api/refresh answered `running` for, followed. Whether one runs, for everyone; for an
  // admin, how far it has got (lib/library.ts scanProgress), how the last one ended -- its counts, or why it failed --
  // and the server's clock, so the web compares the server's times with each other and never with its own.
  app.get('/api/refresh', async (req) => {
    const running = scanRunning();
    if (!actsAsAdmin(req)) return { running };
    const p = scanProgress();
    const last = lastScanReport();
    const failed = lastScanFailure();
    return {
      running, now: new Date().toISOString(),
      ...(p ? { progress: p } : {}),
      ...(last ? { last: { at: last.at, series: last.series, books: last.books, ms: last.ms, skipped: last.skippedTotal } } : {}),
      ...(failed ? { failed } : {}),
    };
  });

  // "Remove from Keep reading": the series stays in the library and only leaves that row, until it is read again.
  app.put('/api/keep-reading/:seriesId', async (req, reply) => {
    const uid = userIdOf(req);
    const { seriesId } = req.params as { seriesId: string };
    const { hidden } = z.object({ hidden: z.boolean() }).parse(req.body);
    if (hidden) {
      // Only a series this person may see: an id from a library they were not granted is a 404, not a stored row.
      if (!(await browsableIds([seriesId], vc(req))).has(seriesId)) return reply.code(404).send({ error: 'not_found' });
      await q(`INSERT INTO keep_reading_hidden (user_id, series_id) VALUES ($1, $2)
               ON CONFLICT (user_id, series_id) DO UPDATE SET hidden_at = now()`, [uid, seriesId]);
    } else {
      await q('DELETE FROM keep_reading_hidden WHERE user_id = $1 AND series_id = $2', [uid, seriesId]);
    }
    return { ok: true, hidden };
  });

  const keepReadingHiddenCount = async (req: FastifyRequest, uid: string): Promise<number> => {
    const rows = await keepReadingHidden(uid).catch(() => []);
    if (!rows.length) return 0;
    return (await browsableIds(rows.map((r) => r.seriesId), vc(req))).size;
  };

  // What is out of Keep reading right now, for the list that puts it back.
  app.get('/api/keep-reading/hidden', async (req) => {
    const rows = await keepReadingHidden(userIdOf(req));
    const shown = await browsableIds(rows.map((r) => r.seriesId), vc(req));
    const content = (await Promise.all(rows.filter((r) => shown.has(r.seriesId)).map(async (r) => {
      const s: any = await komga.series(vc(req), r.seriesId).catch(() => null);
      return s ? { seriesId: r.seriesId, title: s.metadata?.title || s.name, hiddenAt: r.hiddenAt } : null;
    }))).filter(Boolean);
    return { content };
  });

  app.get('/api/home', async (req) => {
    const uid = userIdOf(req);
    // `?deck=strict` (2026-12-02, the web's Keep reading): only series really being read -- at least two pages into the
    // chapter it opens at, or a chapter of the series finished. A series opened once and left on page 1 drops out (it is
    // still in History). Opt-in: kouchiyomi reads `onDeck` as it always was.
    const strictDeck = (req.query as { deck?: string } | undefined)?.deck === 'strict';
    const admin = NATIVE_PROGRESS && actsAsAdmin(req);
    // The part-way-through pick is a read_progress row, which survives a prune by design, so the resolved book is checked
    // as well: Continue Reading must never hand someone a chapter with no pages.
    const resolvePicks = async (picks: DeckPick[]): Promise<any[]> => {
      const books = (await Promise.all(picks.map((r) => komga.book(vc(req), r.bookId).catch(() => null))))
        .filter((b) => b && !b.pruned) as any[];
      return overlay(books, await userProgress(uid, books.map((b) => b.id)));
    };

    let onDeckP: Promise<any[]>;
    if (admin) {
      onDeckP = komga.booksOnDeck(vc(req), 0, 20).then((r: any) => r.content).catch(() => [])
        .then(async (books: any[]) => {
          if (!books.length) return books;
          const hide = new Set((await keepReadingHidden(uid).catch(() => [])).map((r) => r.seriesId));
          return hide.size ? books.filter((b) => !hide.has(b.seriesId)) : books;
        });
    } else {
      // The pick itself is lib/onDeck.ts (v0.61.0: shared with Pick back up and the OPDS Keep reading shelf).
      onDeckP = onDeckPicks(uid, vc(req), { window: 'recent', limit: ON_DECK_LIMIT }).then(resolvePicks);
    }

    // v0.61.0, Pick back up: the same pick over series put down three months to two years ago, each saying when
    // (`stoppedAt`). Kept apart from Keep reading by construction (lib/onDeck.ts): no series is on both.
    const pickUpP = onDeckPicks(uid, vc(req), { window: 'stale', limit: PICK_UP_LIMIT })
      .then(async (picks) => {
        const at = new Map(picks.map((r) => [r.bookId, r.lastRead]));
        return (await resolvePicks(picks)).map((b) => ({ ...b, stoppedAt: at.get(b.id) ?? null }));
      })
      .catch(() => []);

    const [onDeckAll, updated, fresh, popular, pickUp, gems] = await Promise.all([
      onDeckP,
      komga.seriesUpdated(vc(req), 0, 20).catch(() => ({ content: [] })),
      komga.seriesNew(vc(req), 0, 20).catch(() => ({ content: [] })),
      // v0.58.0: Most popular in your library (lib/anilistScores.ts).
      komga.seriesPopular(vc(req), 0, 20).catch(() => ({ content: [] })),
      pickUpP,
      // v0.61.0, Hidden gems (lib/ownedCatalog.ts seriesGems).
      komga.seriesGems(vc(req), 0, 20).catch(() => ({ content: [] })),
    ]);

    let onDeck = onDeckAll;
    if (strictDeck && onDeck.length) {
      const finished = new Set((await q<{ series_id: string }>(
        `SELECT DISTINCT series_id FROM read_progress WHERE user_id = $1 AND series_id = ANY($2) AND completed AND NOT ${noticeBook('book_id')}`,
        [uid, [...new Set(onDeck.map((b: any) => b.seriesId))]]).catch(() => [])).map((r) => r.series_id));
      onDeck = onDeck.filter((b: any) => finished.has(b.seriesId) || (!!b.readProgress && !b.readProgress.completed && Number(b.readProgress.page) >= 2));
    }

    // Which device each in-progress book was last read on. Reading progress is already shared across devices;
    // this just says where you left it, so picking up on another screen doesn't feel like guesswork.
    // The client hides it when the device is the one you're already holding.
    if (onDeck.length) {
      const ids = onDeck.map((b: any) => b.id);
      const seen = await q<{ book_id: string; device_id: string | null; created_at: string; device_name: string | null }>(
        `SELECT DISTINCT ON (e.book_id) e.book_id, e.device_id, e.created_at,
                (SELECT rt.device_name FROM refresh_tokens rt
                  WHERE rt.user_id = e.user_id AND rt.device_id = e.device_id AND rt.device_name IS NOT NULL
                  ORDER BY rt.last_seen DESC LIMIT 1) AS device_name
           FROM reading_events e
          WHERE e.user_id = $1 AND e.book_id = ANY($2) AND e.device_id IS NOT NULL
          ORDER BY e.book_id, e.created_at DESC`,
        [uid, ids],
      ).catch(() => []);
      const byBook = new Map(seen.map((r) => [r.book_id, r]));
      for (const b of onDeck as any[]) {
        const r = byBook.get(b.id);
        if (r?.device_id) b.lastDevice = { id: r.device_id, name: r.device_name || null, at: new Date(r.created_at).toISOString() };
      }
    }

    // Home's own favourites rail. Ids from another table again, so it inherits nothing and needs the same
    // filter as every other id-gathering surface -- and the same over-fetch, because the LIMIT ran first.
    const favAll = (
      await q<{ series_id: string }>(`SELECT series_id FROM favorites WHERE user_id = $1 ORDER BY ${favoriteOrder()} LIMIT 60`, [uid])
    ).map((r) => r.series_id);
    const favShown = await browsableIds(favAll, vc(req));
    const favIds = favAll.filter((id) => favShown.has(id)).slice(0, 20);
    const favorites = ((await Promise.all(favIds.map((id) => komga.series(vc(req), id).catch(() => null)))).filter(Boolean)) as any[];

    // 2026-12-02, Home's "New in series you follow" (the `newEpisodes` rail, library-wide by file date before): the
    // followed series (lib/follow.ts) with a chapter in the last 30 days, newest chapter first, at most 20.
    const followAll = await followedIds(uid).catch(() => [] as string[]);
    const followShown = await browsableIds(followAll, vc(req));
    const followedNewRows = followShown.size ? await q<{ series_id: string }>(
      `SELECT series_id FROM lib_books WHERE series_id = ANY($1) AND NOT ${noticeBook('lib_books.id')} AND pruned_at IS NULL
        GROUP BY series_id HAVING max(COALESCE(published_at, to_timestamp(mtime / 1000.0))) > now() - interval '30 days'
        ORDER BY max(COALESCE(published_at, to_timestamp(mtime / 1000.0))) DESC LIMIT 20`, [[...followShown]]).catch(() => []) : [];
    const followedNew = ((await Promise.all(followedNewRows.map((r) => komga.series(vc(req), r.series_id).catch(() => null)))).filter(Boolean)) as any[];

    // The bell's count: the same answer as GET /api/updates (followedFresh above), every followed series counted. It
    // counted the first 20 favourites only (the rail's), so a phone's bell and a computer's disagreed.
    const updatesCount = (await followedFresh(req, uid).catch(() => [])).length;

    return {
      onDeck,
      updated: await enrichSeries(req, (updated as any).content ?? []),
      new: await enrichSeries(req, (fresh as any).content ?? []),
      favorites: await enrichSeries(req, favorites),
      followedNew: await enrichSeries(req, followedNew),
      popular: await enrichSeries(req, (popular as any).content ?? []),
      // v0.61.0: Home draws each only when it has something in it.
      pickUp,
      gems: await enrichSeries(req, (gems as any).content ?? []),
      // How many series are out of Keep reading by the reader's own choice: the rail's "Hidden" list shows when it is above 0.
      keepReadingHidden: await keepReadingHiddenCount(req, uid),
      updatesCount,
    };
  });

  app.post('/api/series/search', async (req, reply) => {
    const { query, sort, page, size, condition, collapseEditions } = searchBody.parse(req.body ?? {});
    const body: { condition?: unknown; fullTextSearch?: string; collapseEditions?: boolean } = {};
    if (condition) body.condition = condition;
    if (query) body.fullTextSearch = query;
    if (collapseEditions) body.collapseEditions = true;
    try {
      // The user context enables the read-status filter and the real unread sort. Both have to be answered
      // in SQL: enrichSeries runs after LIMIT/OFFSET, so filtering there would return short pages and a
      // totalElements that disagrees with them.
      const ctx = vc(req);
      const res = await komga.searchSeries(ctx, body, page, size, sort);
      // Review #17 (2026-12-21): how many more the same search finds with Show 18+ on -- the Library said "157 series" and
      // Admin "457 series" with nothing saying why. Series in the library are hidden by their library's rating alone
      // (browsable()), so the count is the same search with that one switch off. First page only: one cheap count query.
      let hiddenAdult = 0;
      if (ctx.hideAdultLibraries && !page) {
        const all = await komga.searchSeries({ ...ctx, hideAdultLibraries: false }, body, 0, 1, sort).catch(() => null);
        hiddenAdult = Math.max(0, ((all as any)?.totalElements ?? 0) - ((res as any).totalElements ?? 0));
      }
      return { ...res, content: await enrichSeries(req, res.content), ...(hiddenAdult ? { hiddenAdult } : {}) };
    } catch (e) {
      // A filter the query cannot express used to silently widen to the whole library. Say so instead.
      if (e instanceof UnsupportedFilter) return reply.code(400).send({ error: 'unsupported_filter', predicate: e.predicate });
      throw e;
    }
  });

  app.get('/api/series/:id', async (req) => {
    const { id } = req.params as { id: string };
    const series = await komga.series(vc(req), id);
    await queueTitleLogos([id]);
    // opening a series marks its new chapters as seen -- in every chapter row, hidden notices included (lib/enrich.ts
    // seenCounts)
    await q(
      `INSERT INTO series_seen (user_id, series_id, seen_books_count) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, series_id) DO UPDATE SET seen_books_count = EXCLUDED.seen_books_count, seen_at = now()`,
      [userIdOf(req), id, (await seenCounts([series])).get(id) ?? 0],
    );
    const out: any = (await enrichSeries(req, [series]))[0];
    // apply admin metadata overrides (title/summary shown here; cover/banner are handled by the image server)
    const ov = await one<{ title: string | null; summary: string | null; cover: string | null; banner: string | null;
                          author: string | null; status: string | null; genres: string[] | null;
                          age_rating: number | null; adult_exempt: boolean | null; reading_direction: string | null;
                          series_type: string | null; v: string }>(
      `SELECT title, summary, cover, banner, author, status, genres, age_rating, adult_exempt, reading_direction, series_type,
              EXTRACT(EPOCH FROM updated_at) * 1000 AS v FROM series_overrides WHERE series_id = $1`,
      [id],
    );
    if (ov) {
      if (ov.title) { out.name = ov.title; if (out.metadata) out.metadata.title = ov.title; }
      // Through the same strip seriesDto applies to a stored summary: this assignment runs AFTER the DTO was
      // built, so an override pasted with Markdown (a MangaDex blurb copied into Edit details) reached the
      // page raw while the un-overridden summary next to it was clean. The editor still seeds from
      // `out.overrides` below, which keeps the text as typed. Reintroduce by assigning `ov.summary` here:
      // "an overridden summary is stripped like a stored one" reads the asterisks back.
      if (ov.summary != null) { const clean = cleanDescription(ov.summary); if (out.metadata) out.metadata.summary = clean; if (out.booksMetadata) out.booksMetadata.summary = clean; }
      out.artVersion = Math.floor(Number(ov.v)) || 0;
      // the edit modal seeds from these, so every overridable field has to come back or a save would
      // write back a blank and clear the very override the user opened the modal to keep
      out.overrides = { title: ov.title, summary: ov.summary, cover: ov.cover, banner: ov.banner,
                        author: ov.author, status: ov.status, genres: ov.genres, ageRating: ov.age_rating,
                        adultExempt: ov.adult_exempt === true, readingDirection: ov.reading_direction,
                        seriesType: ov.series_type };
      // The edit modal seeds from the override where one exists, so the effective rating has to reflect it
      // or reopening the modal would show the scanned value and saving would undo the correction.
      if (ov.age_rating != null && out.metadata) out.metadata.ageRating = ov.age_rating;
    }
    // Where the chapters come from: the primary source first, then any followed ones. Every viewer gets
    // this -- it is what the "Sources" line under the title shows, and nothing in it names the host.
    out.sources = await seriesSourcesFor(id).catch(() => []);
    // Review #10 (2026-12-21): the chapter Continue opens, by Keep reading's own resolver (lib/onDeck.ts), so the series page and
    // Home never name two different chapters. Null: no progress in the series, or nothing left to resume (the page then decides
    // Start / Read again / Caught up from the list itself).
    out.continueBookId = await onDeckPicks(userIdOf(req), vc(req), { window: 'any', limit: 1, seriesId: id, keepHidden: true })
      .then((r) => r[0]?.bookId ?? null).catch(() => null);
    // The reading defaults of the library it sits in (lib/libraryReader.ts); null when it has none. Every viewer gets
    // them: they are layered under the source's and the series' own in the reader.
    const lr = await one<{ p: unknown; lid: string | null; lname: string | null }>(
      `SELECT l.id AS lid, l.name AS lname, l.reader_prefs AS p
         FROM lib_series s LEFT JOIN libraries l ON l.id = s.library_id WHERE s.id = $1`, [id]);
    out.libraryReader = cleanLibraryReader(lr?.p);
    // Admins only: which library it is in, for the reader's "use these settings for the library" key.
    if (actsAsAdmin(req) && lr?.lid) out.library = { id: lr.lid, name: lr.lname };
    // v0.61.0: what kind of comic it is -- the admin's override, else what the evidence learned, else unknown -- for EVERY
    // viewer: the reader's "Pick the mode for each series" opens a manhwa as a webtoon and a manga page by page. The
    // evidence behind it (`detectedType`) stays an admin's, below. Additive: the admin block sets the same value.
    const typeRow = await one<{ series_type: string | null }>('SELECT series_type FROM lib_series WHERE id = $1', [id]).catch(() => null);
    out.seriesType = ov?.series_type ?? typeRow?.series_type ?? 'unknown';
    // v0.52.0 (#72): the other language editions of this work this viewer may open, for the series page's switcher
    // and the reader's; null for a series on its own. `lang` (the DTO's) is the language it is in.
    out.edition = await editionInfo(id, vc(req), userIdOf(req)).catch(() => null);
    // Admins get the on-disk folder, because the rename control needs something to seed from and to show
    // what is about to move. Members do not: it is the one field here that describes the host filesystem.
    // The series' own release preferences ride along for the same audience: the editor seeds from them, and
    // null (rather than absent) says "none of its own, the global ones apply".
    // So does its own source order (lib/sourcePrefs.ts), for the Sources sheet's preferred-source chips: null
    // means the server-wide order applies.
    if (actsAsAdmin(req)) {
      const f = await one<{ folder: string; source_prefs: { priority?: unknown } | null; borrow_names: boolean | null; server_borrow: boolean | null;
                            reading_direction: string | null; reading_direction_from: string | null; lang: string | null; source_id: string | null; roots: string[] | null;
                            series_type: string | null; series_type_from: string | null; type_override: string | null; hide_notices: boolean | null;
                            hidden_count: number; removed_count: number }>(
        `SELECT folder, source_prefs, borrow_names, (SELECT borrow_names FROM server_settings WHERE id = 1) AS server_borrow,
                reading_direction, reading_direction_from, lang, source_id, series_type, series_type_from, hide_notices,
                COALESCE(cardinality(hidden_numbers), 0) AS hidden_count,
                (SELECT count(*) FROM unnest(hidden_numbers) AS h(n) WHERE h.n = ANY(removed_numbers))::int AS removed_count,
                (SELECT o.series_type FROM series_overrides o WHERE o.series_id = lib_series.id) AS type_override,
                ARRAY(SELECT DISTINCT b.root FROM lib_books b WHERE b.series_id = lib_series.id AND b.root IS NOT NULL ORDER BY b.root) AS roots
           FROM lib_series WHERE id = $1`, [id]);
      if (f) out.folder = f.folder;
      // The series' folder as full paths on the server (#136): one per root its chapters are under -- a series often
      // spans the read library and the downloads folder -- or, holding nothing yet, where its first chapter will land.
      if (f) out.paths = (f.roots?.length ? f.roots : [DL_ROOT]).map((root) => join(root, f.folder));
      // Whether the language is the series' own (v0.52.0), and what "Automatic" would make it -- its main source's
      // language, else the server's unstated one -- for Edit details' Language field.
      out.langStated = !!f?.lang;
      out.langAuto = effectiveLang(null, f?.source_id);
      out.scanlatorPrefs = await readSeriesPrefs(id).catch(() => null);
      const order = cleanSourceOrder(f?.source_prefs?.priority);
      out.sourcePrefs = order.length ? { priority: order } : null;
      // Chapter-name borrowing (lib/borrowNames.ts): the series' own switch, null when it follows the server's,
      // and what applies -- a control that showed only the former would read "off" while names were borrowed.
      out.borrowNames = f?.borrow_names ?? null;
      out.borrowNamesEffective = f?.borrow_names ?? !!f?.server_borrow;
      // What the evidence says about the reading direction, and which evidence (lib/readingDirection.ts), so
      // the edit modal's "Automatic" can name what it would fall back to. null when nothing has said.
      out.detectedDirection = f?.reading_direction ? { direction: f.reading_direction, from: f.reading_direction_from } : null;
      // Notice chapters (lib/noticeChapters.ts): the type the switches go by (the admin's, else the evidence's,
      // else unknown) and what the evidence said, for Edit details; the series' own switch -- null when its type's
      // applies -- and what applies, with how many chapters that hides right now, for the Sources sheet.
      const type = f?.type_override ?? f?.series_type ?? 'unknown';
      out.seriesType = type;
      out.detectedType = f?.series_type ? { type: f.series_type, from: f.series_type_from } : null;
      out.hideNotices = f?.hide_notices ?? null;
      out.hideNoticesEffective = f?.hide_notices ?? (await noticeTypes()).includes(type as any);
      out.hiddenNotices = out.hideNoticesEffective ? await hiddenCount(id) : 0;
      // v0.55.3 (#147): the rule the switches hide by -- short ones only, or every fraction -- so the sheet says which.
      out.hideNoticeShortOnly = noticesShortOnly();
      // #240: how many chapter numbers an admin hid from it (lib/hiddenChapters.ts), for More's Show hidden chapters.
      // Fork: of those, the ones removed (their files deleted too, lib/removedChapters.ts) are counted apart, for Removed
      // chapters; `hiddenChapters` counts the hidden-only rest, so each list's count is its own.
      out.removedChapters = Number(f?.removed_count ?? 0);
      out.hiddenChapters = Number(f?.hidden_count ?? 0) - out.removedChapters;
    }
    return out;
  });

  /**
   * The series this reader follows that gained chapters since they last looked (or cleared Updates), each with how many:
   * the Updates list (GET /api/updates) and the bell's count on every screen (GET /api/home `updatesCount`) -- one
   * answer for both (2026-12-02: the phone's bell counted the first 20 favourites only). Followed = favourites and
   * subscriptions together (lib/follow.ts), so a series subscribed to before Follow existed is not left out. A series
   * seen for the first time is baselined at its current count, so its back catalogue is not "new".
   */
  /** Review #17: how old a series' newest chapter may be and still be news in Updates. */
  const UPDATES_DAYS = 30;
  const followedFresh = async (req: FastifyRequest, uid: string): Promise<{ series: any; newCount: number; latestAt?: string | null }[]> => {
    const ids = await followedIds(uid);
    // Followed ids come from other tables, so they inherit nothing: filter them before resolving.
    const shown = await browsableIds(ids, vc(req));
    const list = ((await Promise.all(ids.filter((id) => shown.has(id)).map((id) => komga.series(vc(req), id).catch(() => null)))).filter(Boolean)) as any[];
    const seenMap = await seriesSeen(uid, list.map((s) => s.id));
    // Counted in every chapter row, hidden notices included, on both sides (lib/enrich.ts seenCounts): a notice
    // switch must neither swallow a favourite's next chapters nor announce its old notices as new.
    const counts = await seenCounts(list);
    const fresh = await newSinceSeen(seenMap, counts);
    const out: { series: any; newCount: number }[] = [];
    for (const s of list) {
      if (!seenMap.has(s.id)) {
        await q(`INSERT INTO series_seen (user_id, series_id, seen_books_count) VALUES ($1, $2, $3) ON CONFLICT (user_id, series_id) DO NOTHING`, [uid, s.id, counts.get(s.id) ?? 0]);
        continue;
      }
      const newCount = fresh.get(s.id) ?? 0;
      if (newCount > 0) out.push({ series: s, newCount });
    }
    if (!out.length) return out;
    // When each series' newest chapter became news: the source's release date or the file's mtime, but never earlier than the
    // chapter's arrival in the library (`created_at`). Review #17 (2026-12-21): Lucia read "+4 new chapters · 5/20/2026" --
    // the source stamps its date, and the chapters were fetched on 12-18 -- so it looked seven months stale. A series whose
    // newest chapter is older than UPDATES_DAYS by that date is not news, and leaves Updates and the bell's count; its
    // chapters stay unread in the series and in Keep reading.
    const latest = await q<{ series_id: string; latest: string }>(
      `SELECT series_id, max(GREATEST(COALESCE(published_at, to_timestamp(mtime / 1000.0)), created_at)) AS latest
       FROM lib_books WHERE series_id = ANY($1) AND NOT ${noticeBook('lib_books.id')} GROUP BY series_id`,
      [out.map((o) => o.series.id)],
    );
    const byId = new Map(latest.map((r) => [r.series_id, r.latest]));
    const cutoff = Date.now() - UPDATES_DAYS * 86_400_000;
    return out
      .map((o) => ({ ...o, latestAt: byId.get(o.series.id) || null }))
      .filter((o) => !o.latestAt || Date.parse(o.latestAt) >= cutoff);
  };

  // Updates feed: followed series that gained chapters since you last opened them (or pressed Clear), within UPDATES_DAYS.
  app.get('/api/updates', async (req) => {
    const uid = userIdOf(req);
    const fresh = await followedFresh(req, uid);
    const enriched = await enrichSeries(req, fresh.map((o) => o.series));
    const out = fresh.map((o, i) => ({ series: enriched[i], newCount: o.newCount, latestAt: o.latestAt ?? null }));
    out.sort((a: any, b: any) => (Date.parse(b.latestAt || 0) || 0) - (Date.parse(a.latestAt || 0) || 0) || b.newCount - a.newCount);
    return { content: out };
  });

  // Updates' Clear (2026-12-02; "Mark all read" before, which it never did): every followed series' count starts again
  // from now. No chapter is marked read.
  app.post('/api/updates/seen', async (req) => {
    const uid = userIdOf(req);
    const ids = await followedIds(uid);
    const list = ((await Promise.all(ids.map((id) => komga.series(vc(req), id).catch(() => null)))).filter(Boolean)) as any[];
    const counts = await seenCounts(list);
    for (const s of list) {
      await q(
        `INSERT INTO series_seen (user_id, series_id, seen_books_count) VALUES ($1, $2, $3)
         ON CONFLICT (user_id, series_id) DO UPDATE SET seen_books_count = EXCLUDED.seen_books_count, seen_at = now()`,
        [uid, s.id, counts.get(s.id) ?? 0],
      );
    }
    return { ok: true };
  });

  /**
   * Updates' "Check for new chapters" (2026-12-02). It rescanned the disk (POST /api/refresh) while the series page's key
   * of the same name asks the sources. Now, for an admin, it starts the updater's sweep over followed series -- the
   * existing favourites sweep (lib/updater.ts runSweep onlyFavorites, what Admin's "Update favourites" runs): every
   * household member's favourites, one source at a time with the sweep's own politeness, its progress and Cancel on the
   * run's card in Server downloads -- and answers at once rather than holding the request for the whole sweep. 409 while a
   * sweep or a repair already runs. A member may not make the server ask sources, so the web offers them "Rescan
   * library" (POST /api/refresh) instead and this answers 403.
   */
  app.post('/api/updates/check', async (req, reply) => {
    if (!actsAsAdmin(req)) return reply.code(403).send({ error: 'forbidden' });
    const run = runSweep({ onlyFavorites: true, by: userIdOf(req) }, app.log);
    if (!run) return reply.code(409).send({ error: 'busy', message: 'A chapter sweep or a library repair is already running.' });
    void run.catch(() => {});
    return { started: true };
  });

  /**
   * v0.61.0, Expected this week (the Updates page, under the new chapters): the series this reader follows -- a
   * favourite, or one they read in the last 90 days -- whose next chapter the release radar (lib/releaseRadar.ts) puts
   * within the next seven days, due or running late but not yet quiet; monitored series only, soonest first, at most
   * 30. Every series as a listing shows it to THIS viewer (browsable(): their libraries, age cap and 18+ switch), and
   * only their own favourites and reading choose it. `{content: Series[]}`, enriched, so each carries yomi.radar.
   * Reintroduce another member's reading (drop the user from the events test), or list without browsable(): "Expected
   * this week: this reader's series due within seven days, in the libraries they may see" in releaseRadar.int.test.ts
   * lists their series, or the 18+ favourite a listing leaves out while the 18+ switch is off (the by-id resolve below
   * keeps libraries and age caps, and knows no 18+ switch).
   */
  app.get('/api/updates/expected', async (req) => {
    const p = new Params();
    const uid = p.add(userIdOf(req));
    const rows = await q<{ id: string }>(
      `SELECT s.id FROM lib_series s JOIN series_radar r ON r.series_id = s.id
        WHERE (EXISTS (SELECT 1 FROM favorites f WHERE f.user_id = ${uid} AND f.series_id = s.id)
               OR EXISTS (SELECT 1 FROM reading_events e WHERE e.user_id = ${uid} AND e.series_id = s.id
                             AND e.created_at > now() - interval '90 days'))
          AND s.auto_update AND r.next_at IS NOT NULL AND r.next_at < now() + interval '7 days' AND r.quiet_after > now()
          AND ${browsable('s', vc(req), p)}
        ORDER BY r.next_at, s.id
        LIMIT 30`,
      p.values as any[],
    );
    const series = (await Promise.all(rows.map((r) => komga.series(vc(req), r.id).catch(() => null)))).filter(Boolean) as any[];
    return { content: await enrichSeries(req, series) };
  });

  // Ambient cover color (computed + cached on demand).
  app.get('/api/series/:id/color', async (req) => {
    const { id } = req.params as { id: string };
    // Only for a series this viewer may open, answered as for an unknown id so the route says nothing either way. Every
    // sibling by-id route was gated; this one answered the colour of hidden, deleted, merged and over-cap series. Komga
    // mode has no per-viewer model, so the gate is the owned backend's. Reintroduce by removing it:
    // visibilityGaps.int.test.ts reads the colour of a series in an ungranted library.
    if (OWNED && !(await seriesVisible(id, vc(req)))) return { color: null };
    const row = await one<{ color: string }>('SELECT color FROM series_colors WHERE series_id = $1', [id]);
    if (row?.color) return { color: row.color };
    if (NATIVE_PROGRESS) try {
      const res = await komgaImage(komga.seriesThumbPath!(id));
      if (res.statusCode < 400) {
        const buf = Buffer.from(await res.body.arrayBuffer());
        const hex = await dominantHex(buf);
        await q(
          `INSERT INTO series_colors (series_id, color) VALUES ($1, $2)
           ON CONFLICT (series_id) DO UPDATE SET color = EXCLUDED.color, updated_at = now()`,
          [id, hex],
        );
        return { color: hex };
      }
    } catch {}
    return { color: null };
  });

  // "More like this" — Home's "Because you read" and "Because you rated" and the reader's "Because you finished this".
  // Since v0.61.0 led by the library series AniList's readers recommend after this one (lib/anilistRelated.ts heldRecs,
  // read from the table, never from AniList). Fork (review 2026-12-21 #6): the rest is no longer the library carrying ANY
  // of the first three genres in title order (the same A-to-Z cards on every rail) but the series sharing the most of this
  // one's genres, weighted by rarity, lifted by AniList/tracker recommendations the tables hold (lib/moreLikeThis.ts); and
  // nothing at all when fewer than four are good matches. Reintroduce the genre matches alone: "More like this leads with
  // the held recommendations" in anilistRelated.int.test.ts finds a genre match first.
  app.get('/api/series/:id/similar', async (req) => {
    const { id } = req.params as { id: string };
    const s = (await komga.series(vc(req), id).catch(() => null)) as any;
    if (!s) return { content: [] };
    // A read that fails leaves the genre matches.
    const sig = OWNED ? await signalsFor(id, vc(req)).catch(() => NO_SIGNALS) : NO_SIGNALS;
    const genres: string[] = (s?.metadata?.genres ?? []).filter((g: unknown) => typeof g === 'string').slice(0, 40);
    const pool: any[] = genres.length
      ? (await komga.searchSeries(vc(req), { condition: { anyOf: genres.map((g) => ({ genre: { operator: 'is', value: g } })) } }, 0, 2000)
        .catch(() => ({ content: [] as any[] }))).content
      : [];
    // A held recommendation the genre search did not bring is read on its own (each only if this viewer may open it).
    const have = new Set(pool.map((x) => x.id));
    const extra = (await Promise.all([...sig.recs, ...sig.lifted].filter((x) => !have.has(x))
      .map((x) => komga.series(vc(req), x).catch(() => null)))).filter(Boolean) as any[];
    const all = [...pool, ...extra];
    const asCand = (x: any) => ({ id: x.id, title: x.metadata?.title ?? x.name, genres: x.metadata?.genres ?? [], workId: x.workId ?? null });
    const ids = railOf(rankMoreLikeThis(asCand(s), all.map(asCand), sig));
    const byId = new Map(all.map((x) => [x.id, x]));
    return { content: await enrichSeries(req, ids.map((x) => byId.get(x))) };
  });

  /**
   * Find similar (fork, lib/anilistSimilar.ts): the genres and strongest non-spoiler tags of this series' AniList entry,
   * for the chips of the series page's "Find similar" panel. `{lookups, genres, tags: [{name, rank}]}`; `lookups: false`
   * as for /related. Asks AniList once per series a day (kept). A 404 for a series this viewer may not open.
   */
  app.get('/api/series/:id/similar/facets', async (req, reply) => {
    const { id } = req.params as { id: string };
    const s = (await komga.series(vc(req), id)) as any;
    if (!OWNED) return { lookups: false, genres: [], tags: [] };
    try {
      const r = await similarFacets(id, Array.isArray(s?.metadata?.genres) ? s.metadata.genres : []);
      return { lookups: r.lookups, genres: r.facets?.genres ?? [], tags: r.facets?.tags ?? [] };
    } catch { return reply.code(503).send({ error: 'AniList is busy; try again in a moment' }); }
  });

  /**
   * Find similar (fork): series like this one that share at least `min` of the chosen `genres` and `tags` (comma-separated
   * names from /similar/facets; names the series does not carry are ignored). `{lookups, busy?, partial?, total, content:
   * [{anilistId, matched, hits, score, series?, outside?}]}`: a held series is `series` (enriched like every rail) when this
   * viewer may list it and left out otherwise, one the server does not hold is `outside` as in /related, 18+ entries as
   * there. Asks AniList (pools kept six hours), unlike the rest of the page; `busy` when its quota has no room.
   */
  app.get('/api/series/:id/similar/search', async (req) => {
    const { id } = req.params as { id: string };
    const s = (await komga.series(vc(req), id)) as any;
    if (!OWNED) return { lookups: false, total: 0, content: [] };
    const qs = req.query as Record<string, unknown>;
    const list = (v: unknown) => (typeof v === 'string' ? v.split(',').map((x) => x.trim()).filter((x) => x && x.length <= 60).slice(0, MAX_SELECTED) : []);
    const min = Math.max(1, Math.min(MAX_SELECTED * 2, parseInt(String(qs.min ?? '1'), 10) || 1));
    const r = await similarFor(id, { genres: list(qs.genres), tags: list(qs.tags) }, min, vc(req),
      Array.isArray(s?.metadata?.genres) ? s.metadata.genres : []);
    const heldIds = r.content.flatMap((e) => (e.seriesId ? [e.seriesId] : []));
    const found = (await Promise.all(heldIds.map((x) => komga.series(vc(req), x).catch(() => null)))).filter(Boolean) as any[];
    const byId = new Map((await enrichSeries(req, found)).map((x: any) => [x.id, x]));
    const content = r.content.flatMap(({ seriesId, ...e }) => {
      if (!seriesId) return [e];
      const series = byId.get(seriesId);
      return series ? [{ ...e, series }] : [];
    });
    return { ...r, content };
  });

  /**
   * Link a series to its AniList entry by hand (fork; admin). A series with no link has nothing to find similar series
   * from (and no related works, scores or progress sync): automatic matching leaves a title it is not sure of alone.
   * `GET .../anilist/search?q=` lists AniList manga for a name (default: the series' title), 18+ ones only for a viewer who
   * may see them; `PUT .../anilist-link {anilistId, title?}` records the choice as a person's, which automatic matching
   * never overwrites. 409 for a series in a library whose AniList lookups are off (the link would never be used).
   */
  app.get('/api/series/:id/anilist/search', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!actsAsAdmin(req)) return reply.code(403).send({ error: 'forbidden' });
    const s = (await komga.series(vc(req), id)) as any;
    const text = String((req.query as any)?.q ?? '').trim().slice(0, 120) || String(s?.metadata?.title ?? s?.name ?? '').slice(0, 120);
    if (!text) return { content: [] };
    try {
      const found = await searchAniListPicks(text);
      return {
        content: found.filter((m) => adultOk(m, vc(req))).map((m) => ({
          anilistId: m.id, title: m.title, altTitle: m.titles.find((t) => t !== m.title) ?? null, cover: m.cover,
          format: m.format, status: m.status, score: m.score,
        })),
      };
    } catch { return reply.code(503).send({ error: 'AniList is busy; try again in a moment' }); }
  });

  /** The AniList entry this series is linked to, if any: `{linked, anilistId, title, byPerson, lookups}` (fork). */
  app.get('/api/series/:id/anilist-link', async (req) => {
    const { id } = req.params as { id: string };
    await komga.series(vc(req), id);
    if (!OWNED) return { linked: false, anilistId: null, title: null, byPerson: false, lookups: false };
    const r = await one<{ on: boolean; al: string | null; title: string | null; person: boolean | null }>(
      `SELECT l.anilist_lookup AS "on", t.external_id AS al, t.title, (t.linked_by IS NOT NULL) AS person
         FROM lib_series s JOIN libraries l ON l.id = s.library_id
         LEFT JOIN series_trackers t ON t.series_id = s.id AND t.provider = 'anilist'
        WHERE s.id = $1`, [id]);
    const n = Number(r?.al);
    return {
      linked: Number.isSafeInteger(n) && n > 0, anilistId: Number.isSafeInteger(n) && n > 0 ? n : null,
      title: r?.title ?? null, byPerson: !!r?.person, lookups: !!r?.on,
    };
  });

  app.put('/api/series/:id/anilist-link', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!actsAsAdmin(req)) return reply.code(403).send({ error: 'forbidden' });
    await komga.series(vc(req), id);
    const body = z.object({ anilistId: z.number().int().positive().max(2_147_483_647), title: z.string().max(200).nullish() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'bad_request' });
    const lib = await one<{ on: boolean }>(
      'SELECT l.anilist_lookup AS "on" FROM lib_series s JOIN libraries l ON l.id = s.library_id WHERE s.id = $1', [id]);
    if (!lib) return reply.code(404).send({ error: 'not_found' });
    if (!lib.on) return reply.code(409).send({ error: 'lookups_off' });
    await linkSeriesWith(q, id, body.data.anilistId, body.data.title ?? null, userIdOf(req));
    await logAudit('series.anilist_link', { userId: userIdOf(req), detail: { seriesId: id, anilistId: body.data.anilistId }, req });
    return { ok: true };
  });

  /**
   * What AniList relates this series to (v0.61.0, lib/anilistRelated.ts relatedFor): its sequels, prequels, main story,
   * side stories, spin-offs and alternative versions. A held one is the library's series, enriched like every rail, when
   * this viewer may list it -- and left out, never named, when they may not; one the server does not hold is AniList's
   * cover and words (`outside`), unless it is 18+ for the viewer. `lookups: false` and nothing else for a series whose
   * library does not look things up on AniList, or with no checked link. Reads the table only: a page open never asks
   * AniList. Resolved through the series' own visibility first, so a series this viewer may not open is a 404.
   */
  app.get('/api/series/:id/related', async (req) => {
    const { id } = req.params as { id: string };
    await komga.series(vc(req), id);
    if (!OWNED) return { lookups: false, content: [] };
    const r = await relatedFor(id, vc(req));
    const heldIds = r.content.flatMap((e) => ('seriesId' in e ? [e.seriesId] : []));
    const found = (await Promise.all(heldIds.map((x) => komga.series(vc(req), x).catch(() => null)))).filter(Boolean) as any[];
    const byId = new Map((await enrichSeries(req, found)).map((x: any) => [x.id, x]));
    const content: Array<{ relation: string; series?: any; outside?: unknown }> = [];
    for (const e of r.content) {
      if (!('seriesId' in e)) content.push({ relation: e.relation, outside: e.outside });
      else if (byId.has(e.seriesId)) content.push({ relation: e.relation, series: byId.get(e.seriesId) });
    }
    return { lookups: r.lookups, content };
  });

  /**
   * The English, romanised and Japanese titles of the series' AniList entry, for the series page: `{titles}`, null when
   * the series has no checked AniList link, its library's lookups are off, or AniList has no names for it. Kept
   * (lib/otherTitles.ts), so most reads ask nothing. Resolved through the series' own visibility first: a 404 for a
   * series this viewer may not open.
   */
  app.get('/api/series/:id/other-titles', async (req) => {
    const { id } = req.params as { id: string };
    await komga.series(vc(req), id);
    if (!OWNED) return { titles: null };
    return { titles: await otherTitlesFor(id) };
  });

  // Fork: a series' volumes and arcs (lib/volumes) -- the series page's Volumes view, and the account's "wait for whole
  // volumes" switch. Behind the same gate as the series: `komga.series` answers 404 for one this viewer cannot open.
  // The admin's own text (`manual`) goes to admins only, as everything an admin edits here does.
  app.get('/api/series/:id/volumes', async (req) => {
    const { id } = req.params as { id: string };
    await komga.series(vc(req), id);
    if (!OWNED) return { source: 'none', page: null, volumes: [], arcs: [], manual: null, checkedAt: null, waiting: false };
    const v = await volumesFor(id);
    return { ...v, manual: actsAsAdmin(req) ? v.manual : null, waiting: await waitsForVolumes(userIdOf(req), id) };
  });

  app.put('/api/series/:id/volumes/wait', async (req, reply) => {
    const { id } = req.params as { id: string };
    const p = z.object({ on: z.boolean() }).safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: 'bad_request', message: 'Send { on: true } or { on: false }' });
    await komga.series(vc(req), id);
    if (!OWNED) return reply.code(404).send({ error: 'not_found' });
    await setWaitsForVolumes(userIdOf(req), id, p.data.on);
    return { waiting: p.data.on };
  });

  app.post('/api/series/:id/volumes/refresh', async (req, reply) => {
    if (!actsAsAdmin(req)) return reply.code(403).send({ error: 'forbidden' });
    const { id } = req.params as { id: string };
    await komga.series(vc(req), id);
    if (!OWNED) return reply.code(404).send({ error: 'not_found' });
    const v = await refreshVolumes(id);
    return { ...v, waiting: await waitsForVolumes(userIdOf(req), id) };
  });

  app.put('/api/series/:id/volumes/manual', async (req, reply) => {
    if (!actsAsAdmin(req)) return reply.code(403).send({ error: 'forbidden' });
    const { id } = req.params as { id: string };
    const p = z.object({ text: z.string().max(50_000).nullable() }).safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: 'bad_request', message: 'Send { text } or { text: null }' });
    await komga.series(vc(req), id);
    if (!OWNED) return reply.code(404).send({ error: 'not_found' });
    const errors = parseManual(p.data.text).errors;
    if (errors.length) return reply.code(400).send({ error: 'bad_lines', message: `Line ${errors.slice(0, 5).join(', ')} could not be read`, lines: errors });
    const v = await setManual(id, p.data.text);
    return { ...v, waiting: await waitsForVolumes(userIdOf(req), id) };
  });

  /**
   * One chapter of a series by its number (the search box's "dandadan 213", 2026-11-18): the chapter on the server to read, if there is one,
   * and whether a followed source lists the number at all. A whole number also finds its first part (213 -> 213.1) when 213 itself is
   * not here. Hidden from a viewer who may not see the series, like every series route.
   */
  app.get('/api/series/:id/chapter', async (req, reply) => {
    const { id } = req.params as { id: string };
    const n = Number((req.query as { n?: string }).n);
    if (!Number.isFinite(n) || n < 0 || n > 1e6) return reply.code(400).send({ error: 'bad_request' });
    if (!(await seriesVisible(id, vc(req)))) return reply.code(404).send({ error: 'not_found' });
    const book = await one<{ id: string; number: number; title: string | null; chapter_name: string | null }>(
      `SELECT id, number::float8 AS number, title, chapter_name FROM lib_books
        WHERE series_id = $1 AND pruned_at IS NULL AND (number = $2::real OR (floor(number) = $2::real AND $2::real = floor($2::real)))
        ORDER BY (number = $2::real) DESC, number, file LIMIT 1`, [id, n]);
    const listed = !!(await one('SELECT 1 FROM series_listing WHERE series_id = $1 AND number = $2::real', [id, n]));
    return { book: book ? { id: book.id, number: Number(book.number), chapterName: book.chapter_name } : null, listed };
  });

  app.get('/api/series/:id/books', async (req) => {
    const { id } = req.params as { id: string };
    const { page = '0', size = '200', sort } = req.query as Record<string, string>;
    const res = await komga.seriesBooks(vc(req), id, Number(page), Number(size), sort || undefined);
    const content = await booksForUser(req, res.content);
    // An admin's chapter menu copies the file's full path (#136). Nobody else is told where anything is on the host.
    if (!actsAsAdmin(req) || !OWNED) return { ...res, content };
    const paths = await bookPaths(content.map((b: any) => b.id));
    return { ...res, content: content.map((b: any) => (paths.has(b.id) ? { ...b, path: paths.get(b.id) } : b)) };
  });

  /**
   * The chapters the sources list that this server does not hold, with the reason each is absent -- the
   * ghost rows on the series page. Read from the listing the updater persisted at the last check, never
   * from the sources themselves: a page open is not a reason to hit a site, and "as of the last check" is
   * the truthful answer anyway (lib/seriesListing.ts).
   *
   * Resolved through the same visibility gate as the series itself: `komga.series` throws 404 for anything
   * this viewer cannot open, so a capped member cannot learn what a walled-off series is missing. The
   * downloader's error text names hosts and paths, so `reason` goes to admins only.
   */
  app.get('/api/series/:id/listing', async (req) => {
    const { id } = req.params as { id: string };
    await komga.series(vc(req), id);
    // The slow archive's boundary rides along (#117): a number it will fetch reads 'archive', and `archive` is
    // its line on the page, or null.
    const f = await one<{ chapter_floor: number | null; archive_boundary: number | null }>(
      `SELECT chapter_floor, (SELECT a.boundary FROM archive_queue a WHERE a.series_id = s.id AND a.state IN ('queued', 'paused')) AS archive_boundary
         FROM lib_series s WHERE id = $1`, [id]);
    const floor = f?.chapter_floor == null ? null : Number(f.chapter_floor);
    const archiveBoundary = f?.archive_boundary == null ? null : Number(f.archive_boundary);
    // How the series is numbered and why (#116): the series page's notice. Every viewer who can open the series
    // reads it -- it explains the numbers they see; the controls beside it are the admin's.
    // `deletedAsGhosts` (lib/deletedGhosts.ts): the admin's "Show deleted chapters as ghosts", for every viewer -- the
    // page draws a deliberately deleted chapter as a ghost row from it. Here rather than in the series' admin block,
    // which only an admin is sent.
    const [listing, numbering, archive, deletedAsGhosts] = await Promise.all([
      listingFor(id, { floor, archiveBoundary, admin: actsAsAdmin(req), userId: userIdOf(req) }),
      numberingSummary(id),
      archiveSummaryFor(id, userIdOf(req)).catch(() => null),
      deletedAsGhostsOn(),
    ]);
    return { ...listing, numbering, archive, deletedAsGhosts };
  });

  /**
   * The runs of chapter numbers the series is missing (#236), for the reader's "Chapters 44–99 are missing here" as it
   * moves on to the next chapter: the Health card's own rule, less the runs an admin ignored there (lib/seriesGaps.ts).
   * Behind the series' own gate, like the listing: `komga.series` answers 404 for a series this viewer cannot open.
   */
  app.get('/api/series/:id/gaps', async (req) => {
    const { id } = req.params as { id: string };
    await komga.series(vc(req), id);
    return { gaps: await seriesGaps(id) };
  });

  /**
   * Mark chapters this server does not hold read, or un-mark them (#69): the ghost rows' read tick. The body
   * names numbers; lib/listingProgress resolves each one -- a number the library holds (a chapter that landed
   * since the page loaded, or a tombstone) is marked on its row like any chapter, a listed number with no row
   * becomes a listing_progress mark, anything else is `not_listed`.
   *
   * ⚠️ THE LISTING IS THE AUTHORISATION, as it is for a manual fetch, and the series gate is the listing
   * route's own: `komga.series` throws 404 for anything this viewer cannot open, so a walled-off member can
   * neither mark nor probe which numbers a hidden series lists. NOT gated on canDownload: a mark touches only
   * the caller's own rows and costs no bytes, so a member who may not fetch may still keep track. NOT gated on
   * komga_ghost_chapters either: that switch is about what a paired phone sees, and the page has always drawn
   * these rows.
   *
   * ⚠️ Bounded: at most LISTING_MARK_MAX numbers, each finite in 0..1e6 -- the numbers are cast to real[], and a
   * value past float4 range made Postgres throw 22003 as a 500 on the fetch route (sources.ts). Reintroduce by
   * dropping `.max(1e6)`: "a mark request is bounded" in listingProgress.int.test.ts reads 500.
   *
   * ⚠️ ONE tracker push per request, and only when a POST moved something: the write is set-based precisely so
   * a 500-number tick is not 500 AniList calls (lib/progress writeProgress pushes on every completed write).
   * The push itself counts marks only as a contiguous run (lib/trackers seriesProgressFor). A DELETE pushes
   * nothing, which leaves the tracker ahead -- the safe direction. Neither writes reading_events.
   * ⚠️ New marks alone push only with komga_ghost_chapters on: with it off seriesProgressFor ignores them, so
   * the push could only repeat the number already sent -- outbound traffic v0.42.0 never made. A number marked
   * on its own chapter row (`viaBook`) is ordinary progress and pushes either way. Reintroduce by pushing on
   * `marked` regardless: "with the ghost switch off, a mark sends nothing to a tracker" in
   * listingProgress.int.test.ts sees a push.
   */
  const listingMarkBody = z.object({
    numbers: z.array(z.number().finite().min(0).max(1e6)).min(1).max(LISTING_MARK_MAX),
  });
  app.post('/api/series/:id/listing-progress', async (req) => {
    const { id } = req.params as { id: string };
    const { numbers } = listingMarkBody.parse(req.body ?? {});
    await komga.series(vc(req), id);
    const uid = userIdOf(req);
    const r = await markNumbers(uid, id, numbers, 'web');
    if (r.viaBook > 0 || (r.marked > 0 && (await ghostsEnabled()))) pushSeriesProgressAsync(uid, id);
    return { ok: true, marked: r.marked, viaBook: r.viaBook, skipped: r.skipped };
  });
  app.delete('/api/series/:id/listing-progress', async (req) => {
    const { id } = req.params as { id: string };
    const { numbers } = listingMarkBody.parse(req.body ?? {});
    await komga.series(vc(req), id);
    const r = await unmarkNumbers(userIdOf(req), id, numbers);
    return { ok: true, unmarked: r.unmarked, viaBook: r.viaBook };
  });

  /** When the series' sources were last listed, as the listing routes report it. */
  const checkedAtOf = async (id: string): Promise<string | null> => {
    const s = await one<{ source_checked_at: Date | null }>('SELECT source_checked_at FROM lib_series WHERE id = $1', [id]);
    const v = s?.source_checked_at ?? null;
    return v == null ? null : v instanceof Date ? v.toISOString() : new Date(v).toISOString();
  };

  /**
   * Who scanlates this series: one entry per group with how much it released, which chapters, when the
   * last was, its rhythm and whether it has gone quiet, and how many of its chapters are on this server.
   *
   * From the persisted listing's copies plus the group stamps on the files -- never from the sources on a
   * page open, for the reason the ghost list gives. Same visibility gate as the series: `komga.series`
   * throws 404 for anything this viewer cannot open, so a walled-off member cannot learn who releases a
   * series they cannot see. Any viewer who can open the series may read it; ranking and blocking the
   * groups is the admin route (GET /api/admin/series/:id/scanlators), which carries these same figures.
   */
  app.get('/api/series/:id/groups', async (req) => {
    const { id } = req.params as { id: string };
    await komga.series(vc(req), id);
    // A notice chapter the admin hides (lib/noticeChapters.ts) is nobody's release here either: a listed number by
    // what the listing says of it, a file by its own pages.
    const rows = await q<{ number: number; copies: ListingCopy[] }>(
      `SELECT l.number, l.copies FROM series_listing l WHERE l.series_id = $1 AND NOT ${noticeListed('l')}`, [id]);
    const copies: StatCopy[] = [];
    for (const r of rows) for (const c of r.copies ?? []) copies.push({ ...c, number: Number(r.number) });
    // Live rows only: a tombstone's group is a file that is no longer here, and "3 on this server" has to
    // count what a reader can open.
    const onDisk = await q<{ number: number; scanlator: string | null }>(
      `SELECT b.number, b.scanlator FROM lib_books b
        WHERE b.series_id = $1 AND b.pruned_at IS NULL AND b.scanlator IS NOT NULL AND NOT ${noticeBook('b.id')}`, [id]);
    return { checkedAt: await checkedAtOf(id), content: groupStats(copies, onDisk.map((b) => ({ number: Number(b.number), scanlator: b.scanlator }))) };
  });

  /**
   * Every version of every listed chapter: per number, each copy the sources list with its group, language,
   * page count and date, flagged `chosen` (the copy the release rules picked), `blocked` (every group on it
   * is blocked by the effective preferences -- shown so a person can pick it anyway) and `onDisk` (this
   * copy is the one on this server, as far as the file's stamps can tell).
   *
   * `onDisk` is best effort by construction. A file is stamped with the source it came from and the group
   * string it was released under, not with a chapter id, so a copy is "on disk" when a live row for the
   * number came from the same source and its group stamp splits to the same set of groups; a row with no
   * group stamp at all (a file the scanner found, or one from before v0.31.0) can only be matched to the
   * chosen copy, which is the one the sweep would have taken -- and such a row usually has no source stamp
   * either (setBookMeta writes both columns together, and nothing else writes them), so an unknown
   * provenance matches the chosen copy from any source rather than none. A number listed before v0.33.0
   * has an empty `copies` until its next check, and the client hides the versions pill for it.
   *
   * `chosen` is what the rules would take, so a `blocked` number -- every copy dropped, the first kept in
   * `chosen` only for display (lib/seriesListing.ts) -- has no chosen copy at all: the rules took nothing.
   *
   * v0.62.0, chapters in the series' language (lib/copyLanguage.ts): a copy's `otherLanguage` is its language when it
   * is known to be another than the series' -- a copy the rules never take, labelled so the sheet can say why -- and
   * the answer's `otherLanguage` lists the chapters HERE in another language that a copy in the series' language can
   * replace: the notice above the chapter list, whose Fetch them again (POST /api/admin/series/:id/chapters/refetch)
   * replaces each file in place. Only a file that route can replace (the downloader's own path in the download root),
   * only a number with such a copy, and nothing at all for a series whose language no source serves (languageRules).
   */
  app.get('/api/series/:id/versions', async (req) => {
    const { id } = req.params as { id: string };
    await komga.series(vc(req), id);
    // Not the versions of a notice the admin hides, by what the listing says of it (lib/noticeChapters.ts).
    const rows = await q<{ number: number; title: string | null; source_id: string; status: string; chosen: { sourceId?: string } | null; copies: ListingCopy[] }>(
      `SELECT l.number, l.title, l.source_id, l.status, l.chosen, l.copies FROM series_listing l
        WHERE l.series_id = $1 AND NOT ${noticeListed('l')} ORDER BY l.number`, [id]);
    const books = await q<{ id: string; number: number; source_id: string | null; scanlator: string | null; source_chapter_id: string | null;
                             chapter_name: string | null; lang: string | null; root: string | null; file: string; number_end: number | null }>(
      `SELECT id, number, source_id, scanlator, source_chapter_id, chapter_name, lang, root, file, number_end
         FROM lib_books WHERE series_id = $1 AND pruned_at IS NULL`, [id]);
    const booksOf = new Map<number, typeof books>();
    for (const b of books) {
      const n = Number(b.number);
      const list = booksOf.get(n);
      if (list) list.push(b); else booksOf.set(n, [b]);
    }
    const prefs = await effectivePrefsFor(await readSeriesPrefs(id));
    const blockedKeys = new Set(prefs.blocked.map(normGroup).filter(Boolean));
    const keysOf = (groups: string[]) => groups.map(normGroup).filter(Boolean).sort().join('\n');
    const names = new Map<string, string>();
    const sourceName = (sid: string) => {
      let n = names.get(sid);
      if (n === undefined) { n = getSource(sid)?.name ?? sid; names.set(sid, n); }
      return n;
    };
    const series = await one<{ folder: string; source_id: string | null; colored_ref_source: string | null; colored_ref_listing: Array<{ sourceId: string; number: number; title: string | null; scanlator: string | null; groups: string[]; pages: number | null; publishedAt: string | null }> | null }>(
      'SELECT folder, source_id, colored_ref_source, colored_ref_listing FROM lib_series WHERE id = $1', [id]);
    // A colored edition that is its own title (lib/bookVersions.ts refreshColoredListing): its chapters as copies under the reserved key, so
    // every chapter it has shows its colored version at once, downloaded or not. Keyed by number; the first listed per number.
    const coloredBy = new Map<number, NonNullable<NonNullable<typeof series>['colored_ref_listing']>[number]>();
    for (const c of series?.colored_ref_listing ?? []) { const k = numKey(c.number); if (!coloredBy.has(k)) coloredBy.set(k, c); }
    const coloredName = series?.colored_ref_source ? `${getSource(series.colored_ref_source)?.name ?? series.colored_ref_source}` : '';
    const followed = [
      ...(series?.source_id ? [series.source_id] : []),
      ...(await q<{ source_id: string }>('SELECT source_id FROM series_sources WHERE series_id = $1', [id])).map((f) => f.source_id),
    ];
    const { inLanguage } = await languageRulesFor(id, followed).catch((): LanguageRules => ({}));
    /** A copy's language when it is known to be another than the series'; null when it is the series' or unknown. */
    const otherLanguageOf = (c: { lang?: string | null; source?: string | null }) =>
      inLanguage && !inLanguage(c) ? copyLang(c) : null;
    let otherLanguage: { series: string; langs: string[]; bookIds: string[] } | null = null;
    if (inLanguage && series) {
      const replaceable = new Set(rows.filter((r) => r.copies?.some((c) => inLanguage(c))).map((r) => Number(r.number)));
      const tally = new Map<string, number>();
      const bookIds: string[] = [];
      for (const b of books) {
        const number = Number(b.number);
        if (b.number_end != null || b.root !== DL_ROOT || !isOwnFile(b.file, series.folder, number) || !replaceable.has(number)) continue;
        const lang = otherLanguageOf({ lang: b.lang, source: b.source_id });
        if (!lang) continue;
        bookIds.push(b.id);
        tally.set(lang, (tally.get(lang) ?? 0) + 1);
      }
      if (bookIds.length) {
        otherLanguage = {
          series: (await seriesLanguage(id)).lang,
          langs: [...tally].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([l]) => l),
          bookIds,
        };
      }
    }
    return {
      checkedAt: await checkedAtOf(id),
      otherLanguage,
      content: rows.map((r) => {
        const number = Number(r.number);
        const here = booksOf.get(number) ?? [];
        // Copies from one source and one group under different titles are different posts that share a number
        // (#116), and the group stamp cannot tell them apart: the chapter name the file was saved under can.
        const titleOf = (c: ListingCopy) => (c.title ?? r.title ?? '').trim();
        const namesDiffer = (c: ListingCopy) => (r.copies ?? []).some((o) => o !== c && o.source === c.source
          && keysOf(o.groups ?? []) === keysOf(c.groups ?? []) && titleOf(o) !== titleOf(c));
        // A chapter-id stamp decides only when it names one of this number's copies. One that names none -- the
        // engine re-created its chapter ids (a reinstall), or the stamp outlived a replacement from another copy
        // -- says nothing about which copy the file is, and the group and name rule below still can (#116 review).
        // Reintroduce by trusting any stamp: "a stamp that names no listed copy falls back to the group" in
        // groupsAndVersions.int.test.ts shows no copy on disk.
        const stamped = (b: { source_chapter_id: string | null }) =>
          !!b.source_chapter_id && (r.copies ?? []).some((o) => o.sourceId === b.source_chapter_id);
        const colored = coloredBy.get(numKey(number));
        const coloredCopy = colored ? [{
          key: `@colored:${colored.sourceId}`, source: '@colored', sourceName: coloredName, title: colored.title, groups: colored.groups ?? [],
          scanlator: colored.scanlator, lang: null, otherLanguage: null, pages: colored.pages, publishedAt: colored.publishedAt,
          chosen: false, blocked: false, onDisk: false,
        }] : [];
        return {
          number,
          copies: [...coloredCopy, ...(r.copies ?? []).map((c) => {
            // Reintroduce by dropping the status check: chapter 5 in groupsAndVersions.int.test.ts reads
            // chosen AND blocked on one copy, and the page shows both pills on a version nobody chose.
            const chosen = r.status !== 'blocked' && c.source === r.source_id && c.sourceId === r.chosen?.sourceId;
            const keys = keysOf(c.groups ?? []);
            return {
              key: `${c.source}:${c.sourceId}`,
              source: c.source,
              sourceName: sourceName(c.source),
              // The copy's own title (v0.49.0); a row stored before copies had titles lends its own.
              // Reintroduce by dropping it: "every version carries its own title" in groupsAndVersions.int.test.ts
              // reads undefined.
              title: c.title ?? r.title ?? null,
              groups: c.groups ?? [],
              scanlator: c.scanlator ?? null,
              lang: c.lang ?? null,
              otherLanguage: otherLanguageOf(c),
              pages: c.pages ?? null,
              publishedAt: c.publishedAt ?? null,
              chosen,
              // A copy with no groups is never blocked: the blocklist names groups, and there is none to name.
              blocked: (c.groups ?? []).length > 0 && (c.groups ?? []).every((g) => blockedKeys.has(normGroup(g))),
              // A stamped file must match on source AND groups; an unstamped one is the chosen copy whatever
              // its source column says, NULL included -- on an install older than v0.31.0 most files are
              // NULL there, and requiring the source first left every one of them "not on disk".
              // Reintroduce by requiring `b.source_id === c.source` ahead of the stamp check: chapter 7 in
              // groupsAndVersions.int.test.ts reads [false].
              // A file stamped with the post it came from (v0.49.0, lib_books.source_chapter_id) is that post and no
              // other; the stamps below are for files older than that.
              onDisk: here.some((b) => stamped(b)
                ? b.source_chapter_id === c.sourceId && (b.source_id == null || b.source_id === c.source)
                : b.scanlator
                ? b.source_id === c.source && keysOf(groupsOf({ scanlator: b.scanlator })) === keys
                  && (!namesDiffer(c) || !b.chapter_name || b.chapter_name === chapterName(titleOf(c), number))
                : (b.source_id == null || b.source_id === c.source) && chosen),
            };
          })],
        };
      }),
    };
  });

  app.get('/api/books/:id', async (req) => {
    const { id } = req.params as { id: string };
    const b = await komga.book(vc(req), id);
    return (await booksForUser(req, [b]))[0];
  });

  app.get('/api/books/:id/pages', async (req, reply) => {
    const { id } = req.params as { id: string };
    // Review #5 (2026-12-21): is the chapter's file there at all? A row can keep its page count after its file went (Frieren
    // Ch. 301), and the reader then drew "Page did not load" on every page. `x-file: missing` lets it say what is wrong and
    // offer Fetch again; the check also stamps the row (lib/missingFile.ts), so Keep reading stops offering it and Health
    // lists it. One stat, beside the page list.
    const [pages, chosen, file] = await Promise.all([
      komga.bookPages(vc(req), id),
      chosenVersion(userIdOf(req), id),
      checkBookFile(id).catch(() => 'unknown' as const),
    ]);
    // Another source's copy (lib/bookVersionsRead.ts) is plain pages: junk marks, spread marks and joins, and panel boxes are the
    // endorsed file's, and a copy with a different page count would take them on the wrong image.
    if (chosen) return pages;
    if (file === 'missing') reply.header('x-file', 'missing');
    // `junk` rides along on the page list rather than being its own request, so the reader and the offline
    // download manifest -- which both read this route -- get it without either knowing the feature exists.
    // A chapter whose pages have not been hashed yet simply comes back with nothing flagged.
    const junk = await junkPagesFor(id).catch(() => new Set<number>());
    // v0.89.0 (#262): the caller's own marks ride along the same way, `mark` on the first page of a pair (lib/spreadMarks.ts):
    // this account's word on where its spreads are, which the reader applies over the detector's joins below.
    const marks = Array.isArray(pages) ? await marksFor(userIdOf(req), id, pages.length).catch(() => new Map()) : new Map();
    // Panel detection (lib/panelJob.ts): where a page's panels are, and how large its lettering is, for Reader → Panel view. Only
    // pages somebody found panels on -- a chapter nothing has run on comes back exactly as it did.
    const panels = Array.isArray(pages) ? await panelsFor(id).catch(() => new Map<number, { boxes: number[][]; textH: number | null }>()) : new Map<number, { boxes: number[][]; textH: number | null }>();
    const listed = (junk.size || marks.size || panels.size) && Array.isArray(pages)
      ? pages.map((p: any) => ({ ...p, ...(junk.has(p.number) ? { junk: true } : {}), ...(marks.has(p.number) ? { mark: marks.get(p.number) } : {}), ...(panels.has(p.number) ? { panels: panels.get(p.number) } : {}) }))
      : pages;
    // #229, opt-in: a reader who turned Join split double pages on asks with ?spreads=1, and the pages a source cut from
    // one spread come back with `join` (which side the next page is on). Only READ here: a chapter not measured yet is
    // queued for the background measure (lib/spreadMeasure.ts) and answered as it is, and `x-spreads: pending` tells the
    // reader to ask again shortly. Without the parameter the list is exactly what it was, and nothing is measured.
    if ((req.query as Record<string, string>).spreads !== '1' || !Array.isArray(listed)) return listed;
    const s = await spreadsFor(id, listed.length);
    reply.header('x-spreads', s.state);
    return s.joins.size ? listed.map((p: any) => (s.joins.has(p.number) ? { ...p, join: s.joins.get(p.number) } : p)) : listed;
  });

  // Mark or un-mark one page by hand. A person's call outranks the heuristic in both directions.
  app.put('/api/books/:id/pages/:n/junk', async (req, reply) => {
    // The flag is shared by every account, so only an admin may set it (and a write-scoped API token of theirs is not enough).
    if (!actsAsAdmin(req)) return reply.code(403).send({ error: 'forbidden' });
    const { id, n } = req.params as { id: string; n: string };
    const page = Number(n);
    const body = (req.body ?? {}) as { junk?: boolean | null };
    // ⚠️ Resolved through the SAME visibility gate as reading the page list, and for a stronger reason than
    // the read side has: this flag is not personal. It changes what every account sees. Writing straight
    // from the params would let a member hide pages in a library they cannot even open, in a chapter nobody
    // with access ever looked at. `bookPages` returns nothing for a book the caller cannot see, which makes
    // "did that resolve?" the whole check -- and it bounds the page number as a side effect.
    // Reintroduce by writing setPageOverride directly from :id and :n: a member with no grant on a library
    // can then flag pages in it, and the flag sticks for the admin too.
    const pages = await komga.bookPages(vc(req), id);
    if (!Array.isArray(pages) || !pages.length) return reply.code(404).send({ error: 'not_found' });
    if (!Number.isInteger(page) || page < 1 || page > pages.length) {
      return reply.code(400).send({ error: 'bad_page' });
    }
    const v = body.junk === null || body.junk === undefined ? null : !!body.junk;
    await setPageOverride(id, page, v);
    return { ok: true };
  });

  // v0.89.0 (#262): this account's word on the pair (n, n + 1) -- `join` shows it as one spread, `split` takes the
  // detector's join apart, null lets the detector's answer stand (lib/spreadMarks.ts). Unlike the flag above it changes
  // nothing for anyone else, and it is still resolved through the page list's visibility gate, which also bounds `n`: it
  // must start a pair. Answers the chapter's marks as they now are. Reintroduce by writing from :id unchecked: "a chapter
  // the account may not open" in spreadMarks.int.test.ts saves a mark on it.
  // `pages`, when sent, is the page count the reader is looking at: a downloaded copy can be an older file of the chapter,
  // whose page numbers are not this file's, so a mark made on it is refused (409) rather than put on other pages.
  app.put('/api/books/:id/pages/:n/spread', async (req, reply) => {
    const { id, n } = req.params as { id: string; n: string };
    const page = Number(n);
    const body = z.object({ mark: z.enum(['join', 'split']).nullable(), pages: z.number().int().min(1).optional() }).safeParse(req.body ?? {});
    if (!body.success) return reply.code(400).send({ error: 'bad_mark' });
    const pages = await komga.bookPages(vc(req), id);
    if (!Array.isArray(pages) || !pages.length) return reply.code(404).send({ error: 'not_found' });
    if (!Number.isInteger(page) || page < 1 || page >= pages.length) return reply.code(400).send({ error: 'bad_page' });
    if (body.data.pages !== undefined && body.data.pages !== pages.length) return reply.code(409).send({ error: 'pages_changed' });
    try {
      return { marks: marksJson(await setMark(userIdOf(req), id, page, body.data.mark, pages.length)) };
    } catch (e) {
      // A chapter with no library row of its own (a Komga-backed server): nothing to keep a mark against.
      if ((e as { code?: string })?.code === '23503') return reply.code(404).send({ error: 'not_found' });
      throw e;
    }
  });

  // Smart-offline plan: the next N unread chapters of each favorite the user should keep offline.
  app.get('/api/offline/plan', async (req) => {
    const uid = userIdOf(req);
    const n = Math.min(10, Math.max(1, Number((req.query as Record<string, string>).perSeries) || 3));
    const favAll = (await q<{ series_id: string }>('SELECT series_id FROM favorites WHERE user_id = $1', [uid])).map((r) => r.series_id);
    // Filtered too: while 18+ is hidden, the smart-offline planner should not be quietly pulling adult
    // chapters onto the device and parking them in Downloads.
    const planShown = await browsableIds(favAll, vc(req));
    const favIds = favAll.filter((id) => planShown.has(id));
    const out: { bookId: string; seriesId: string }[] = [];
    // Every chapter, not the first 1000: past chapter 1000 of One Piece the unread ones were all beyond
    // the page and the plan came back empty.
    for (const sid of favIds) {
      const raw = await komga.seriesBooks(vc(req), sid, 0, 100000, 'metadata.numberSort,asc').catch(() => null);
      if (!raw) continue;
      const books = await booksForUser(req, raw.content);
      // A pruned chapter has no pages to download; planning it would queue a manifest that answers 410.
      const unread = books.filter((b: any) => !b.readProgress?.completed && !b.pruned).slice(0, n);
      for (const b of unread) out.push({ bookId: b.id, seriesId: sid });
    }
    return { content: out };
  });

  app.get('/api/books/:id/next', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      return await komga.bookNext(vc(req), id);
    } catch {
      return reply.code(404).send({ error: 'no_next' });
    }
  });

  // Write progress: always to this user's read_progress + history; admin also mirrors to Komga.
  app.put('/api/books/:id/progress', async (req, reply) => {
    const uid = userIdOf(req);
    const { id } = req.params as { id: string };
    const { page, completed, seriesId, deviceId, silent, at, incognito } = progressBody.parse(req.body ?? {});

    let sid: string | undefined;
    let done = completed;
    let unavailable = false;
    // Always resolve the book, and take the series from IT. Which series a chapter belongs to is the server's
    // fact, not the client's, and this lookup used to be skipped exactly when the body carried both a
    // seriesId and completed:true -- the completion ping, and every replay the offline outbox sends. A phone
    // that was offline while an admin merged duplicates then filed finished chapters under the merged-away
    // id: `seriesProgress` (lib/enrich.ts) groups by series_id so they never counted toward the survivor, and the Continue
    // Reading query excludes it via `merged_into IS NULL`, so the series simply vanished from the rail and
    // read as permanently unread. Nothing repaired it afterwards, because the merge's fix-up had already run.
    try {
      const b = await komga.book(vc(req), id);
      sid = b?.seriesId;
      // Safety net for any client: reaching the last page IS completion, even if the client never sends the
      // explicit completed ping (fast scroll-past starved streaks/leaderboard).
      if (!done && reachedEnd(page, b?.media?.pagesCount ?? 0)) done = true;
    } catch (e: any) {
      // A 404 means the chapter is genuinely gone, hidden, or was never this account's to see, and the outbox
      // should drop it. Anything else is the database having a moment -- and since the outbox treats 4xx as
      // permanent, answering that with 404 would make the client throw away a chapter somebody really read.
      if (e?.statusCode !== 404) unavailable = true;
    }
    if (unavailable) return reply.code(503).send({ error: 'unavailable' });

    // No series means the chapter is gone, hidden, or was never visible to this account. That used to fall
    // back to seriesId 'unknown', which migration 0004 made impossible to store: read_progress now has a
    // foreign key to lib_series, and no row has that id, so every such write became a 500. The client that
    // actually hits this is the offline outbox replaying a queued page for a series deleted or merged since
    // -- and a 500 is a retry forever, where a 404 lets it drop the entry.
    if (!sid) return reply.code(404).send({ error: 'not_found' });

    await writeProgress({ userId: uid, bookId: id, seriesId: sid, page, completed: done, silent, deviceId, at, incognito });

    if (NATIVE_PROGRESS && actsAsAdmin(req)) komga.setReadProgress(vc(req), id, page, done).catch(() => {});
    return reply.send({ ok: true });
  });
}
