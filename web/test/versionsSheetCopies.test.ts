// The Versions sheet (row ⋯ → Versions) and the accordion under a chapter row describe one chapter the same way (2026-12-14).
//
// The browser check found them telling two stories about Chainsaw Man ch. 2: the accordion said TCB Scans was ENDORSED and listed
// the kept Manga Demon copy; the sheet called MangaDot the "server's pick" and left Manga Demon out, because it listed the sources'
// listings, not the copies held. The sheet's rows are now the accordion's (lib/chapterCopies.ts sheetCopies over copiesOf), each with
// the listing it stands for, and what else the sources list comes after them under "Also listed".
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';
import { copiesOf, sheetCopies } from '../lib/chapterCopies';
import type { VersionCopy } from '../lib/types';

const listed = (source: string, o: Partial<VersionCopy> = {}): VersionCopy => ({
  key: `${source}:${o.scanlator ?? ''}`, source, sourceName: source.toUpperCase(), groups: [], scanlator: null, lang: null, pages: null,
  publishedAt: null, chosen: false, blocked: false, onDisk: false, ...o,
});

// Chainsaw Man ch. 2 as the check saw it: TCB's file on the server, Manga Demon's copy kept beside it (no longer listed), MangaDot the
// copy the scanlator rules would take, MangaDex with two groups and a French copy.
const names = { tcb: 'TCB Scans (EN)', demon: 'Manga Demon', dot: 'MangaDot (EN)', mdx: 'MangaDex' };
const book = { sourceId: 'tcb', scanlator: null, chapterName: 'Chapter 2', media: { pagesCount: 26 } };
const kept = [{ sourceId: 'demon', pages: 20, scanlator: 'Demon Team' }];
const listing = [
  listed('dot', { sourceName: 'MangaDot (EN)', chosen: true, groups: ['MANGA Plus', 'Official'], title: 'Chapter 2: The Place Where Pochita Is' }),
  listed('tcb', { sourceName: 'TCB Scans (EN)', onDisk: true, title: 'Chapter 2' }),
  listed('mdx', { sourceName: 'MangaDex', scanlator: 'Phantom troop', pages: 25, title: 'The Place Where Pochita Is' }),
  listed('mdx', { sourceName: 'MangaDex', scanlator: 'Second Group', pages: 24 }),
  listed('mdx', { sourceName: 'MangaDex', scanlator: 'Groupe FR', otherLanguage: 'fr' }),
];
const ctx = { names, coloredSource: 'mdx', mySource: null };

test('the sheet lists exactly the accordion’s copies first, in its order, with its names, tags, groups and pages', () => {
  const accordion = copiesOf(book, kept, ctx, listing);
  const sheet = sheetCopies(accordion, listing, ctx);
  const main = sheet.filter((r) => !r.extra);
  assert.deepEqual(main.map((r) => r.copy), accordion, 'the same objects, so the same words');
  assert.deepEqual(main.map((r) => [r.copy.sourceName, r.copy.endorsed, r.copy.held, r.copy.colored, r.copy.group, r.copy.pages]), [
    ['TCB Scans (EN)', true, true, false, null, 26],
    ['Manga Demon', false, true, false, 'Demon Team', 20],
    ['MangaDex', false, false, true, 'Phantom troop', 25],
    ['MangaDot (EN)', false, false, false, 'MANGA Plus & Official', 0],
  ]);
});

test('each row carries the listing it stands for; a kept copy nobody lists has none', () => {
  const sheet = sheetCopies(copiesOf(book, kept, ctx, listing), listing, ctx);
  assert.deepEqual(sheet.filter((r) => !r.extra).map((r) => r.listing?.key ?? null), ['tcb:', null, 'mdx:Phantom troop', 'dot:']);
});

test('what the accordion leaves out comes after, marked extra: a second group on a source, a copy in another language', () => {
  const sheet = sheetCopies(copiesOf(book, kept, ctx, listing), listing, ctx);
  const extra = sheet.filter((r) => r.extra);
  assert.deepEqual(extra.map((r) => [r.copy.sourceName, r.copy.group, r.copy.held, r.listing?.otherLanguage ?? null]), [
    ['MangaDex', 'Second Group', false, null], ['MangaDex', 'Groupe FR', false, 'fr'],
  ]);
  assert.equal(sheet.length, 6, 'every listing but the file on the server, plus the kept copy');
});

test('the sheet draws held rows with the accordion’s tags and words, never the listing’s “server’s pick” / “on server”', () => {
  const sheet = readFileSync(join(__dirname, '..', 'components/ChapterVersionsSheet.tsx'), 'utf8');
  const held = sheet.slice(sheet.indexOf('function HeldRows'));
  assert.match(held, /<CopyTags copy=\{c\} \/>/);
  assert.match(held, /copyName\(c, tr\('This server'\)\)/);
  assert.match(held, /copyPages\(c\.pages\)/);
  assert.doesNotMatch(held, /server's pick|'on server'/);
  const page = readFileSync(join(__dirname, '..', 'app/series/page.tsx'), 'utf8');
  assert.match(page, /held=\{chapterSheet\.book \? sheetCopies\(copiesFor\(chapterSheet\.book\), versionsOf\.get\(chapterSheet\.number\)/);
  // The copy rows are the fork's, in components/ChapterRowParts.tsx (audit batch 3, 2026-12-21).
  const parts = readFileSync(join(__dirname, '..', 'components/ChapterRowParts.tsx'), 'utf8');
  const row = parts.slice(parts.indexOf('function CopyRow('));
  assert.match(row, /<CopyTags copy=\{c\} \/>/);
  assert.match(row, /copyName\(c, tr\('This server'\)\)/);
  assert.match(row, /copyPages\(c\.pages\)/);
});
