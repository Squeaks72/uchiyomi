// A source's own filters with Show 18+ off (lib/sources/filterAdult.ts): 18+ tags are not offered and cannot be asked for, and every
// control keeps its position, because the engine addresses controls and options by their place in the extension's list.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { SourceFilter } from '../src/lib/sources/types';

process.env.DATABASE_URL ||= 'postgres://unused:unused@127.0.0.1:1/unused';
process.env.JWT_SECRET ||= 'test-secret-at-least-16-chars';

const load = () => import('../src/lib/sources/filterAdult');
const adultNames = async () => { const { adultGenreName } = await import('../src/lib/adultResults'); return (n: string) => adultGenreName(n, { genres: ['Ecchi'] }); };

const LIST: SourceFilter[] = [
  { kind: 'select', pos: 0, name: 'Genre', values: ['All', 'Action', 'Hentai', 'Romance'], value: 0 },
  { kind: 'group', pos: 2, name: 'Tags', filters: [
    { kind: 'tri', pos: 0, name: 'Action', value: 'IGNORE' },
    { kind: 'tri', pos: 1, name: 'Smut', value: 'IGNORE' },
    { kind: 'tri', pos: 2, name: 'ecchi', value: 'IGNORE' },
  ] },
  { kind: 'group', pos: 3, name: 'Content rating', filters: [
    { kind: 'checkbox', pos: 0, name: 'Safe', value: true },
    { kind: 'checkbox', pos: 1, name: 'Pornographic', value: false },
  ] },
  { kind: 'group', pos: 4, name: 'Only adult', filters: [{ kind: 'tri', pos: 0, name: 'Hentai', value: 'IGNORE' }] },
  { kind: 'sort', pos: 5, name: 'Sort', values: ['Latest', 'Popular'], value: { index: 0, ascending: false } },
];

test('18+ tags, checkboxes and options are not offered, and nothing is renumbered', async () => {
  const { tameFilters } = await load();
  const out = tameFilters(LIST, await adultNames());
  assert.deepEqual(out.map((f) => [f.kind, f.pos]), [['select', 0], ['group', 2], ['group', 3], ['sort', 5]], 'a group left empty goes');
  const sel = out[0] as Extract<SourceFilter, { kind: 'select' }>;
  assert.deepEqual(sel.values, LIST[0].kind === 'select' ? LIST[0].values : [], 'the options keep their indexes');
  assert.deepEqual(sel.skip, [2]);
  const tags = out[1] as Extract<SourceFilter, { kind: 'group' }>;
  assert.deepEqual(tags.filters.map((f) => [f.pos, f.name]), [[0, 'Action']], "the admin's 18+ genres count, in any case");
  const rating = out[2] as Extract<SourceFilter, { kind: 'group' }>;
  assert.deepEqual(rating.filters.map((f) => f.name), ['Safe']);
});

test('a browse cannot ask for an 18+ tag, but may leave one out', async () => {
  const { tameChanges } = await load();
  const kept = tameChanges(LIST, [
    { path: [2, 0], tri: 'INCLUDE' },
    { path: [2, 1], tri: 'INCLUDE' },
    { path: [2, 2], tri: 'EXCLUDE' },
    { path: [3, 1], checkbox: true },
    { path: [3, 0], checkbox: false },
    { path: [0], select: 2 },
    { path: [0], select: 3 },
    { path: [5], sort: { index: 1, ascending: true } },
    { path: [9], checkbox: true },
  ], await adultNames());
  assert.deepEqual(kept, [
    { path: [2, 0], tri: 'INCLUDE' },
    { path: [2, 2], tri: 'EXCLUDE' },
    { path: [3, 0], checkbox: false },
    { path: [0], select: 3 },
    { path: [5], sort: { index: 1, ascending: true } },
  ]);
});

// 2026-12-21 (Tim): the source's own content rating set to Safe is evidence its results are safe. MangaDot's ratings are tri-state
// tags that default to ignored; MangaDex's are checkboxes that default to Safe and Suggestive. Only Safe alone counts.
test('a browse asks for Safe only when the content rating, after defaults and changes, has Safe on and nothing else', async () => {
  const { safeRatingOnly } = await load();
  const mangadot: SourceFilter[] = [
    { kind: 'select', pos: 0, name: 'Browse', values: ['None', 'Latest Updates'], value: 0 },
    { kind: 'group', pos: 6, name: 'Content Rating', filters: ['Safe', 'Suggestive', 'Erotica', 'Pornographic'].map((name, pos) => ({ kind: 'tri' as const, pos, name, value: 'IGNORE' as const })) },
  ];
  assert.equal(safeRatingOnly(mangadot, []), false, 'nothing chosen');
  assert.equal(safeRatingOnly(mangadot, [{ path: [6, 0], tri: 'INCLUDE' }]), true, 'Safe');
  assert.equal(safeRatingOnly(mangadot, [{ path: [6, 0], tri: 'INCLUDE' }, { path: [6, 2], tri: 'EXCLUDE' }]), true, 'Safe, Erotica left out');
  assert.equal(safeRatingOnly(mangadot, [{ path: [6, 1], tri: 'INCLUDE' }]), false, 'Suggestive');
  assert.equal(safeRatingOnly(mangadot, [{ path: [6, 0], tri: 'INCLUDE' }, { path: [6, 1], tri: 'INCLUDE' }]), false, 'Safe and Suggestive');
  assert.equal(safeRatingOnly(mangadot, [{ path: [0], select: 1 }]), false, 'another control');
  const mangadex: SourceFilter[] = [
    { kind: 'group', pos: 3, name: 'Content rating', filters: [
      { kind: 'checkbox', pos: 0, name: 'Safe', value: true }, { kind: 'checkbox', pos: 1, name: 'Suggestive', value: true },
      { kind: 'checkbox', pos: 2, name: 'Erotica', value: false }, { kind: 'checkbox', pos: 3, name: 'Pornographic', value: false },
    ] },
  ];
  assert.equal(safeRatingOnly(mangadex, []), false, 'the defaults: Safe and Suggestive');
  assert.equal(safeRatingOnly(mangadex, [{ path: [3, 1], checkbox: false }]), true, 'Suggestive unticked');
  assert.equal(safeRatingOnly(mangadex, [{ path: [3, 0], checkbox: false }]), false, 'Suggestive alone');
  const select: SourceFilter[] = [{ kind: 'select', pos: 0, name: 'Content rating', values: ['Any', 'Safe', 'Suggestive'], value: 0 }];
  assert.equal(safeRatingOnly(select, [{ path: [0], select: 1 }]), true);
  assert.equal(safeRatingOnly(select, [{ path: [0], select: 2 }]), false);
  assert.equal(safeRatingOnly([{ kind: 'group', pos: 0, name: 'Genres', filters: [{ kind: 'tri', pos: 0, name: 'Safe', value: 'INCLUDE' }] }], []), false, 'not a rating control');
});
