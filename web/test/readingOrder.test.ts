// Reading orders on the list page (fork, review 2026-12-21 #14): where a folded long order starts, an entry's label, and
// the Import dialog telling a .cbl from a list file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { entryLabel, foldedRange, namedTitle } from '../components/ReadingOrder';
import { cblInfo } from '../components/ListShare';

test('a long order folds to where the reader is', () => {
  const e = (read: boolean, held = true) => ({ bookId: held ? 'b' : null, read });
  const many = [...Array.from({ length: 50 }, () => e(true)), ...Array.from({ length: 50 }, () => e(false))];
  assert.deepEqual(foldedRange(many, 40), [47, 87], 'three read ones above the next unread');
  assert.deepEqual(foldedRange(many.slice(0, 30), 40), [0, 30], 'short orders show whole');
  assert.deepEqual(foldedRange(Array.from({ length: 100 }, () => e(true)), 40), [0, 40], 'all read: from the top');
  assert.deepEqual(foldedRange([...Array.from({ length: 95 }, () => e(true)), e(false)], 40), [56, 96], 'never past the end');
});

test('an entry reads as the library names its series, else as the list does', () => {
  assert.equal(entryLabel({ seriesTitle: 'Civil War (2006)', seriesName: 'Civil War', number: '3' }), 'Civil War (2006) #3');
  assert.equal(entryLabel({ seriesTitle: null, seriesName: 'Front Line', number: '1' }), 'Front Line #1');
});

test('the Import dialog knows a .cbl', () => {
  assert.deepEqual(cblInfo('<?xml version="1.0"?><ReadingList><Name>Civil War &amp; More</Name><Books><Book Series="A" Number="1"/><Book Series="B" Number="2"></Book></Books></ReadingList>'),
    { name: 'Civil War & More', count: 2 });
  assert.equal(cblInfo('{"format":"uchiyomi-list"}'), null);
});

test('a chapter title that is only its number again is not repeated under the label', () => {
  for (const t of ['#1', 'Chapter 2', 'Ch. 3', 'Issue 4', '5', '', null]) assert.equal(namedTitle(t), null, String(t));
  assert.equal(namedTitle('The Journey Begins'), 'The Journey Begins');
});
