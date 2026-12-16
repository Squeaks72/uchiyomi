// One by one (2026-12-14): the Replace dialog's step for moving a source's series a series at a time. The pure rules
// (lib/oneByOne.ts) -- what is kept between visits, the order of the sources, which series comes next -- and the wiring
// read from source: where the step is reached from and what it posts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';
import { candidatesUrl, chaptersLine, doneCounts, doubtLine, moveTarget, nextSeries, preselect, savedFor, withSaved, type OneByOneCandidate } from '../lib/oneByOne';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const S = (id: string) => ({ id, title: id, author: null, sourceSeriesId: `x-${id}`, chapters: 1, latest: 1, files: 0 });
const T = (id: string, suggested = false) => ({ id, name: id, lang: 'en', adult: true, uses: 0, suggested });

test('a fresh start takes the suggested sources; a saved one keeps its own, minus a source gone since', () => {
  const queue = { targets: [T('a', true), T('b'), T('c', true)] };
  assert.deepEqual(savedFor(undefined, 'src', queue), { targets: ['a', 'c'], skipped: [], keepOld: false });
  const store = { src: { targets: ['c', 'gone', 'b'], skipped: ['s1'], keepOld: true }, other: { targets: ['z'], skipped: [], keepOld: false } };
  assert.deepEqual(savedFor(store, 'src', queue), { targets: ['c', 'b'], skipped: ['s1'], keepOld: true });
  // Saving one source's state leaves the others' alone.
  const next = withSaved(store, 'src', { targets: ['a'], skipped: [], keepOld: false });
  assert.deepEqual(next.other, store.other);
  assert.deepEqual(next.src, { targets: ['a'], skipped: [], keepOld: false });
});

test('the order moves one place at a time and stops at the ends', () => {
  assert.deepEqual(moveTarget(['a', 'b', 'c'], 'c', -1), ['a', 'c', 'b']);
  assert.deepEqual(moveTarget(['a', 'b', 'c'], 'a', -1), ['a', 'b', 'c']);
  assert.deepEqual(moveTarget(['a', 'b', 'c'], 'c', 1), ['a', 'b', 'c']);
});

test('the next series skips the skipped and the moved, goes forward from the last, and never loops round by itself', () => {
  const xs = [S('1'), S('2'), S('3'), S('4')];
  assert.equal(nextSeries(xs, { skipped: ['1'], moved: [] })?.id, '2');
  assert.equal(nextSeries(xs, { skipped: ['1'], moved: ['3'], after: '2' })?.id, '4');
  // Past the end, the first one still open -- an unskipped series left behind (a move undone) is not lost.
  assert.equal(nextSeries(xs, { skipped: [], moved: ['1', '3', '4'], after: '4' })?.id, '2');
  assert.equal(nextSeries(xs, { skipped: ['1', '2'], moved: ['3', '4'], after: '4' }), null);
});

test('chapter counts and the doubt words', () => {
  assert.equal(chaptersLine(1, 1), '1 chapter');
  assert.equal(chaptersLine(12, 12), '12 chapters · latest 12');
  assert.equal(chaptersLine(null, null), 'Chapters not known');
  const c = (o: Partial<OneByOneCandidate>) => ({ sure: false, match: 'same', ...o }) as OneByOneCandidate;
  assert.equal(doubtLine(c({ sure: true })), 'Sure match');
  assert.equal(doubtLine(c({ doubt: 'several' })), 'Same title, but more than one on this source');
  assert.equal(doubtLine(c({ doubt: 'author', match: 'name' })), 'Same name, author not confirmed');
  assert.equal(doubtLine(c({ match: 'similar', doubt: 'title' })), 'Similar title');
  assert.equal(doubtLine(c({ doubt: 'language' })), 'Same title on a source in every language: check its language');
});

test('a sure candidate is picked for you; otherwise nothing is', () => {
  const a = { sure: false, sourceId: 'a' } as OneByOneCandidate;
  const b = { sure: true, sourceId: 'b' } as OneByOneCandidate;
  assert.equal(preselect([a, b])?.sourceId, 'b');
  assert.equal(preselect([a]), null);
});

test('the candidates are asked for on the chosen sources, in order, with the words typed', () => {
  assert.equal(candidatesUrl('s 1', ['sw:1', 'sw:2']), '/api/admin/series/s%201/one-by-one?sources=sw%3A1%2Csw%3A2');
  assert.equal(candidatesUrl('s', ['a'], ' foul play '), '/api/admin/series/s/one-by-one?sources=a&q=foul%20play');
});

test('wiring: Replace opens it in place, a working source opens it from its sheet, a move is the checked attach', () => {
  const replace = read('components/ReplaceDialog.tsx');
  assert.match(replace, /<OneByOne sourceId=\{sourceId\}/);
  assert.match(replace, /data-replace-onebyone/);
  const sheet = read('components/SourceSheet.tsx');
  assert.match(sheet, /keys\.includes\('move'\) && key\('move', tr\('Move series'\), \(\) => onReplace\(s, true\)/);
  const step = read('components/OneByOne.tsx');
  assert.match(step, /\/attach-source`/);
  // The account keeps the place: chosen sources and skipped series.
  assert.match(step, /json: \{ oneByOne: all \}/);
});

test('the done screen counts deletes apart from moves, and a delete undone as neither', () => {
  const series = ['a', 'b', 'c', 'd', 'e', 'f'].map(S);
  // a and b moved, c deleted, d deleted then undone (back on the queue, out of both lists), e skipped, f left.
  assert.deepEqual(doneCounts(series, { gone: ['a', 'b', 'c'], deleted: ['c'], skipped: ['e'] }), { moved: 2, deleted: 1, skipped: 1, left: 3 });
  // A deleted id no longer off the queue (its undo raced the list) is not counted either way.
  assert.deepEqual(doneCounts(series, { gone: ['a'], deleted: ['d'], skipped: [] }), { moved: 1, deleted: 0, skipped: 0, left: 5 });
  // A skip from an earlier visit that has since moved, or is no longer on the source, is not counted as skipped.
  assert.deepEqual(doneCounts(series, { gone: ['e'], deleted: [], skipped: ['e', 'zz'] }), { moved: 1, deleted: 0, skipped: 0, left: 5 });
});

test('the done screen shows Moved, Deleted, Skipped and Left; undoing a delete takes it off the deleted list', () => {
  const src = read('components/OneByOne.tsx');
  for (const k of ['moved', 'deleted', 'skipped', 'left']) assert.match(src, new RegExp(`data="${k}"`));
  assert.match(src, /doneCounts\(series, \{ gone: moved, deleted, skipped: saved\.skipped \}\)/);
  const undo = src.slice(src.indexOf("if (last.kind === 'deleted')"), src.indexOf('const back = '));
  assert.match(undo, /setDeleted\(\(d\) => d\.filter\(\(x\) => x !== last\.seriesId\)\)/);
});
