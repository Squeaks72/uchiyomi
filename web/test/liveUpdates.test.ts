// What a change means for the screen (lib/liveUpdates.ts, Tim 2026-12-21: "Mark previous as read" showed nothing until a
// reload). The map from a change to the answers that draw it, the optimistic read marks, and that every action that
// changes what is on screen goes through the map. Every guard names the edit that makes it fail again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';
import { QueryClient, type QueryKey } from '@tanstack/react-query';
import { applyChange, booksMarked, countsAfter, keysFor, keysForAll, markBooks, patchRead, pool, type Change } from '../lib/liveUpdates';
import { setCurrentUser } from '../lib/api';
import type { Book, Page, Series } from '../lib/types';

const ROOT = join(__dirname, '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const has = (keys: QueryKey[], k: QueryKey) => keys.some((x) => JSON.stringify(x) === JSON.stringify(k));

const book = (id: string, number: number, rp?: { page: number; completed: boolean }): Book =>
  ({ id, number, seriesId: 's1', media: { pagesCount: 20 }, readProgress: rp ?? null } as unknown as Book);
const page = (content: Book[]): Page<Book> => ({ content, totalElements: content.length } as unknown as Page<Book>);
const series = (read: number, unread: number, reading: number): Series =>
  ({ id: 's1', booksCount: read + unread + reading, booksReadCount: read, booksUnreadCount: unread, booksInProgressCount: reading,
    yomi: { favorite: false, rating: null, unread: unread + reading } } as unknown as Series);

test('a read mark refreshes every place that draws read state', () => {
  const keys = keysFor({ kind: 'read', seriesId: 's1' });
  // The chapter rows, the header's counts and Continue, the ghost rows' ticks.
  for (const k of [['series-books', 's1'], ['series', 's1'], ['series-listing', 's1']]) assert.ok(has(keys, k), `read misses ${JSON.stringify(k)}`);
  // Keep reading and the Home rails, the Library badges, a list's tiles, Updates. Reintroduce the old hand-kept list
  // (series-books, series, home) and the Library's unread badges and Updates stay as they were until a reload.
  for (const k of [['home'], ['hero'], ['library'], ['collection'], ['updates']]) assert.ok(has(keys, k), `read misses ${JSON.stringify(k)}`);
  // Another series' page is not asked again.
  assert.ok(!has(keys, ['series-books']), 'a read mark on one series refreshes every series');
});

test('a chapter change refreshes the rows, the versions, the downloads and Health', () => {
  const keys = keysFor({ kind: 'chapters', seriesId: 's1' });
  for (const k of [['series-books', 's1'], ['series-versions', 's1'], ['kept', 's1'], ['series-version-blocks', 's1'], ['series-hidden', 's1'],
    ['source-jobs'], ['library'], ['home'], ['health-summary'], ['admin-health']]) assert.ok(has(keys, k), `chapters misses ${JSON.stringify(k)}`);
});

test('library changes reach the named series, or every series when none is named', () => {
  const named = keysFor({ kind: 'library', seriesIds: ['a', 'b'] });
  for (const k of [['series', 'a'], ['series-books', 'b'], ['library'], ['home'], ['collections'], ['updates'], ['health-summary']]) assert.ok(has(named, k), `library misses ${JSON.stringify(k)}`);
  const any = keysFor({ kind: 'library' });
  assert.ok(has(any, ['series']) && has(any, ['series-books']), 'a library change with no ids must reach every series');
});

test('the other kinds', () => {
  assert.ok(has(keysFor({ kind: 'collections', collectionId: 'c' }), ['collection']));
  assert.ok(has(keysFor({ kind: 'sources' }), ['sources']) && has(keysFor({ kind: 'sources' }), ['admin-health']));
  assert.ok(has(keysFor({ kind: 'health', seriesId: 's1' }), ['series-books', 's1']));
  // A rating does not ask its own series again: the panel holds the new stars, and a refetch racing a second tap would undo it.
  assert.ok(!has(keysFor({ kind: 'rating', seriesId: 's1' }), ['series', 's1']));
  assert.ok(has(keysFor({ kind: 'rating', seriesId: 's1' }), ['library']));
  assert.ok(has(keysFor({ kind: 'keep-reading' }), ['home']));
  // A setting may change anything: the empty key, every query.
  assert.deepEqual(keysFor({ kind: 'settings' }), [[]]);
  // Each key once across several changes.
  const all = keysForAll([{ kind: 'read', seriesId: 's1' }, { kind: 'chapters', seriesId: 's1' }]);
  assert.equal(all.length, new Set(all.map((k) => JSON.stringify(k))).size);
});

test('applyChange refetches what is on screen and marks the rest stale', async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity } } });
  qc.setQueryData(['library', 'x'], { n: 1 });
  qc.setQueryData(['series-books', 's2'], { n: 1 });
  await applyChange(qc, { kind: 'read', seriesId: 's1' });
  assert.equal(qc.getQueryState(['library', 'x'])?.isInvalidated, true, 'the Library stays fresh after a read mark');
  assert.equal(qc.getQueryState(['series-books', 's2'])?.isInvalidated, false, 'another series was invalidated');
});

test('counts move from each chapter\'s own state', () => {
  const b = [book('a', 1), book('b', 2, { page: 3, completed: false }), book('c', 3, { page: 20, completed: true })];
  assert.deepEqual(countsAfter(series(1, 1, 1), b, true), { booksReadCount: 3, booksUnreadCount: 0, booksInProgressCount: 0 });
  assert.deepEqual(countsAfter(series(1, 1, 1), b, false), { booksReadCount: 0, booksUnreadCount: 3, booksInProgressCount: 0 });
});

test('booksMarked marks the named chapters only, last page for read and page 0 for unread', () => {
  const p = booksMarked(page([book('a', 1), book('b', 2)]), new Set(['a']), true);
  assert.deepEqual([p.content[0].readProgress?.completed, p.content[0].readProgress?.page, p.content[1].readProgress], [true, 20, null]);
});

test('patchRead shows the mark at once and its undo puts back only what it is told', () => {
  const qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const a = book('a', 1), b = book('b', 2), c = book('c', 3, { page: 4, completed: false });
  qc.setQueryData(['series-books', 's1'], page([a, b, c]));
  qc.setQueryData(['series', 's1'], series(0, 2, 1));
  const undo = patchRead(qc, 's1', [a, b, c], true);
  const now = qc.getQueryData<Page<Book>>(['series-books', 's1'])!;
  assert.deepEqual(now.content.map((x) => x.readProgress?.completed), [true, true, true]);
  assert.deepEqual(countsAfter(series(0, 2, 1), [], true), { booksReadCount: 0, booksUnreadCount: 2, booksInProgressCount: 1 });
  const s = qc.getQueryData<Series>(['series', 's1'])!;
  assert.deepEqual([s.booksReadCount, s.booksUnreadCount, s.booksInProgressCount], [3, 0, 0]);
  // The header and the Library card say yomi.unread first: it moves too. Reintroduce the counts alone and the header's
  // "N unread" stays where it was until the refetch (the Playwright walk caught this, 136 -> 136).
  assert.equal(s.yomi?.unread, 0);
  undo(['b', 'c']);
  const back = qc.getQueryData<Page<Book>>(['series-books', 's1'])!;
  assert.deepEqual(back.content.map((x) => x.readProgress?.completed ?? null), [true, null, false]);
  const s2 = qc.getQueryData<Series>(['series', 's1'])!;
  assert.deepEqual([s2.booksReadCount, s2.booksUnreadCount, s2.booksInProgressCount], [1, 1, 1]);
  assert.equal(s2.yomi?.unread, 2);
});

test('pool runs a few at a time and hands back what failed', async () => {
  let live = 0, peak = 0;
  const failed = await pool([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 3, async (n) => {
    live++; peak = Math.max(peak, live);
    await new Promise((r) => setTimeout(r, 5));
    live--;
    if (n % 4 === 0) throw new Error('no');
  });
  assert.equal(peak, 3);
  assert.deepEqual(failed.sort(), [4, 8]);
});

test('markBooks: marked on screen before any answer, refused writes put back, then refreshed', async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity } } });
  const books = [book('a', 1), book('b', 2), book('c', 3)];
  qc.setQueryData(['series-books', 's1'], page(books));
  qc.setQueryData(['library', 'x'], { n: 1 });
  setCurrentUser('u1');
  const seen: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string) => {
    seen.push(String(url));
    await gate;
    return new Response(null, { status: String(url).includes('/b/') ? 500 : 204 });
  }) as typeof fetch;
  try {
    const done = markBooks(qc, 's1', books, true, 'u1');
    // On screen before the server has answered anything: the old way showed nothing until the last write.
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(qc.getQueryData<Page<Book>>(['series-books', 's1'])!.content.map((x) => !!x.readProgress?.completed), [true, true, true]);
    // All three writes in flight at once, not one after another.
    assert.equal(seen.length, 3);
    release();
    assert.equal(await done, 1);
    assert.deepEqual(qc.getQueryData<Page<Book>>(['series-books', 's1'])!.content.map((x) => !!x.readProgress?.completed), [true, false, true]);
    assert.equal(qc.getQueryState(['library', 'x'])?.isInvalidated, true);
  } finally {
    globalThis.fetch = realFetch;
    setCurrentUser(null);
  }
});

// The sweep: every action that changes what is on screen names its change through the map, never a hand-kept list. Each
// file below once listed its own keys and missed some; reintroduce one and its assertion fails.
test('actions that change what is on screen go through the map', () => {
  const uses: Array<[string, RegExp]> = [
    ['app/series/page.tsx', /markBooks\(qc, id, targets, completed, actor\)/],
    ['app/series/page.tsx', /applyChange\(qc, \{ kind: 'chapters', seriesId: id \}\)/],
    ['app/series/page.tsx', /applyChange\(qc, \{ kind: 'read', seriesId: id \}\)/],
    ['components/SeriesMenu.tsx', /applyChange\(qc, \{ kind: 'library'/],
    ['app/library/page.tsx', /applyChange\(qc, \{ kind: 'library', seriesIds: \[\.\.\.picked\] \}\)/],
    ['components/SeriesActions.tsx', /applyChange\(qc, \{ kind: 'library'/],
    ['components/RatingsPanel.tsx', /applyChange\(qc, \{ kind: 'rating'/],
    ['components/SourcesSheet.tsx', /applyChange\(qc, \{ kind: 'chapters', seriesId: id \}\)/],
    ['components/KeptVersions.tsx', /applyChange\(qc, \{ kind: 'chapters'/],
    ['components/SourcesPanel.tsx', /applyChange\(qc, \{ kind: 'sources' \}\)/],
    ['components/HealthActions.tsx', /applyChange\(qc, item\.seriesId/],
    ['components/UndoRun.tsx', /applyChange\(qc, \{ kind: 'health' \}/],
    ['components/HealthProposals.tsx', /applyChange\(qc, \{ kind: 'health' \}\)/],
    ['components/CollectionPicker.tsx', /applyChange\(qc, \{ kind: 'collections' \}\)/],
    ['components/cards.tsx', /applyChange\(qc, \{ kind: 'keep-reading' \}\)/],
    ['app/reader/page.tsx', /markStale\(qc, \[\{ kind: 'read', seriesId: sId \}\], completed\)/],
    ['app/providers.tsx', /listenForChanges\(qc\)/],
  ];
  for (const [file, re] of uses) assert.match(read(file), re, `${file} no longer goes through lib/liveUpdates.ts`);
  // The series page writes no read mark of its own: one loop, sequential, and nothing on screen until it had finished.
  assert.doesNotMatch(read('app/series/page.tsx'), /for \(const b of targets\)[\s\S]{0,200}\/progress`/);
});

test('every kind has keys', () => {
  const kinds: Change[] = [
    { kind: 'read', seriesId: 'x' }, { kind: 'chapters', seriesId: 'x' }, { kind: 'series', seriesId: 'x' },
    { kind: 'library' }, { kind: 'rating', seriesId: 'x' }, { kind: 'keep-reading' }, { kind: 'collections' }, { kind: 'sources' },
    { kind: 'health' }, { kind: 'settings' },
  ];
  for (const c of kinds) assert.ok(keysFor(c).length > 0, c.kind);
});
