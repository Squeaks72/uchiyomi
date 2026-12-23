// Health's "Moving older series onto their main source" card (2026-12-21, lib/endorseBackfill.ts): its words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { backfillHeadline, backfillKeptText, backfillNowLine, backfillPaceLine, backfillShown, backfillWhyText, type BackfillStatus } from '../lib/endorseBackfill';

const base: BackfillStatus = {
  on: true, seeded: true, series: { done: 12, total: 192 }, chapters: { moved: 840, kept: 0, total: 10712 },
  tonight: { night: '2026-12-21', moved: 0, cap: 600, sourceCap: 200 }, window: { from: 23, to: 7, open: false, nextAt: '2026-12-22T05:00:00.000Z' },
  state: 'idle', why: 'day', waiting: [], undone: 0, nightsLeft: 16, lastNight: { night: '2026-12-20', moved: 600 },
};

test('the headline names the series and chapters against the totals seeded at the start', () => {
  assert.equal(backfillHeadline(base), `Moving older series onto their main source: 12 of 192 series, 840 of ${(10712).toLocaleString()} chapters`);
});

test('by day it says when it runs and its caps; at night what it is doing', () => {
  assert.equal(backfillNowLine(base), 'Runs at night, 23:00 to 07:00, at most 600 chapters a night and 200 per source');
  assert.equal(backfillNowLine({ ...base, state: 'running', window: { ...base.window, open: true }, tonight: { ...base.tonight, moved: 40 } }),
    'Working now · Tonight: 40 of 600 chapters');
  assert.equal(backfillNowLine({ ...base, state: 'paused', why: 'backup', window: { ...base.window, open: true } }),
    'Waiting while the backup is running · Tonight: 0 of 600 chapters');
  assert.match(backfillNowLine({ ...base, state: 'done' }), /^Done/);
});

test('the pace line: last night, nights left, what stayed and what was undone', () => {
  assert.equal(backfillPaceLine(base), 'Last night: 600 chapters · About 16 nights left');
  assert.equal(backfillPaceLine({ ...base, lastNight: null, nightsLeft: 1, undone: 2 }), 'About 1 night left · 2 series undone');
});

test('shown once seeded with something to move; a waiting series says why', () => {
  assert.equal(backfillShown(null), false);
  assert.equal(backfillShown({ ...base, seeded: false }), false);
  assert.equal(backfillShown(base), true);
  assert.equal(backfillWhyText('source_cooling'), 'its main source asked for a break');
});

test('a series left as it was says why and how many chapters stayed', () => {
  assert.equal(backfillWhyText('not_on_source'), 'its main source no longer has it (HTTP 404): it needs another main source');
  assert.equal(backfillWhyText('whole_issue'), 'its main source fetches whole issues, not pages: the copies it has stay');
  assert.equal(backfillWhyText('source_refuses'), 'its main source refused the backfill two nights running: the copies it has stay');
  assert.equal(backfillKeptText(1), '1 chapter kept');
  assert.equal(backfillKeptText(1200), `${(1200).toLocaleString()} chapters kept`);
});
