// The endorsed version's source on every chapter row (2026-12-21, lib/chapterCopies.ts endorsedSourceTag), and the notice after
// Make main (lib/mainSource.ts mainSwitchedText): how many chapters take the new main's version, and how many keep another and why.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { endorsedSourceTag } from '../lib/chapterCopies';
import { mainSwitchedText } from '../lib/mainSource';

const names = { 'sw:dot': 'MangaDot (EN)', 'sw:atsu': 'Atsumaru (EN)', 'sw:raw': 'sw:raw' };

test('a row names its endorsed source, marked when it is not the main', () => {
  assert.deepEqual(endorsedSourceTag('sw:dot', 'sw:dot', names), { name: 'MangaDot', other: false });
  assert.deepEqual(endorsedSourceTag('sw:atsu', 'sw:dot', names), { name: 'Atsumaru', other: true });
});

test('an import is said as one (marked), except in a series with no source; a raw id is never shown', () => {
  assert.deepEqual(endorsedSourceTag(null, 'sw:dot', names), { name: 'Imported', other: true });
  assert.equal(endorsedSourceTag(null, undefined, names), null);
  assert.equal(endorsedSourceTag('sw:gone', 'sw:dot', names), null);
  assert.equal(endorsedSourceTag('sw:raw', 'sw:dot', names), null);
});

test('the series page draws it beside the page count, from the same origin the versions list reads', () => {
  const src = readFileSync(join(__dirname, '..', 'app/series/page.tsx'), 'utf8');
  assert.match(src, /\{!book\.pruned && endorsedSource && <SourceTag \{\.\.\.endorsedSource\} \/>\}/);
  assert.match(src, /endorsedSource=\{endorsedSourceTag\(endorsedOrigin\(b, versionsOf\.get\(b\.number\)\)\.sourceId, primarySource, sourceNames\)\}/);
});

test('the Make main notice counts what took the new version and what kept another, and why', () => {
  assert.equal(mainSwitchedText('MangaDot', null), '⁨MangaDot⁩ is now the main source');
  assert.equal(
    mainSwitchedText('MangaDot', { chapters: 147, kept: { byHand: 2, blocked: 1, short: 0, missing: 3 } }),
    '⁨MangaDot⁩ is now the main source. 147 chapters take its version · 2 endorsed by hand are kept · 3 it does not have keep their version · 1 whose version you ignored is kept.',
  );
  assert.equal(
    mainSwitchedText('X', { chapters: 1, kept: { byHand: 0, blocked: 0, short: 1, missing: 0 } }),
    '⁨X⁩ is now the main source. 1 chapter takes its version · 1 placeholder is not taken.',
  );
});

test('Make main offers Undo (a hand run)', () => {
  const src = readFileSync(join(__dirname, '..', 'components/SourcesSheet.tsx'), 'utf8');
  assert.match(src, /undoNotice\(mainSwitchedText\(s\.name, r\?\.endorse\), handUndoOf\(r\)\)/);
});
