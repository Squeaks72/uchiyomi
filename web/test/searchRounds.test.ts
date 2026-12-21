// Review #12 (2026-12-21): a search's first cards keep their places; what slow sources find later goes below them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { noRounds, placeRounds } from '../lib/searchRounds';

const id = (s: string) => s;

test('the first answer stays in place, later works are appended below in arrival order', () => {
  let r = noRounds('q');
  let out = placeRounds(r, [], id, false);
  assert.equal(out.rounds.first, null, 'an empty answer with sources still pending is not the first round');
  out = placeRounds(out.rounds, ['b', 'a'], id, false);
  assert.deepEqual(out.first, ['b', 'a']);
  // The next poll's answer is in provider order, with new works in between: nothing on screen moves.
  out = placeRounds(out.rounds, ['c', 'a', 'd', 'b'], id, false);
  assert.deepEqual(out.first, ['b', 'a']);
  assert.deepEqual(out.late, ['c', 'd']);
  out = placeRounds(out.rounds, ['e', 'a', 'd', 'b', 'c'], id, true);
  assert.deepEqual(out.first, ['b', 'a']);
  assert.deepEqual(out.late, ['c', 'd', 'e']);
  r = out.rounds;
  // A card that went away (merged into another) is simply not shown.
  assert.deepEqual(placeRounds(r, ['a', 'c'], id, true).first, ['a']);
});

test('a finished search with nothing in it is its own first round', () => {
  const out = placeRounds(noRounds('q'), [], id, true);
  assert.deepEqual(out.rounds.first, []);
  assert.deepEqual(placeRounds(out.rounds, ['x'], id, true).late, ['x']);
});
