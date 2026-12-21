// The series page's first screen in one request (lib/seriesFirstScreen.ts, bff routes/seriesFirstScreen.ts; fork 2026-12-21).
// The page used to open with ~18 requests of its own; now one bundle fills its queries. What must hold:
// - the page's own queries ask nothing while the bundle is on its way (they join its fetch),
// - after that every query is the page's own again: a liveUpdates change refreshes each part from ITS route, never from the
//   bundle it first came in,
// - what the bundle could not give is asked for from the route, and a refusal reads as the route's own refusal,
// - parts still fresh are not asked again, and the keys and URLs are the page's own.
// Every guard names the edit that makes it fail again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';
import { QueryClient, QueryObserver, type QueryKey } from '@tanstack/react-query';
import { PARTS, prefetchFirstScreen, partsToAsk, answerFrom, needsAsking, type Viewer } from '../lib/seriesFirstScreen';
import { applyChange, keysFor, type Change } from '../lib/liveUpdates';
import { ApiError, setCurrentUser } from '../lib/api';

const ROOT = join(__dirname, '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const ID = 's_abc';
const ADMIN: Viewer = { isAdmin: true, canDownload: true, talk: true };
const MEMBER: Viewer = { isAdmin: false, canDownload: false, talk: true };
const tick = () => new Promise((r) => setTimeout(r, 0));
const client = () => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false } } });
const BOOKS_URL = `/api/series/${ID}/books?page=0&size=1000&sort=metadata.numberSort,asc`;

/** A server: the bundle (answering each asked part with `{from:'bundle', url}`) and every route (`{from:'route', url}`). */
function fakeServer(over: Record<string, { status: number; body?: unknown }> = {}) {
  const calls: string[] = [];
  const get = async (url: string): Promise<any> => {
    calls.push(url);
    const m = /^\/api\/series\/([^/]+)\/first-screen\?parts=(.*)$/.exec(url);
    if (m) {
      const names = m[2].split(',');
      const answers: Record<string, unknown> = {};
      for (const p of PARTS.filter((x) => names.includes(x.name))) {
        const u = p.url(m[1]);
        answers[u] = over[u] ?? { status: 200, body: u === BOOKS_URL ? { content: [{ id: 'b1' }], totalElements: 1 } : { from: 'bundle', url: u } };
      }
      return { answers };
    }
    return url.includes('/books?') ? { content: [{ id: 'route-book' }], totalElements: 1 } : { from: 'route', url };
  };
  return { calls, get };
}

/** The page's own query for a part: its key, and a queryFn that asks the route (as the page's does). */
function observe(qc: QueryClient, key: QueryKey, fn: () => Promise<unknown>) {
  const o = new QueryObserver(qc, { queryKey: key, queryFn: fn });
  const unsub = o.subscribe(() => {});
  return { o, unsub };
}

test('one bundle for the whole first screen, and the page\'s queries join it instead of asking', async () => {
  const qc = client();
  const srv = fakeServer();
  const asked = prefetchFirstScreen(qc, ID, ADMIN, srv.get);
  assert.deepEqual(asked, ['series', 'books', 'listing', 'volumes', 'subscription', 'kept', 'scanlators', 'versionBlocks', 'comicsRun', 'stars', 'comments', 'otherTitles', 'sources', 'translate']);
  // The page mounts now: its own queries, with their own queryFns.
  const own: string[] = [];
  const listing = observe(qc, ['series-listing', ID], async () => { own.push('listing'); return { from: 'page' }; });
  const series = observe(qc, ['series', ID], async () => { own.push('series'); return { from: 'page' }; });
  await tick(); await tick();
  assert.deepEqual(own, [], 'a page query asked its route while the bundle was on its way');
  assert.equal(srv.calls.length, 1, 'one request');
  assert.match(srv.calls[0], /^\/api\/series\/s_abc\/first-screen\?parts=series,books,listing,/);
  assert.deepEqual(series.o.getCurrentResult().data, { from: 'bundle', url: `/api/series/${ID}` });
  assert.deepEqual(listing.o.getCurrentResult().data, { from: 'bundle', url: `/api/series/${ID}/listing` });
  // The chapters come the page's way (fetchAllBooks' page shape), from the bundle's page 0.
  const books = qc.getQueryData<{ content: { id: string }[]; totalPages: number }>(['series-books', ID]);
  assert.deepEqual(books?.content.map((b) => b.id), ['b1']);
  assert.equal(books?.totalPages, 1);
  // ...and afterwards each one is the page's own again: a refresh runs the page's queryFn, not the bundle.
  setCurrentUser('u1');
  await applyChange(qc, { kind: 'read', seriesId: ID });
  await tick();
  assert.deepEqual(own.sort(), ['listing', 'series'], 'liveUpdates no longer refreshes what the bundle brought');
  assert.equal(srv.calls.filter((u) => u.includes('first-screen')).length, 1, 'a refresh asked for the whole bundle again');
  assert.deepEqual(series.o.getCurrentResult().data, { from: 'page' });
  listing.unsub(); series.unsub();
});

test('every part the bundle brings is refreshed by liveUpdates, or by its own component on purpose', () => {
  // Reintroduce by adding a part under a key no change names: after an action it would go on showing the bundle's answer.
  const OWN_REFRESH: Record<string, string> = {
    stars: 'lib/chapterStars.ts toggles patch and invalidate it themselves',
    comments: 'the talk sheet refreshes its counts (lib/comments.ts)',
    otherTitles: 'AniList names; nothing in the app changes them',
    comicsRun: 'ComicRunBar polls a followed run every minute and reloads after its own actions',
    translate: 'the server\'s translation switch, refetched on its 5-minute stale window',
  };
  const kinds: Change[] = [
    { kind: 'read', seriesId: ID }, { kind: 'chapters', seriesId: ID }, { kind: 'series', seriesId: ID }, { kind: 'sources' },
  ];
  const covered = (k: QueryKey) => kinds.some((c) => keysFor(c).some((x) => JSON.stringify(k.slice(0, x.length)) === JSON.stringify(x)));
  for (const p of PARTS) {
    if (p.name in OWN_REFRESH) continue;
    assert.ok(covered(p.key(ID)), `${p.name} (${JSON.stringify(p.key(ID))}) is not refreshed by any liveUpdates change`);
  }
});

test('what the bundle lacks is asked from the route; a refusal is the route\'s refusal', async () => {
  // status 0 = left out as slow: the route is asked.
  const g: string[] = [];
  const get = async (u: string) => { g.push(u); return { from: 'route' }; };
  assert.deepEqual(await answerFrom({ answers: { '/x': { status: 0 } } }, '/x', get), { from: 'route' });
  assert.deepEqual(await answerFrom(null, '/x', get), { from: 'route' }, 'a bundle that failed');
  assert.deepEqual(await answerFrom({ answers: {} }, '/x', get), { from: 'route' }, 'an older server without the part');
  assert.deepEqual(await answerFrom({ answers: { '/x': { status: 200, body: { ok: 1 } } } }, '/x', get), { ok: 1 });
  assert.equal(g.length, 3);
  // A series gone for this reader stays a 404 (the page's `seriesFailed` reads `status`).
  await assert.rejects(answerFrom({ answers: { '/x': { status: 404 } } }, '/x', get), (e: unknown) => e instanceof ApiError && e.status === 404);
  await assert.rejects(answerFrom({ answers: { '/x': { status: 403 } } }, '/x', get), (e: unknown) => e instanceof ApiError && e.status === 403);

  // Whole path: the bundle fails outright, and every part asks its own route -- never worse than before.
  const qc = client();
  const calls: string[] = [];
  prefetchFirstScreen(qc, ID, MEMBER, async (u) => {
    calls.push(u);
    if (u.includes('first-screen')) throw new Error('offline');
    return u.includes('/books?') ? { content: [], totalElements: 0 } : { from: 'route', url: u };
  });
  await qc.fetchQuery({ queryKey: ['series', ID], queryFn: () => assert.fail('the page fn is not the one running') });
  assert.deepEqual(qc.getQueryData(['series', ID]), { from: 'route', url: `/api/series/${ID}` });
});

test('One Piece: page 0 from the bundle, the next thousand from the route', async () => {
  const qc = client();
  const calls: string[] = [];
  const first = Array.from({ length: 1000 }, (_, i) => ({ id: `b${i}` }));
  prefetchFirstScreen(qc, ID, MEMBER, async (u) => {
    calls.push(u);
    if (u.includes('first-screen')) return { answers: { [BOOKS_URL]: { status: 200, body: { content: first, totalElements: 1206 } } } };
    if (u.includes('/books?page=1')) return { content: Array.from({ length: 206 }, (_, i) => ({ id: `c${i}` })), totalElements: 1206 };
    return {};
  });
  const data = await qc.fetchQuery({ queryKey: ['series-books', ID], queryFn: () => assert.fail('page fn') }) as { content: unknown[] };
  assert.equal(data.content.length, 1206);
  assert.ok(calls.some((u) => u.includes('/books?page=1&size=1000')), 'chapters past 1000 were not asked');
  assert.ok(!calls.some((u) => u.includes('/books?page=0')), 'page 0 asked again beside the bundle');
});

test('only missing or stale parts are asked; a second open within their windows asks nothing', async () => {
  const qc = client();
  const now = Date.now();
  qc.setQueryData(['series', ID], { cached: true });
  qc.setQueryData(['series-volumes', ID], { cached: true }, { updatedAt: now - 60_000 }); // volumes keep 5 minutes
  qc.setQueryData(['series-listing', ID], { cached: true }, { updatedAt: now - 45_000 }); // the listing keeps 30 s
  const names = partsToAsk(qc, ID, MEMBER, now).map((p) => p.name);
  assert.ok(!names.includes('series') && !names.includes('volumes'), names.join());
  assert.ok(names.includes('listing'), 'a stale listing is asked again');
  // A member never asks admin parts or the source list; an admin never asks the member's group list.
  for (const n of ['scanlators', 'versionBlocks', 'comicsRun', 'sources']) assert.ok(!names.includes(n), n);
  assert.ok(names.includes('groups'));
  assert.ok(!partsToAsk(qc, ID, ADMIN, now).some((p) => p.name === 'groups'));
  assert.ok(!partsToAsk(qc, ID, { ...MEMBER, talk: false }, now).some((p) => p.name === 'comments'), 'talk switched off: no counts');
  // Marked stale by a change: asked again.
  await qc.invalidateQueries({ queryKey: ['series', ID] });
  assert.ok(needsAsking(qc, ['series', ID], 30_000));
  // Everything fresh: no request at all.
  const srv = fakeServer();
  prefetchFirstScreen(qc, ID, MEMBER, srv.get);
  await tick();
  const again = prefetchFirstScreen(qc, ID, MEMBER, srv.get);
  assert.deepEqual(again, [], 'a second open asked again');
  // Not a series id: nothing is asked.
  assert.deepEqual(prefetchFirstScreen(client(), '../admin', MEMBER, srv.get), []);
});

test('the parts are the page\'s own queries: same keys, same URLs, same stale windows', () => {
  // Reintroduce a drift (a key renamed on the page, a URL changed) and the bundle fills a query nobody reads while the
  // page asks for itself again.
  const want: Record<string, [string, RegExp]> = {
    series: ['lib/seriesPrefetch.ts', /queryKey: \['series', id\], queryFn: \(\) => api<Series>\(`\/api\/series\/\$\{id\}`\)/],
    books: ['lib/seriesBooks.ts', /`\/api\/series\/\$\{seriesId\}\/books\?page=\$\{p\}&size=\$\{BATCH\}&sort=metadata\.numberSort,asc`/],
    listing: ['app/series/page.tsx', /queryKey: \['series-listing', id\],\s*queryFn: \(\) => api<Listing>\(`\/api\/series\/\$\{id\}\/listing`\)/],
    volumes: ['components/VolumeList.tsx', /queryKey: \['series-volumes', id\],\s*queryFn: \(\) => api<SeriesVolumes>\(`\/api\/series\/\$\{encodeURIComponent\(id\)\}\/volumes`\)/],
    subscription: ['components/Follow.tsx', /const key = \['subscription', seriesId\];[\s\S]*?`\/api\/series\/\$\{encodeURIComponent\(seriesId\)\}\/subscription`/],
    kept: ['components/KeptVersions.tsx', /queryKey: \['kept', id\], queryFn: \(\) => api<Kept>\(`\/api\/series\/\$\{encodeURIComponent\(id\)\}\/kept`\)/],
    groups: ['components/SourcesSheet.tsx', /queryKey: \['series-groups', id\],\s*queryFn: \(\) => api<SeriesGroups>\(`\/api\/series\/\$\{id\}\/groups`\)/],
    scanlators: ['components/SourcesSheet.tsx', /queryKey: \['series-scanlators', id\],\s*queryFn: \(\) => api<ScanlatorInfo>\(`\/api\/admin\/series\/\$\{id\}\/scanlators`\)/],
    versionBlocks: ['app/series/page.tsx', /queryKey: \['series-version-blocks', id\],\s*queryFn: \(\) => api<\{ content: VersionBlock\[\] \}>\(`\/api\/admin\/series\/\$\{encodeURIComponent\(id\)\}\/version-blocks`\)/],
    comicsRun: ['components/ComicRun.tsx', /queryKey: \['comics-run', seriesId\],\s*queryFn: \(\) => api<[^>]+>\(`\/api\/admin\/comics\/runs\/\$\{encodeURIComponent\(seriesId\)\}`\)/],
    stars: ['lib/chapterStars.ts', /const key = \['chapterStars', seriesId\];[\s\S]*?`\/api\/bookmarks\?seriesId=\$\{encodeURIComponent\(seriesId\)\}&kind=chapter`/],
    comments: ['app/series/page.tsx', /queryKey: seriesTalkKey\(id\),\s*queryFn: \(\) => api<[^>]+>\(`\/api\/series\/\$\{id\}\/comments`\)/],
    otherTitles: ['components/OtherTitles.tsx', /queryKey: \['other-titles', seriesId\][\s\S]*?`\/api\/series\/\$\{encodeURIComponent\(seriesId\)\}\/other-titles`/],
    sources: ['app/series/page.tsx', /queryKey: \['sources'\],\s*queryFn: \(\) => api<[^>]+>\('\/api\/sources'\)/],
    translate: ['components/TranslateAhead.tsx', /queryKey: \['translate-available'\],\s*queryFn: \(\) => api<[^>]+>\('\/api\/translate'\)/],
  };
  assert.deepEqual(PARTS.map((p) => p.name).sort(), Object.keys(want).sort());
  for (const [name, [file, re]] of Object.entries(want)) assert.match(read(file), re, `${name}: ${file} no longer asks what the bundle gives`);
  // The keys in the table are those keys, for a sample id.
  const keyOf = (n: string) => JSON.stringify(PARTS.find((p) => p.name === n)!.key('s_1'));
  assert.equal(keyOf('comments'), JSON.stringify(['series-comments', 's_1']));
  assert.equal(keyOf('stars'), JSON.stringify(['chapterStars', 's_1']));
  // The versions list stays out: it is asked once the rows are there, and in the bundle it held them back on a slow phone.
  assert.ok(!PARTS.some((p) => p.name === 'versions'));
});

test('the series page makes the one call, ahead of its queries', () => {
  const page = read('app/series/page.tsx');
  const call = page.indexOf('useSeriesFirstScreen(id);');
  assert.ok(call > 0, 'the series page no longer asks for its first screen in one request');
  assert.ok(call < page.indexOf('useQuery({ ...seriesBooksQuery(id), enabled: !!id })'), 'placed after the queries it should fill');
  // A layout effect: it runs before any useQuery subscribes (they do in passive effects). Reintroduce a plain useEffect and
  // the page's queries on the same commit ask their routes before the bundle has started.
  assert.match(read('lib/seriesFirstScreen.ts'), /typeof window === 'undefined' \? useEffect : useLayoutEffect/);
});
