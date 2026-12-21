// A chapter's page count on its row (2026-12-16, lib/pageCount.ts): "24 p", one or two pages marked short, nothing unknown.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pagesLabel, SHORT_PAGES } from '../lib/pageCount';

test('a page count reads "24 p", and one or two pages are short', () => {
  assert.deepEqual(pagesLabel(24), { text: '24 p', full: '24 pages', short: false });
  assert.deepEqual(pagesLabel(1), { text: '1 p', full: '1 page', short: true });
  assert.equal(pagesLabel(2)?.short, true);
  assert.equal(pagesLabel(3)?.short, false);
  assert.equal(SHORT_PAGES, 2);
});

test('an unknown count draws nothing: Suwayomi says -1 for a chapter nobody opened, and the server sends nothing then', () => {
  for (const n of [0, -1, null, undefined, NaN]) assert.equal(pagesLabel(n as any), null);
});

test('the series page shows it on chapter rows (the file) and grey rows (the engine), and offers Ignore this version', () => {
  const src = readFileSync(join(__dirname, '..', 'app/series/page.tsx'), 'utf8');
  // 2026-12-21: an ignored version keeps its count, struck through (PageCount's `ignored`); any other tombstone shows none.
  assert.match(src, /\{\(!book\.pruned \|\| ignored\) && <PageCount n=\{book\.media\?\.pagesCount\} ignored=\{ignored\} \/>\}/);
  assert.match(src, /<PageCount n=\{ghost\.pages\} \/>/);
  assert.match(src, /onIgnoreVersion=\{isAdmin && b\.owned && !b\.pruned && b\.numberEnd == null \? \(\) => setIgnoring\(b\) : undefined\}/);
  assert.match(src, /chapters\/ignore-version`, \{ method: 'POST', json: \{ bookId: b\.id \} \}/);
  assert.match(src, /chapters\/unignore-version`, \{ method: 'POST', json: \{ blockId: v\.id \} \}/);
});
