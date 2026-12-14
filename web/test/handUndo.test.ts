// Undo for what is pressed on ONE Health card (2026-12-14, lib/undo.ts, components/UndoRun.tsx, components/HealthActions.tsx;
// bff lib/handUndo.ts): a Merge, a Delete chapters and a Keep one of each are sent undoable, their notice offers Undo, and
// Recent repairs lists them with the same Undo for two weeks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';
import { handLine, handUndoOf, isHandKind, journalLine, undoGroupId, undoHandLabel } from '../lib/undo';
import { kindLabel } from '../lib/healthCopy';
import { pushNotice } from '../lib/notices';

const read = (f: string) => readFileSync(join(__dirname, '..', f), 'utf8');

test('an answer carries an undo only when there is something to put back', () => {
  assert.equal(handUndoOf(null), null);
  assert.equal(handUndoOf({}), null, 'an older server sends none');
  assert.equal(handUndoOf({ undo: { runId: 'not-a-uuid', done: 1 } }), null);
  assert.equal(handUndoOf({ undo: { runId: '6f1d2c3b-4a59-4e8f-9b0a-1c2d3e4f5a6b', done: 0 } }), null, 'nothing left to undo');
  assert.deepEqual(handUndoOf({ undo: { runId: '6f1d2c3b-4a59-4e8f-9b0a-1c2d3e4f5a6b', done: 2, undone: 0, total: 2 } }),
    { runId: '6f1d2c3b-4a59-4e8f-9b0a-1c2d3e4f5a6b', done: 2, undone: 0, total: 2 });
});

test('Recent repairs names the action and what it did, with a plain Undo', () => {
  assert.ok(isHandKind('hand:merge') && isHandKind('hand:keep_once'));
  assert.ok(!isHandKind('autofix') && !isHandKind('full') && !isHandKind(null));
  assert.equal(kindLabel('hand:merge', { seriesId: 's1', label: 'Fern' }), 'Merged on Health · Fern');
  assert.equal(kindLabel('hand:delete', {}), 'Deleted on Health');
  assert.equal(kindLabel('hand:keep_once', { label: 'Fern' }), 'Kept one of each on Health · Fern');
  assert.equal(handLine({ kind: 'hand:merge', result: { hand: { action: 'merge', changes: 1, series: 2 } } }), '1 pair merged');
  assert.equal(handLine({ kind: 'hand:merge', result: { hand: { action: 'merge', changes: 3, series: 6 } } }), '3 pairs merged');
  assert.equal(handLine({ kind: 'hand:delete', result: { hand: { changes: 2 } } }), 'Chapters deleted in 2 series');
  assert.equal(handLine({ kind: 'hand:keep_once', result: null }), 'Chapters saved twice kept once in 0 series');
  assert.equal(undoHandLabel(1), 'Undo (1 change)');
  assert.equal(undoHandLabel(4), 'Undo (4 changes)');
  assert.equal(journalLine({ kind: 'keep_once', said: { code: 'journal.keepOnce', params: { title: 'Fern', n: 2 } } }),
    'Kept one of each of 2 chapters saved twice in “Fern”');
  assert.equal(journalLine({ kind: 'keep_once', said: null }), 'Chapters saved twice kept once');
});

test('a card-wide key groups its calls under one v4 id, made without crypto.randomUUID (plain-http LAN address)', () => {
  const a = undoGroupId();
  const b = undoGroupId();
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(a, b);
  assert.doesNotMatch(read('lib/undo.ts'), /randomUUID\(\)/);
});

test('a notice keeps its action key, and a second undo notice does not swallow the first', () => {
  const run = () => {};
  let list = pushNotice([], { id: 1, msg: 'Merged', type: 'success', busy: false, duration: 15_000, key: 'undo:a', action: { label: 'Undo', run } });
  list = pushNotice(list, { id: 2, msg: 'Merged', type: 'success', busy: false, duration: 15_000, key: 'undo:b', action: { label: 'Undo', run } });
  assert.equal(list.length, 2);
  assert.equal(list[0].action?.label, 'Undo');
  assert.match(read('components/Toast.tsx'), /data-notice-action/);
});

test('every merge, delete and Keep one of each on a Health card is sent undoable, and says Undo', () => {
  const src = read('components/HealthActions.tsx');
  const merges = src.match(/\/merge`, \{ method: 'POST', json: \{[^}]*\}/g) ?? [];
  const deletes = src.match(/\/chapters\/delete`,\s*\{ method: 'POST', json: \{[^}]*\}/g) ?? [];
  const keeps = src.match(/\/chapters\/keep-once`, \{ method: 'POST'[^)]*\)/g) ?? [];
  assert.equal(merges.length, 2, merges.join('\n'));
  assert.equal(deletes.length, 2, deletes.join('\n'));
  assert.equal(keeps.length, 2, keeps.join('\n'));
  for (const call of [...merges, ...deletes, ...keeps]) assert.match(call, /undoable: true/, call);
  assert.doesNotMatch(src, /cannot be undone|There is no undo/, 'the confirmations no longer say there is no undo');
  assert.match(read('components/RepairLive.tsx'), /UndoRunButton runId=\{r\.id\} undo=\{r\.undo\} hand=\{hand\}/);
});
