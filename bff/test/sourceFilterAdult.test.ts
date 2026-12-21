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
