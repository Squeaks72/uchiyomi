// Undo for Fix everything (2026-12-14, lib/undo.ts, components/UndoRun.tsx; bff lib/repairJournal.ts): a run's changes,
// and an approved proposal's, can be put back for two weeks. What the keys and the toast say, and where the keys are.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';
import { journalLine, journalPlan, undoable, undoResultText, undoRunLabel, undoWhyText, type JournalEntry } from '../lib/undo';
import { outcomeText, proposalText } from '../lib/proposals';

const read = (f: string) => readFileSync(join(__dirname, '..', f), 'utf8');
const entry = (o: Partial<JournalEntry>): JournalEntry => ({ id: '1', kind: 'merge', at: '2026-12-14T04:00:00Z', said: null, state: 'done', why: null, ...o });

test('the key offers only what can still be undone, and says how much', () => {
  assert.equal(undoable(null), 0);
  assert.equal(undoable({ done: 0, undone: 3 }), 0, 'all undone: nothing to offer');
  assert.equal(undoable({ done: 2, undone: 1, total: 3 }), 2);
  assert.equal(undoRunLabel(1), 'Undo this run (1 change)');
  assert.equal(undoRunLabel(4), 'Undo this run (4 changes)');
});

test('the confirmation lists the changes newest first, the order they are put back in', () => {
  const plan = journalPlan([
    entry({ id: '1', kind: 'switch', said: { code: 'journal.switch', params: { title: 'Fern', from: 'Aqua', to: 'Birch' } } }),
    entry({ id: '2', kind: 'source_off', said: { code: 'journal.sourceOff', params: { name: 'Aqua' } } }),
    entry({ id: '3', kind: 'delete', state: 'undone' }),
  ]);
  assert.deepEqual(plan.todo.map((e) => e.id), ['2', '1']);
  assert.deepEqual(plan.past.map((e) => e.id), ['3']);
  assert.equal(journalLine(plan.todo[0]), 'Turned Aqua off');
  assert.equal(journalLine(plan.todo[1]), 'Moved “Fern” from Aqua to Birch');
  assert.equal(journalLine(entry({ kind: 'merge', said: null })), 'Two series merged', 'an older server with no sentence still reads');
});

test('the toast says what went back, and what could not and why', () => {
  assert.deepEqual(undoResultText({ undone: 3, failed: [] }), { text: 'Put 3 changes back', tone: 'success' });
  assert.deepEqual(undoResultText({ undone: 2, failed: [{ id: '9', kind: 'switch', why: 'moved' }] }),
    { text: 'Put 2 changes back. 1 change could not be put back: it was changed since; left as it is now', tone: 'success' });
  assert.equal(undoResultText({ undone: 0, failed: [{ id: '9', kind: 'delete', why: 'refetched' }, { id: '8', kind: 'switch', why: 'gone' }] }).tone, 'error');
  for (const why of ['moved', 'gone', 'busy', 'source_off', 'refetched', 'file_gone', 'occupied', 'in_use', 'expired']) {
    assert.notEqual(undoWhyText(why), undoWhyText('something new'), `${why} has words of its own`);
  }
});

test('a switch proposal reads as a sentence, and an approved one that was undone says so', () => {
  assert.equal(proposalText({ summary: 'x', summarySaid: { code: 'proposal.switch', params: { title: 'Fern', from: 'Aqua', to: 'Birch' } } }),
    'Move “Fern” from Aqua to Birch');
  assert.equal(proposalText({ summary: 'x', summarySaid: { code: 'proposal.switch', params: { title: 'Fern', from: '', to: 'Birch' } } }),
    'Make Birch the main source of “Fern”');
  assert.equal(outcomeText({ status: 'applied', result: null, undo: { done: 0, undone: 1 } }), 'Done, then undone');
  assert.equal(outcomeText({ status: 'applied', result: null, undo: { done: 1, undone: 0 } }), 'Done');
});

test('Undo this run is offered where a run is shown: Last night, Recent repairs, and the end of a Fix everything', () => {
  assert.match(read('components/HealthTriage.tsx'), /<UndoRunButton runId=\{fix\.id\} undo=\{fix\.undo\} \/>/);
  assert.match(read('components/RepairLive.tsx'), /<UndoRunButton runId=\{r\.id\} undo=\{r\.undo\}( hand=\{hand\})? \/>/);
  assert.match(read('components/FixEverythingDialog.tsx'), /<UndoRunButton runId=\{run\.id\} undo=\{run\.undo\} \/>/);
  assert.match(read('components/HealthProposals.tsx'), /<UndoProposalButton id=\{p\.id\}/, 'and an approved proposal has its own Undo');
});
