// The series page's chapter order, kept for every series on the account (#408, @julieminer).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';
import { chapterOrderAsc, nothingRead, seriesChapterAsc } from '../lib/chapterOrder';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

test('newest first unless the account chose oldest (v0.110)', () => {
  assert.equal(chapterOrderAsc(undefined), false, 'no account');
  assert.equal(chapterOrderAsc({}), false, 'never chosen');
  assert.equal(chapterOrderAsc({ chapterOrder: 'oldest' }), true);
  assert.equal(chapterOrderAsc({ chapterOrder: 'newest' }), false);
  assert.equal(chapterOrderAsc({ chapterOrder: 'sideways' }), false, 'junk reads as the default');
});

test('the series page reads the order from the account and saves a tap for every series', () => {
  // Reintroduce `useState(true)` for the order: each series opens oldest first again, whatever was picked before.
  const src = read('app/series/page.tsx');
  assert.match(src, /const accountAsc = chapterOrderAsc\(user\?\.settings\);/, 'the order is not the account\'s');
  assert.match(src, /account: accountAsc,/, 'the account\'s order is not the fallback');
  assert.match(src, /setSettings\(\{ chapterOrder \}\);\s*void api\('\/api\/settings', \{ method: 'PUT', json: \{ chapterOrder \} \}\)/, 'a tap is not saved');
  assert.match(src, /<button onClick=\{flipOrder\} className="btn-key">\{asc \? tr\('Oldest'\) : tr\('Newest'\)\}<\/button>/);
  assert.doesNotMatch(src, /useState\(true\);\s*const \[downloaded/, 'the order is page state again');
});

test('an unread series lists oldest first, whatever the account chose; a tap this visit still wins (fork 570f8e0a)', () => {
  const ch = (number: number, readProgress: { completed?: boolean; page?: number } | null = null) => ({ id: `b${number}`, number, readProgress });
  assert.equal(nothingRead([]), true, 'an empty list has nothing read');
  assert.equal(nothingRead([ch(1), ch(2), ch(3)]), true);
  assert.equal(nothingRead([ch(1), ch(2, { page: 0, completed: false })]), true, '"Mark unread" (page 0) is not reading');
  assert.equal(nothingRead([ch(1), ch(2, { page: 3, completed: false })]), false, 'a part-read chapter is reading');
  assert.equal(nothingRead([ch(1, { completed: true }), ch(2)]), false, 'a finished chapter is reading');

  // Precedence: the visit's tap, then the unread series, then the account.
  assert.equal(seriesChapterAsc({ tapped: null, unread: true, account: false }), true, 'an unread series opens newest first on a Newest account');
  assert.equal(seriesChapterAsc({ tapped: null, unread: true, account: true }), true);
  assert.equal(seriesChapterAsc({ tapped: null, unread: false, account: false }), false, 'once anything is read the account order applies');
  assert.equal(seriesChapterAsc({ tapped: null, unread: false, account: true }), true);
  assert.equal(seriesChapterAsc({ tapped: false, unread: true, account: false }), false, 'the tap does not win on an unread series');
  assert.equal(seriesChapterAsc({ tapped: true, unread: false, account: false }), true, 'the tap does not win');

  const src = read('app/series/page.tsx');
  assert.match(src, /if \(books && unreadFor\.current\?\.id !== id\) unreadFor\.current = \{ id, unread: nothingRead\(books\.content\) \};/, 'the unread state is not decided once per series');
  assert.match(src, /tapped: tapped\?\.id === id \? tapped\.asc : null,/, 'a tap on another series carries over');
  assert.match(src, /setTapped\(\{ id, asc: !asc \}\);/, 'a tap does not win on this visit');
});
