// Reading orders (fork, review 2026-12-21 #14): the pure parts -- reading a ComicRack .cbl, writing one back, and which
// held run and chapter each entry is (lib/readingOrderCore.ts). The table and routes: readingOrder.int.test.ts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { matchOrder, numberOf, parseCbl, titleYear, shortNames, writeCbl, type HeldRun } from '../src/lib/readingOrderCore';

const CBL = `<?xml version="1.0"?>
<ReadingList xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <Name>Civil War &amp; Aftermath</Name>
  <NumIssues>4</NumIssues>
  <Books>
    <Book Series="Civil War" Number="1" Volume="2006" Year="2006">
      <Id>1e5e7f8c-0000-0000-0000-000000000000</Id>
      <Database Name="cv" Series="18023" Issue="105361" />
    </Book>
    <!-- a comment <Book Series="Not" Number="9"/> -->
    <Book Series="Amazing Spider-Man" Number="532" Volume="1963" Year="2006">
      <Databases>
        <Database Name="cv" Series="2127" Issue="106179" />
        <Database Name="Metron" Series="1234" Issue="99" />
      </Databases>
    </Book>
    <Book Series='Wolverine' Number='42' Volume='2003' Year='2006'/>
    <Book Series="Front Line" Number="" Volume="2006" />
    <Book Series="Civil War: Front Line" Number="1/2" Volume="2006" Year="2006"></Book>
  </Books>
  <Matchers />
</ReadingList>`;

test('a .cbl is read tolerantly: name, entries in order, both id styles, comments and empty numbers skipped', () => {
  const r = parseCbl(CBL)!;
  assert.equal(r.name, 'Civil War & Aftermath');
  assert.equal(r.truncated, false);
  assert.deepEqual(r.entries.map((e) => `${e.seriesName} #${e.number}`),
    ['Civil War #1', 'Amazing Spider-Man #532', 'Wolverine #42', 'Civil War: Front Line #1/2']);
  assert.deepEqual(r.entries[0].ids, { cv: { series: 18023, issue: 105361 } });
  assert.deepEqual(r.entries[1].ids, { cv: { series: 2127, issue: 106179 }, metron: { series: 1234, issue: 99 } });
  assert.equal(r.entries[2].ids, null);
  assert.equal(r.entries[1].volume, '1963');
  assert.equal(r.entries[1].year, 2006);
  assert.equal(parseCbl('{"format":"uchiyomi-list"}'), null, 'a JSON list is not a .cbl');
  assert.equal(parseCbl('<html><body>nope</body></html>'), null);
});

test('a written .cbl reads back the same', () => {
  const r = parseCbl(CBL)!;
  const again = parseCbl(writeCbl(r.name, r.entries))!;
  assert.equal(again.name, r.name);
  assert.deepEqual(again.entries, r.entries);
});

test('numbers and run years', () => {
  assert.equal(numberOf('001'), 1);
  assert.equal(numberOf('#12'), 12);
  assert.equal(numberOf('0.5'), 0.5);
  assert.equal(numberOf('½'), 0.5);
  assert.equal(numberOf('1.MU'), null);
  assert.equal(numberOf(''), null);
  assert.equal(titleYear('Amazing Spider-Man (2018)'), 2018);
  assert.equal(titleYear('Amazing Spider-Man'), null);
});

const RUNS: HeldRun[] = [
  { id: 'cw', names: ['Civil War (2006)'], year: 2006 },
  { id: 'asm63', names: ['Amazing Spider-Man (1963)', 'The Amazing Spider-Man'], year: 1963 },
  { id: 'asm18', names: ['Amazing Spider-Man (2018)'], year: 2018 },
  { id: 'wolv', names: ['Wolverine'], year: null, cvId: 4242 },
  { id: 'abs', names: ['Absolute Wonder Woman'], year: 2024, metronId: 8482 },
];
const BOOKS = [
  { id: 'cw1', seriesId: 'cw', number: 1 }, { id: 'cw2', seriesId: 'cw', number: 2 },
  { id: 'asm532', seriesId: 'asm63', number: 532 }, { id: 'asm18-1', seriesId: 'asm18', number: 1 },
  { id: 'w42', seriesId: 'wolv', number: 42 },
];

test('an entry finds its run by name and volume year, and its chapter by number', () => {
  const r = parseCbl(CBL)!;
  const m = matchOrder(r.entries, RUNS, [], BOOKS);
  assert.deepEqual(m[0], { seriesId: 'cw', bookId: 'cw1' }, '"Civil War (2006)" is "Civil War"');
  assert.deepEqual(m[1], { seriesId: 'asm63', bookId: 'asm532' }, 'volume 1963 picks the 1963 run, not 2018');
  assert.deepEqual(m[2], { seriesId: 'wolv', bookId: 'w42' });
  assert.deepEqual(m[3], { seriesId: null, bookId: null }, 'a run the library lacks');
});

test('ids lead: the run by Metron/ComicVine id, the issue by its own id, whatever the names say', () => {
  const entries = [
    { seriesName: 'Some Other Name', number: '3', volume: null, year: null, ids: { metron: { series: 8482 } } },
    { seriesName: 'Whatever', number: '7', volume: null, year: null, ids: { cv: { series: 4242 } } },
    { seriesName: 'Nope', number: '99', volume: null, year: null, ids: { metron: { issue: 555 } } },
  ];
  const issues = [{ seriesId: 'abs', number: '3', metronId: 555, cvId: null, bookId: 'abs3' }];
  const m = matchOrder(entries, RUNS, issues, [{ id: 'abs3', seriesId: 'abs', number: 3 }]);
  assert.deepEqual(m[0], { seriesId: 'abs', bookId: 'abs3' }, 'by the issue list of the followed run');
  assert.deepEqual(m[1], { seriesId: 'wolv', bookId: null }, 'run by id; issue 7 not held');
  assert.deepEqual(m[2], { seriesId: 'abs', bookId: 'abs3' }, 'the issue by its Metron id');
});

test('without a volume, the run nearest before the issue year; a manga by any of its names', () => {
  const m = matchOrder([
    { seriesName: 'Amazing Spider-Man', number: '1', volume: null, year: 2019, ids: null },
    { seriesName: 'Frieren', number: '12', volume: null, year: null, ids: null },
  ], [...RUNS, { id: 'fr', names: ["Frieren - Beyond Journey's End", 'Sousou no Frieren', 'Frieren'], year: null }],
  [], [...BOOKS, { id: 'fr12', seriesId: 'fr', number: 12 }]);
  assert.deepEqual(m[0], { seriesId: 'asm18', bookId: 'asm18-1' });
  assert.deepEqual(m[1], { seriesId: 'fr', bookId: 'fr12' });
});

test('a series is also found by its main title without the subtitle, but a full name wins', () => {
  assert.deepEqual(shortNames(["Frieren - Beyond Journey's End", 'Civil War: Front Line', 'X: Y']), ['Frieren', 'Civil War']);
  const runs: HeldRun[] = [
    { id: 'fr', names: ["Frieren - Beyond Journey's End"], shortNames: ['Frieren'], year: null },
    { id: 'cw', names: ['Civil War'], year: 2006 },
    { id: 'cwfl', names: ['Civil War: Front Line'], shortNames: ['Civil War'], year: 2006 },
  ];
  const m = matchOrder([
    { seriesName: 'Frieren', number: '1', volume: null, year: null, ids: null },
    { seriesName: 'Civil War', number: '1', volume: '2006', year: 2006, ids: null },
  ], runs, [], [{ id: 'fr1', seriesId: 'fr', number: 1 }, { id: 'cw1', seriesId: 'cw', number: 1 }, { id: 'fl1', seriesId: 'cwfl', number: 1 }]);
  assert.deepEqual(m, [{ seriesId: 'fr', bookId: 'fr1' }, { seriesId: 'cw', bookId: 'cw1' }]);
});
