// "Next in reading order" at a chapter's end (fork 2026-12-21: lib/useReadingOrderNext.ts, components/ReadingOrderNext.tsx,
// bff GET /api/books/:id/reading-orders). What is offered, how it reads, and that the reader page makes its one call in both
// modes. Every guard names the edit that makes it fail again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';
import { offeredSteps, readingOrderNextKey, type OrderStep } from '../lib/useReadingOrderNext';
import { stepLabel } from '../components/ReadingOrderNext';
import { keysFor } from '../lib/liveUpdates';

const ROOT = join(__dirname, '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const step = (listId: string, bookId: string | null, extra: Partial<OrderStep> = {}): OrderStep => ({
  listId, listName: `List ${listId}`, position: 0, total: 5, skipped: 0,
  next: bookId ? { position: 1, bookId, seriesId: 's_x', seriesTitle: 'Tie-In', number: '3', bookTitle: null, read: false } : null,
  ...extra,
});

test('offered: each order with a next, not the reader\'s own next chapter, each chapter once', () => {
  assert.deepEqual(offeredSteps(undefined, 'b_n'), []);
  assert.deepEqual(offeredSteps([step('l1', null)], 'b_n'), [], 'the end of an order offers nothing');
  // The order goes on to the series' next chapter anyway: the reader is already taking them there.
  assert.deepEqual(offeredSteps([step('l1', 'b_n')], 'b_n'), []);
  // Two orders that agree are one key; two that differ are two.
  assert.deepEqual(offeredSteps([step('l1', 'b_t'), step('l2', 'b_t'), step('l3', 'b_u')], 'b_n').map((s) => s.listId), ['l1', 'l3']);
  assert.deepEqual(offeredSteps([step('l1', 'b_t')], undefined).map((s) => s.listId), ['l1'], 'the last chapter of a series');
});

test('the key reads as the order\'s next entry', () => {
  assert.equal(stepLabel(step('l1', 'b_t')), 'Tie-In #3');
  assert.equal(stepLabel(step('l1', 'b_t', { next: { position: 1, bookId: 'b_t', seriesId: 's', seriesTitle: 'Event', number: '', bookTitle: 'Prologue', read: false } })), 'Event · Prologue');
});

test('an order edited or a list shared refreshes what the reader offers', () => {
  // Reintroduce by dropping the key from the 'collections' change: a reader open across a list edit offers the old next.
  const keys = keysFor({ kind: 'collections' }).map((k) => JSON.stringify(k));
  assert.ok(keys.includes(JSON.stringify(['reading-order-next'])));
  assert.deepEqual([...readingOrderNextKey('b1')], ['reading-order-next', 'b1']);
});

test('the reader page makes one call and draws one key, in paged and webtoon modes alike', () => {
  const page = read('app/reader/page.tsx');
  const hook = page.indexOf('useReadingOrderNext({ bookId: activeChapter?.id, atEnd: atChapterEnd, readerNextId: nextId })');
  assert.ok(hook > 0, 'the reader no longer asks for the next entry in a reading order');
  assert.ok(hook > page.indexOf('useReaderAuto({'), 'beside the other fork hook');
  const key = page.indexOf('<ReadingOrderNext steps={orderNext}');
  assert.ok(key > 0, 'the key is not drawn');
  // Not inside either mode's branch: the line before the key is the chapter-end star's close, outside the track.
  const before = page.slice(0, key);
  assert.ok(before.lastIndexOf("prefs.mode === 'vertical' ? (") < before.lastIndexOf('{/* CHROME */}'), 'drawn inside one mode\'s track only');
  // Its chapter end is the shared one (the same flat list in both modes).
  assert.match(page, /const atChapterEnd = !!flat\[current\] && \(current === flat\.length - 1 \|\| flat\[current \+ 1\]\?\.ci !== flat\[current\]\.ci\);/);
  // It goes through the reader's own chapter change (URL sync reset), like ShuffleNext.
  assert.match(page, /onGo=\{\(cid\) => goChapter\(cid\)\}/);
});

test('asked only at the chapter\'s end, signed in, once per chapter', () => {
  const lib = read('lib/useReadingOrderNext.ts');
  assert.match(lib, /enabled: !!bookId && atEnd && status === 'authed'/, 'every chapter open would ask');
  assert.match(lib, /`\/api\/books\/\$\{encodeURIComponent\(bookId!\)\}\/reading-orders`/);
});
