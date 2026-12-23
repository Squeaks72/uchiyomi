// The engine's 424 is the image host's refusal relayed, and it passes (2026-12-23).
//
// Suwayomi answers 424 for a page when its own fetch of the image failed. On timnode that was Zinmanga.net's image bucket
// ("Your account has made too many requests", a 429 to the engine) and Manhwa18.cc's: the older series' backfill got
// "26/44 pages downloaded (HTTP 424)" every night, and the downloader asked once more straight away and gave up. Asked
// again fifteen seconds later, the pages came. So an engine 424 earns the resume rounds with their waits, and the slow
// pace (the backfill, the slow archive) has three more of them.
import test, { before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'fs';
import { rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

const ROOT = mkdtempSync(join(tmpdir(), 'uy-424-'));
process.env.DL_ROOT = ROOT;
process.env.DOWNLOAD_PAGE_GAP_MS = '0';
process.env.DOWNLOAD_MIN_GAP_MS ||= '0';
process.env.DOWNLOAD_RESUME_WAIT_MS = '0,0,0';
process.env.MIN_FREE_GB = '0';
process.env.DATABASE_URL ||= 'postgres://unused:unused@127.0.0.1:1/unused';
process.env.JWT_SECRET ||= 'test-secret-at-least-16-chars';

const PIXEL = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(400, 7)]);
const realFetch = globalThis.fetch;
const urls = ['a', 'b', 'c', 'd', 'e'].map((p) => `https://example.invalid/${p}.png`);

let fetchPages: typeof import('../src/lib/downloader')['fetchPages'];
let pace: typeof import('../src/lib/pace');
let getSource: typeof import('../src/lib/sources/loader')['getSource'];

/** Page `b` and `d` answer `status` this many times each, then the image. Counts every request per page. */
function serve(status: number, refusals: number): Map<string, number> {
  const asked = new Map<string, number>();
  globalThis.fetch = (async (u: any) => {
    const name = String(u?.href ?? u).split('/').pop()!;
    const n = (asked.get(name) ?? 0) + 1;
    asked.set(name, n);
    if ((name === 'b.png' || name === 'd.png') && n <= refusals) return new Response('', { status });
    return new Response(PIXEL, { status: 200, headers: { 'content-type': 'image/png' } });
  }) as typeof fetch;
  return asked;
}

before(async () => {
  const { registerAdapter } = await import('../src/lib/sources/loader');
  ({ fetchPages } = await import('../src/lib/downloader'));
  pace = await import('../src/lib/pace');
  ({ getSource } = await import('../src/lib/sources/loader'));
  for (const id of ['sw:424424', 'test-424']) {
    registerAdapter({
      id, name: id, search: async () => [], getSeries: async () => null, listChapters: async () => [],
      getPageUrls: async () => urls,
    } as any);
  }
});
beforeEach(() => pace.clearPace());
after(async () => { globalThis.fetch = realFetch; await rm(ROOT, { recursive: true, force: true }); });

const got = (r: Awaited<ReturnType<typeof fetchPages>>) => r.page.filter(Boolean).length;

test('an engine 424 is asked again after a wait, past the one plain retry', async () => {
  // Two refusals per page: the first pass and the plain retry both see 424, the third ask brings the page. Reintroduce the
  // one plain retry by dropping `upstream` in fetchPages: 3 of 5 pages.
  const asked = serve(424, 2);
  const r = await fetchPages(getSource('sw:424424')!, urls, urls.map((_, i) => i), { chapterSourceId: 'c1' });
  assert.equal(got(r), 5, 'the whole chapter');
  assert.equal(r.failed.size, 0);
  assert.equal(asked.get('b.png'), 3, 'page b asked three times');
  assert.equal(asked.get('a.png'), 1, 'a page that came is never asked again');
  assert.equal(r.retryAfterMs, 0, 'not a 429: nothing noted for the pace');
  assert.equal(pace.paceLevel('sw:424424'), 0, 'the source is not slowed for the host\'s quota');
});

test('a 424 does not stop the pages after it, as a 429 does', async () => {
  // In the first pass every page is asked: c and e come in the same pass as the refusals of b and d.
  const asked = serve(424, 1);
  const r = await fetchPages(getSource('sw:424424')!, urls, urls.map((_, i) => i), { chapterSourceId: 'c2' });
  assert.equal(got(r), 5);
  assert.equal(asked.get('e.png'), 1);
});

test('a 424 from a site we scrape ourselves is not the engine relaying: one plain retry, as before', async () => {
  const asked = serve(424, 2);
  const r = await fetchPages(getSource('test-424')!, urls, urls.map((_, i) => i), { chapterSourceId: 'c3' });
  assert.equal(got(r), 3);
  assert.equal(asked.get('b.png'), 2);
});

test('at the slow pace an engine 424 is asked up to six rounds more', async () => {
  // Five refusals: the ordinary pace gives up after its three rounds (4 asks); the slow pace's six bring the page.
  // Reintroduce by dropping SLOW_RESUME_WAIT_MS (the rounds back to three): 3 of 5 pages.
  let asked = serve(424, 5);
  let r = await fetchPages(getSource('sw:424424')!, urls, urls.map((_, i) => i), { chapterSourceId: 'c4' });
  assert.equal(got(r), 3, 'ordinary pace: three rounds, then short');
  assert.equal(asked.get('b.png'), 4);
  pace.clearPace();
  asked = serve(424, 5);
  r = await pace.withSlowPace({ pageGapMs: [0, 0] }, () =>
    fetchPages(getSource('sw:424424')!, urls, urls.map((_, i) => i), { chapterSourceId: 'c5' }));
  assert.equal(got(r), 5, 'slow pace: the whole chapter');
  assert.equal(asked.get('b.png'), 6);
});
