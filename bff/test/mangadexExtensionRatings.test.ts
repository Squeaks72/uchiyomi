// The MangaDex EXTENSION's Newest list was empty in Discover with Show 18+ off (2026-12-14 browser check).
//
// The extension declares itself NSFW, and the engine's list rows carry only a title, a cover and the extension's path
// (/manga/<uuid>) -- no genres, no rating -- so every result was "unknown, from an NSFW source" and tameResults dropped all
// of them. Now MangaDex is asked for each title's rating (lib/mangadexRatings.ts) and a per-title safe/suggestive rating
// outranks the site's blanket flag (lib/adultResults.ts judgeResult); erotica and pornographic titles stay hidden.
process.env.DATABASE_URL ||= 'postgres://unused:unused@127.0.0.1:1/unused';
process.env.JWT_SECRET ||= 'test-secret-at-least-16-chars';
import test, { before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';

let R: typeof import('../src/lib/mangadexRatings');
let A: typeof import('../src/lib/adultResults');
let M: typeof import('../src/lib/sources/mangadex');
before(async () => {
  M = await import('../src/lib/sources/mangadex');
  M._setMangadexPacing({ apiGapMs: 0 });
  R = await import('../src/lib/mangadexRatings');
  A = await import('../src/lib/adultResults');
});
after(() => M._setMangadexPacing(null));
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; M._resetMangadexLimiter(); R._resetMangadexRatings(); });

const U = (n: number) => `0000000${n}-0000-4000-8000-000000000000`.slice(-36);
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const mdx = { id: 'sw:2499283573021220255', name: 'MangaDex (EN)', isNsfw: true };

test('a MangaDex id is read from a mangadex.org link, or from the extension path of a source named MangaDex', () => {
  assert.equal(R.mangadexIdOfResult({ url: `https://mangadex.org/title/${U(1)}/some-name` }, null), U(1));
  assert.equal(R.mangadexIdOfResult({ path: `/manga/${U(2)}` }, mdx), U(2));
  assert.equal(R.mangadexIdOfResult({ path: `/manga/${U(2)}` }, { name: 'Some Other Site' }), null, 'another site’s /manga/<uuid> is not MangaDex');
  assert.equal(R.mangadexIdOfResult({ path: '/manga/one-piece' }, mdx), null);
});

test('one batched lookup fills each rating, every rating asked for, and the answer is cached', async () => {
  const urls: URL[] = [];
  globalThis.fetch = (async (input: any) => {
    urls.push(new URL(String(input)));
    return json({ data: [
      { id: U(1), attributes: { contentRating: 'safe' } },
      { id: U(2), attributes: { contentRating: 'pornographic' } },
      { id: U(3), attributes: { contentRating: 'suggestive' } },
    ] });
  }) as typeof fetch;
  const items = [{ title: 'A', path: `/manga/${U(1)}` }, { title: 'B', path: `/manga/${U(2)}` }, { title: 'C', path: `/manga/${U(3)}` }, { title: 'D', path: `/manga/${U(4)}` }];
  const out = await R.withMangadexRatings(items, mdx);
  assert.deepEqual(out.map((i) => (i as { contentRating?: string }).contentRating), ['safe', 'pornographic', 'suggestive', undefined]);
  assert.equal(urls.length, 1);
  assert.deepEqual(urls[0].searchParams.getAll('contentRating[]').sort(), ['erotica', 'pornographic', 'safe', 'suggestive']);
  assert.equal(urls[0].searchParams.getAll('ids[]').length, 4);
  await R.withMangadexRatings(items.slice(0, 3), mdx);
  assert.equal(urls.length, 1, 'cached: no second request');
});

test('a failed lookup leaves the results as they were', async () => {
  globalThis.fetch = (async () => { throw new Error('offline'); }) as typeof fetch;
  const items = [{ title: 'A', path: `/manga/${U(1)}` }];
  assert.deepEqual(await R.withMangadexRatings(items, mdx), items);
});

test("a title's own safe rating outranks its site's NSFW flag; an adult one, the admin's lists and explicit words still win", () => {
  const lists = { genres: ['Ecchi'], sources: ['sw:adultsite'] };
  assert.equal(A.judgeResult({ title: 'X' }, mdx, lists), 'flagged', 'nothing said: flagged, as before');
  assert.equal(A.judgeResult({ title: 'X', contentRating: 'safe' }, mdx, lists), 'safe');
  assert.equal(A.judgeResult({ title: 'X', contentRating: 'suggestive' }, mdx, lists), 'safe');
  assert.equal(A.judgeResult({ title: 'X', contentRating: 'erotica' }, mdx, lists), 'adult');
  assert.equal(A.judgeResult({ title: 'X', contentRating: 'safe', genres: ['ecchi'] }, mdx, lists), 'adult', 'the admin genre list');
  assert.equal(A.judgeResult({ title: 'X', contentRating: 'safe' }, { id: 'sw:adultsite', isNsfw: true }, lists), 'adult', 'a source the admin rated adult');
  assert.equal(A.judgeResult({ title: 'Uncensored X', contentRating: 'safe' }, mdx, lists), 'adult');
});
