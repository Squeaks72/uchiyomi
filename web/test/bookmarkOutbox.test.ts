// Bookmarks and chapter stars made with no connection (lib/bookmarkOutbox.ts, 2026-12-02): kept, shown, and sent on reconnect.
import test, { before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.NEXT_PUBLIC_API_BASE = '';

const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  get length() { return mem.size; },
  key: (i: number) => [...mem.keys()][i] ?? null,
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(),
};
(globalThis as any).window = globalThis;

let online = false;
const calls: Array<{ method: string; url: string; body?: unknown }> = [];
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  if (!online && url.includes('/api/bookmarks')) throw new TypeError('Failed to fetch');
  calls.push({ method: init?.method ?? 'GET', url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
  return new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } });
}) as any;

let box: typeof import('../lib/bookmarkOutbox');
let api: typeof import('../lib/api');
before(async () => {
  api = await import('../lib/api');
  box = await import('../lib/bookmarkOutbox');
});
beforeEach(() => { mem.clear(); calls.length = 0; online = false; api.setCurrentUser('u-me'); });

const me = () => 'u-me';

test('offline, a star is kept and shown; on reconnect it is sent once, with when it was made', async () => {
  const how = await box.setBookmark({ userId: me(), bookId: 'b1', page: 0, on: true, at: 1000 });
  assert.equal(how, 'queued');
  assert.deepEqual([...box.withPending(new Set(), me())], ['b1:0'], 'the star is not shown while queued');
  online = true;
  assert.equal(await box.flushBookmarks(), 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'PUT');
  assert.deepEqual(calls[0].body, { at: 1000 });
  assert.equal(box.pendingBookmarks(me()).length, 0, 'the sent star is still queued');
});

test('the queue keeps one change per page, the last; withPending lays it over the server\'s list', () => {
  box.queueBookmark({ userId: 'u1', bookId: 'b1', page: 3, on: true, at: 1 });
  box.queueBookmark({ userId: 'u1', bookId: 'b1', page: 3, on: false, at: 2 });
  box.queueBookmark({ userId: 'u2', bookId: 'b1', page: 4, on: true, at: 3 });
  assert.deepEqual(box.pendingBookmarks('u1'), [{ userId: 'u1', bookId: 'b1', page: 3, on: false, at: 2 }]);
  assert.deepEqual([...box.withPending(new Set(['b1:3', 'b2:1']), 'u1')], ['b2:1'], 'a queued un-star still shows the star');
  assert.deepEqual([...box.withPending(new Set(), 'u2')], ['b1:4'], 'another account\'s change leaked');
  assert.equal(box.pendingBookmarks(null).length, 0);
});

test('a queued un-star is sent with `before`, so it cannot take away a newer star', async () => {
  box.queueBookmark({ userId: me(), bookId: 'b9', page: 2, on: false, at: 5000 });
  online = true;
  await box.flushBookmarks();
  assert.equal(calls[0].method, 'DELETE');
  assert.match(calls[0].url, /\/api\/bookmarks\/b9\/2\?before=5000$/);
});
