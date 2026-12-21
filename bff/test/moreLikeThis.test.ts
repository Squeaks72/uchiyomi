// "More like this" ranking (fork, review 2026-12-21 #6). Home's Because you read / rated rails were the library A to Z:
// every seed showed 20th Century Boys, ATM Uncle, Ajin, Another, Aria... These pin the ranking by shared, rarity-weighted
// genres, the recommendations' lead, and the rail left out when too few matches are good.
import test from 'node:test';
import assert from 'node:assert/strict';
import { editionKey, railOf, rankMoreLikeThis, tasteGenres, MIN_GOOD, NO_SIGNALS } from '../src/lib/moreLikeThisCore';

const c = (id: string, title: string, genres: string[], workId: string | null = null) => ({ id, title, genres, workId });
// A small library: broad genres everywhere, a few rare ones that carry the flavour.
const LIB = [
  c('a20', '20th Century Boys', ['Drama', 'Mystery', 'Sci-Fi', 'Seinen']),
  c('atm', 'ATM Uncle', ['Comedy', 'Drama']),
  c('ajin', 'Ajin', ['Action', 'Horror', 'Supernatural', 'Seinen']),
  c('another', 'Another', ['Horror', 'Mystery', 'School Life']),
  c('aria', 'Aria', ['Adventure', 'Drama', 'Slice of Life', 'Shounen', 'Sci-Fi']),
  c('onepiece', 'One Piece', ['Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy', 'Shounen']),
  c('witch', 'Burn the Witch', ['Action', 'Adventure', 'Fantasy', 'Shounen', 'Drama']),
  c('mushi', 'Mushishi', ['Adventure', 'Fantasy', 'Slice of Life', 'Mystery', 'Seinen']),
  c('csm', 'Chainsaw Man', ['Action', 'Comedy', 'Horror', 'Supernatural', 'Shounen']),
  c('csmc', 'Chainsaw Man (Color)', ['Action', 'Comedy', 'Horror', 'Supernatural', 'Shounen']),
  c('romcom', 'Love Comedy', ['Comedy', 'Romance', 'School Life']),
  c('fluff', 'Cafe Days', ['Comedy', 'Slice of Life']),
];
const FRIEREN = c('frieren', 'Frieren', ['Adventure', 'Drama', 'Fantasy', 'Shounen', 'Slice of Life', 'Manga']);

test('ranked by shared, rarity-weighted genres, not by title', () => {
  const ids = rankMoreLikeThis(FRIEREN, [FRIEREN, ...LIB]).map((r) => r.id);
  // The A-to-Z head (20th Century Boys, ATM Uncle, Ajin, Another) is not the head any more.
  assert.deepEqual(ids.slice(0, 4).sort(), ['aria', 'mushi', 'onepiece', 'witch'].sort());
  assert.ok(!ids.includes('frieren'), 'the seed is not like itself');
  assert.ok(!ids.includes('atm'), 'one shared broad genre is not a match');
  assert.ok(!ids.includes('ajin'));
});

test('a rare shared genre outweighs a common one', () => {
  const seed = c('s', 'Seed', ['Comedy', 'Drama', 'Youkai']);
  const lib = [
    c('common', 'Common', ['Comedy', 'Drama']), c('rare', 'Rare', ['Comedy', 'Youkai']),
    ...Array.from({ length: 10 }, (_, i) => c(`f${i}`, `Filler ${i}`, ['Comedy', 'Drama', 'Romance'])),
  ];
  const r = rankMoreLikeThis(seed, lib);
  assert.equal(r[0].id, 'rare');
});

test('format words are not taste', () => {
  assert.deepEqual([...tasteGenres(['Manga', 'Japanese', 'Long Strip', 'Action', ' action '])], ['action']);
});

test('one edition of a title, never the seed\'s own entry or work', () => {
  const csmSeed = c('seed', 'Seed', ['Action', 'Comedy', 'Horror', 'Supernatural', 'Shounen'], 'w1');
  const lib = [...LIB, c('other-ed', 'Seed in English', ['Action', 'Horror'], 'w1'), c('alias', 'Seed Alias', ['Action', 'Horror'])];
  const ids = rankMoreLikeThis(csmSeed, lib, { ...NO_SIGNALS, same: new Set(['alias']) }).map((r) => r.id);
  assert.equal(ids.filter((x) => x === 'csm' || x === 'csmc').length, 1, 'Chainsaw Man and its (Color) edition are one card');
  assert.ok(!ids.includes('other-ed') && !ids.includes('alias'));
  assert.equal(editionKey('Chainsaw Man (Color)'), editionKey('Chainsaw Man'));
  assert.equal(editionKey('Naruto (Fan Colored)'), 'naruto');
  assert.notEqual(editionKey('Fate (Zero)'), 'fate', 'a parenthesis that is not an edition word stays');
});

test('held recommendations lead in AniList order; a reverse one is lifted; a started series comes later', () => {
  const sig = { recs: ['fluff', 'atm'], lifted: new Set(['another']), same: new Set<string>(), started: new Set(['onepiece']) };
  const r = rankMoreLikeThis(FRIEREN, LIB, sig);
  assert.deepEqual(r.slice(0, 2).map((x) => x.id), ['fluff', 'atm']);
  assert.ok(r.find((x) => x.id === 'another'), 'a reverse recommendation is in, with one shared genre');
  const ids = r.map((x) => x.id);
  assert.ok(ids.indexOf('onepiece') > ids.indexOf('witch'), 'already started: after an equal match not started');
});

test('the rail is left out when too few matches are good', () => {
  const lonely = c('l', 'Lonely', ['Cooking', 'Mecha']);
  assert.deepEqual(railOf(rankMoreLikeThis(lonely, LIB)), []);
  const few = LIB.slice(0, MIN_GOOD - 1).map((x) => ({ ...x, genres: ['Space', 'Opera'] }));
  assert.deepEqual(railOf(rankMoreLikeThis(c('s', 'S', ['Space', 'Opera']), few)), []);
  assert.ok(railOf(rankMoreLikeThis(FRIEREN, LIB)).length >= MIN_GOOD);
  // Two held recommendations make a rail on their own.
  assert.deepEqual(railOf(rankMoreLikeThis(lonely, LIB, { ...NO_SIGNALS, recs: ['atm', 'aria'] })), ['atm', 'aria']);
});
