import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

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
