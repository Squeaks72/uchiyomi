// A blocked group's chapters still downloaded (#396, components/BlockedChapters.tsx): counted where a group is blocked,
// named by number, asked at once under a group just blocked, and removed completely only when the admin says so; and
// Block & remove from the chapters themselves (components/BlockGroupsDialog.tsx).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { blockedChaptersText, blockedNumbersText, chapterGroups, copyKeysOf, goingBooks, hasBlocked } from '../components/BlockedChapters';
import { blockHideText, blockRemoveText } from '../components/BlockGroupsDialog';

const read = (f: string) => readFileSync(join(__dirname, '..', f), 'utf8');

test('the question says how many chapters, series and readers it is about', () => {
  const one = blockedChaptersText({ chapters: 1, series: 1, readers: 0 }, false);
  assert.match(one, /^1 downloaded chapter is only from blocked groups\. Remove them completely/);
  assert.doesNotMatch(one, /history/, 'nobody read it: no history to lose');
  assert.match(blockedChaptersText({ chapters: 3, series: 1, readers: 1 }, false), /^3 downloaded chapters .* for 1 reader\.$/);
  assert.match(blockedChaptersText({ chapters: 3, series: 2, readers: 4 }, true), /They are in 2 different series\..* for 4 readers\.$/);
  assert.doesNotMatch(blockedChaptersText({ chapters: 3, series: 2, readers: 0 }, false), /different series/, 'one series\' sheet names no series count');
});

test('and names the chapter numbers it removes, short: by series for every series, capped', () => {
  const b = (seriesId: string, number: number) => ({ seriesId, seriesTitle: seriesId.toUpperCase(), number });
  assert.equal(blockedNumbersText([b('a', 341), b('a', 340), b('a', 340)], false), 'Ch. 340, 341', 'sorted, one number once');
  assert.equal(blockedNumbersText([b('a', 340), b('b', 12)], true), '\u2068A\u2069: Ch. 340 · \u2068B\u2069: Ch. 12');
  const many = Array.from({ length: 15 }, (_, i) => b('a', i + 1));
  assert.equal(blockedNumbersText(many, false), 'Ch. 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12 +3 more');
  assert.equal(blockedNumbersText([b('a', 1), b('a', 2), b('b', 3)], true, 2), '\u2068A\u2069: Ch. 1, 2 +1 more', 'a series past the cap is counted, not named');
  const ask = read('components/BlockedChapters.tsx');
  assert.match(ask, /const numbers = blockedNumbersText\(goingBooks\(data\.books\), everySeries\);[\s\S]*data-blocked-chapters-numbers>\{numbers\}/);
});

test('the groups behind picked chapters: the file\'s stamp, then every group that lists the number', () => {
  const copies: Record<number, Array<{ groups?: string[]; scanlator?: string | null }>> = {
    340: [{ groups: ['Troll'] }, { groups: ['Copycat'], scanlator: 'Copycat' }, { groups: [], scanlator: 'troll' }],
    341: [{ groups: ['Other', 'Copycat'] }],
  };
  assert.deepEqual(chapterGroups([{ number: 340, scanlator: 'Troll & Friend' }], (n) => copies[n] ?? []), ['Troll', 'Friend', 'Copycat']);
  assert.deepEqual(chapterGroups([{ number: 340, scanlator: null }, { number: 341, scanlator: 'Other' }], (n) => copies[n] ?? []),
    ['Other', 'Troll', 'Copycat'], 'deduped by the server\'s equality');
  assert.deepEqual(chapterGroups([{ number: 9, scanlator: null }], () => []), []);
});

test('Block & remove says what goes before it goes', () => {
  assert.equal(blockRemoveText({ chapters: 1, readers: 0 }), '1 downloaded chapter is then only from blocked groups: removed completely.');
  assert.match(blockRemoveText({ chapters: 2, readers: 3 }), /^2 downloaded chapters .* for 3 readers\.$/);
  const dialog = read('components/BlockGroupsDialog.tsx');
  assert.match(dialog, /block-groups\/preview`, \{ json: \{ groups: ticked, selected, numbers \} \}/, 'the preview is the server\'s, for the ticked groups');
  assert.match(dialog, /json: \{ groups: ticked, selected, bookIds: preview\.books\.map\(\(b\) => b\.id\), numbers: hiding, copies: copyKeysOf\(preview\) \}/, 'the confirm removes exactly what was shown');
  // Fork: only the chapters that really go are numbered; one with another group's kept copy switches to it.
  assert.match(dialog, /blockedNumbersText\(goingBooks\(preview\.books\), false\)/);
});

test('a chapter never downloaded (its download failing) is asked about by number: hidden, its leftovers cleared', () => {
  assert.equal(blockHideText(1), 'Hidden, with failed downloads and read marks cleared: 1 chapter not downloaded.');
  assert.match(blockHideText(3), /: 3 chapters not downloaded\.$/);
  const dialog = read('components/BlockGroupsDialog.tsx');
  assert.match(dialog, /chapterGroups\(\[\.\.\.books, \.\.\.ghosts\], copiesOf\)/, 'the ghost\'s own groups are ticked too');
  const page = read('app/series/page.tsx');
  assert.match(page, /onBlock=\{isAdmin && r\.ghost\.numberEnd == null \? \(\) => setBlocking\(blockGhosts\(\[r\.ghost\]\)\) : undefined\}/);
  assert.match(page, /const blockableGhosts = pickedGhostList\.filter\(\(g\) => g\.numberEnd == null\);/);
  assert.match(page, /books: gs\.filter\(\(g\) => g\.bookId && g\.numberEnd == null\)/, 'a deleted chapter shown as a ghost goes by its id');
});

test('asked under the Sources sheet\'s group rows and in the Scanlation groups editor, and a block re-counts', () => {
  const sheet = read('components/SourcesSheet.tsx');
  assert.match(sheet, /\{isAdmin && !blockedNow && <BlockedChaptersAsk seriesId=\{id\} \/>\}\s*(?:\{\/\*[\s\S]*?\*\/\}\s*\{isAdmin && [^\n]*<PreferredCopies [^\n]*\/>\}\s*)?<\/section>/);
  assert.match(sheet, /void qc\.invalidateQueries\(\{ queryKey: blockedChaptersKey\(id\) \}\);\s*onSaved\(\);/);
  const settings = read('components/AdminSettings.tsx');
  assert.match(settings, /<div id="blocked-groups">[\s\S]*?<BlockedChaptersAsk \/>\s*<\/div>/);
  assert.match(settings, /void qc\.invalidateQueries\(\{ queryKey: \['blocked-chapters'\] \}\);/);
});

test('a Block under "Translated by" asks at once, under that row, when it left chapters to blocked groups alone', () => {
  const sheet = read('components/SourcesSheet.tsx');
  assert.match(sheet, /block-groups`, \{ json: \{ groups: \[name\] \} \}\);/);
  assert.match(sheet, /if \(hasBlocked\(r\.found\)\) setBlockedNow\(\{ group: normGroup\(name\), data: r\.found \}\);/);
  assert.match(sheet, /blockedNow\?\.group === normGroup\(g\.name\) && \(\s*<BlockedChaptersPrompt hook="now" focus/);
});

test('removing is a confirmed step with the ids that were shown, asked inline (a dialog under a Sheet cannot be tapped)', () => {
  const ask = read('components/BlockedChapters.tsx');
  // The fork's kept copies ride along: the blocked groups' copies the count listed, by bookId|sourceId.
  assert.match(ask, /'\/api\/admin\/blocked-chapters\/purge', \{\s*method: 'POST', json: \{ bookIds: data\.books\.map\(\(b\) => b\.id\), copies: copyKeys \}/);
  assert.match(ask, /role="alertdialog"/);
  assert.doesNotMatch(ask, /<ConfirmDialog|<Modal/);
  assert.match(ask, /setKept\(asked\)/, 'Keep answers for the chapters asked about only');
});

test('Block & remove is offered from a chapter\'s menu and the select bar, to admins, on files Uchiyomi downloaded', () => {
  const page = read('app/series/page.tsx');
  assert.match(page, /onBlock=\{isAdmin && b\.owned && b\.numberEnd == null \? \(\) => setBlocking\(\{ books: \[b\], ghosts: \[\] \}\) : undefined\}/);
  assert.match(page, /const blockable = pickedBookList\.filter\(\(b\) => b\.owned && b\.numberEnd == null\);/);
  assert.match(page, /\{isAdmin && \(\s*<button disabled=\{acting \|\| \(!blockable\.length && !blockableGhosts\.length\)\} data-block-chapters/);
  assert.match(page, /<BlockGroupsDialog seriesId=\{id\} books=\{blocking\.books\} ghosts=\{blocking\.ghosts\}/);
});

test('fork: kept copies -- a chapter with another group\'s copy is said to switch, and blocked kept copies are counted', () => {
  const swap = blockedChaptersText({ chapters: 2, series: 1, readers: 0, endorsing: 1, copies: [] }, false);
  assert.match(swap, /^2 downloaded chapters .* 1 chapter keeps another group's copy: that copy is used instead\./);
  const onlyCopies = blockedChaptersText({ chapters: 0, series: 1, readers: 0, endorsing: 0,
    copies: [{ bookId: 'b', sourceId: 's', seriesId: 'x', number: 1, scanlator: 'Bad' }, { bookId: 'c', sourceId: 's', seriesId: 'x', number: 2, scanlator: 'Bad' }] }, false);
  assert.match(onlyCopies, /^2 kept copies come from a blocked group\. Remove them completely/);
  assert.doesNotMatch(onlyCopies, /downloaded chapter/, 'no chapter goes: none is named');
});

test('fork: Block & remove from a chapter keeps the kept-copy rule -- switching chapters are said apart and not numbered as going', () => {
  const said = blockRemoveText({ chapters: 2, readers: 0, endorsing: 1, copies: [{ bookId: 'g', sourceId: 'alt', seriesId: 'x', number: 4, scanlator: 'Bad' }] });
  assert.match(said, /^1 downloaded chapter is then only from blocked groups: removed completely\. 1 chapter keeps another group's copy: that copy is used instead\. 1 kept copy comes from a blocked group\.$/);
  assert.match(blockRemoveText({ chapters: 1, readers: 0, endorsing: 1 }), /^1 chapter keeps another group's copy/, 'nothing goes: no removal sentence');
  const books = [{ id: 'a', seriesId: 'x', seriesTitle: 'X', number: 340, scanlator: 'Bad', pruned: false, keptCopy: 'alt' },
    { id: 'b', seriesId: 'x', seriesTitle: 'X', number: 341, scanlator: 'Bad', pruned: false, keptCopy: null }];
  assert.deepEqual(goingBooks(books).map((b) => b.number), [341]);
  assert.equal(blockedNumbersText(goingBooks(books), false), 'Ch. 341');
  assert.ok(hasBlocked({ chapters: 0, copies: [{ bookId: 'g', sourceId: 'alt', seriesId: 'x', number: 4, scanlator: 'Bad' }] }));
  assert.ok(!hasBlocked({ chapters: 0, copies: [] }));
  assert.deepEqual(copyKeysOf({ copies: [{ bookId: 'g', sourceId: 'alt', seriesId: 'x', number: 4, scanlator: 'Bad' }] }), ['g|alt']);
  const dialog = read('components/BlockGroupsDialog.tsx');
  assert.match(dialog, /copies: copyKeysOf\(preview\)/, 'the confirm sends the kept copies the preview listed');
  const sheet = read('components/SourcesSheet.tsx');
  assert.match(sheet, /if \(hasBlocked\(r\.found\)\) setBlockedNow/, 'a block that only leaves blocked kept copies still asks at once');
});
