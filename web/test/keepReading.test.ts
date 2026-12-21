import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { keysFor } from '../lib/liveUpdates';

const cards = readFileSync(new URL('../components/cards.tsx', import.meta.url), 'utf8');
const page = readFileSync(new URL('../app/page.tsx', import.meta.url), 'utf8');
const hidden = readFileSync(new URL('../components/KeepReadingHidden.tsx', import.meta.url), 'utf8');

test('Keep reading and Pick back up cards offer the hide menu, each in its own words', () => {
  assert.match(cards, /tr\('Remove from Keep reading'\)/);
  assert.match(cards, /\/api\/keep-reading\/\$\{encodeURIComponent\(book\.seriesId\)\}[\s\S]{0,80}hidden: true/);
  // The menu is bound, and its ⋯ drawn, for Home's two rails' cards (2026-12-02: Pick back up's too, which had none).
  assert.match(cards, /\{\.\.\.\(keepReading \? menu\.bind : \{\}\)\}/);
  assert.match(cards, /\{keepReading && <MoreKey /);
  assert.equal((page.match(/<ContinueCard[^>]*keepReading/g) ?? []).length, 2, 'Keep reading and Pick back up both pass it');
  assert.match(page, /keepReading hideLabel=\{tr\('Remove from Pick back up'\)\}/, 'Pick back up\'s menu says Keep reading');
  assert.match(cards, /label: hideLabel \?\? tr\('Remove from Keep reading'\)/);
});

test('Home keeps the Keep reading title and its Hidden key when everything is hidden, so one can be put back', () => {
  assert.match(page, /keepReadingHidden \?\? 0\) > 0\) && \(/);
  assert.match(page, /<KeepReadingHidden count=\{data\?\.keepReadingHidden \?\? 0\} \/>/);
  assert.match(hidden, /\/api\/keep-reading\/\$\{encodeURIComponent\(h\.seriesId\)\}[\s\S]{0,80}hidden: false/);
  assert.match(hidden, /enabled: count > 0/, 'the list is not fetched when nothing is hidden');
});

test('Keep reading moves after a chapter is read, whether or not Home\'s scan runs', () => {
  // Home refetched itself 1.8 s after every visit until #476, which made that refetch wait for a scan that ran: back on
  // Home inside the query's 30 s, the scan refused as too soon, Keep reading still showed the chapter as it was before
  // the reading. The reader marks Home stale as each write of progress lands -- only marks: Home is not mounted while
  // the reader is, and a refetch on every page turn would be a request a page. Reintroduce by dropping the `.then` from
  // the reader's progress write: this fails.
  const reader = readFileSync(new URL('../app/reader/page.tsx', import.meta.url), 'utf8');
  // Since 2026-12-21 through lib/liveUpdates.ts markStale: every place that draws read state, Home's Keep reading included.
  assert.ok(keysFor({ kind: 'read', seriesId: 'x' }).some((k) => JSON.stringify(k) === '["home"]'), 'a read change no longer reaches Home');
  assert.match(reader, /api\(`\/api\/books\/\$\{chId\}\/progress`, \{ method: 'PUT'[^\n]*\)\.then\(\(\) => \{ markStale\(qc, \[\{ kind: 'read', seriesId: sId \}\], completed\); \}/,
    'reading no longer marks Home stale: Keep reading can show the chapter as it was before it was read');
  // …and Home's own refetch after its auto-scan follows a scan that ran (#476).
  assert.match(page, /triggerRefresh\(undefined, \{ auto: true \}\)\.then\(\(r\) => \{ if \(r\.scanned\) setTimeout\(\(\) => qc\.invalidateQueries\(\{ queryKey: \['home'\] \}\), 1800\); \}\);/);
});
