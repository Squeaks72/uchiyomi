// The reader's UX pass of 2026-12-02 (audit /workspace/uchiyomi-ux-20261202/REPORT.md, items R1-R6 and the reader's batch 2/3).
// Pure parts are driven directly; the wiring in the reader page is held by reading its source, as the other reader tests do.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { drawnTheme, pageToneOf, toneChange, PAGE_TONES } from '../lib/readerTone';
import { DEFAULT_PREFS, migratePrefs } from '../lib/readerPrefs';
import { actionForKey, keyMapFor, normalize } from '../lib/readerKeys';

const read = (f: string) => readFileSync(join(__dirname, '..', f), 'utf8');
const page = read('app/reader/page.tsx');
const sheet = read('components/ReaderSettings.tsx');
// The auto-scroll transport moved out of the page into lib/useReaderAuto.ts (audit batch 3, 2026-12-21).
const auto = read('lib/useReaderAuto.ts');

// ---- R1: Space turns the page; a key's auto-scroll is never saved ----

test('R1: Space is the page key it is bound as, and the auto-scroll keys see it under that name', () => {
  // The keymap stores `Space`; the auto-scroll check compared the raw ' ', so Space was never "bound" and always toggled.
  assert.equal(normalize(' '), 'Space');
  assert.equal(actionForKey({ key: ' ' }, keyMapFor('vertical')), 'next');
  assert.equal(actionForKey({ key: ' ' }, keyMapFor('paged')), 'next');
  assert.match(page, /const k = e\.key\.length === 1 && e\.key !== ' ' \? e\.key\.toLowerCase\(\) : normalizeKey\(e\.key\);/);
  assert.match(page, /if \(mine && k === 'Space' && !owned && !e\.repeat\)/, 'Space toggles auto-scroll even while it is bound');
  assert.doesNotMatch(page, /k === ' '/);
});

test('R1: a key starts auto-scroll for the session only; only the sheet saves it on', () => {
  const toggle = auto.slice(auto.indexOf('const autoToggle = () => {'), auto.indexOf('const autoSkip'));
  assert.match(toggle, /setAutoTemp\(\{ scroll: 2, page: 8 \}\)/);
  assert.doesNotMatch(toggle, /setPref/, 'a key writes the speed into the settings again');
  assert.match(auto, /const autoSwitch = \(on: boolean\) => \{[\s\S]{0,300}autoChosen: true/);
  assert.match(page, /setZoom\(1\);\s*setAutoTemp\(null\);/, 'a key\'s run outlives the chapter it was started in');
  // The shortcut list names Space for auto-scroll only when no action has it.
  const list = read('components/ReaderShortcuts.tsx');
  assert.match(list, /caps=\{spaceFree \? \[capLabel\('Space'\), 'K'\] : \['K'\]\}/);
});

test('R1: a speed the key saved before is switched off; one chosen on the slider is kept', () => {
  assert.equal(migratePrefs({ autoScroll: 2 }).autoScroll, 0, 'the key\'s saved speed still starts every chapter');
  assert.equal(migratePrefs({ autoPage: 8 }).autoPage, 0);
  assert.equal(migratePrefs({ autoScroll: 3.5 }).autoScroll, 3.5, 'a slider speed was thrown away');
  assert.equal(migratePrefs({ autoScroll: 3.5 }).autoChosen, true);
  assert.equal(migratePrefs({ autoScroll: 2, autoChosen: true }).autoScroll, 2, 'a speed switched on in the sheet was thrown away');
  assert.equal(DEFAULT_PREFS.autoScroll, 0);
});

// ---- R2: zoom is transient ----

test('R2: a zoom is never saved, never restored, and goes with the page and the chapter', () => {
  assert.doesNotMatch(page, /saveSeriesPrefs\(seriesId0, \{ zoom/, 'the zoom is saved for the series again');
  assert.doesNotMatch(page, /memory\.zoom/, 'a stored zoom is read again');
  assert.match(page, /const zoomSlide = prefs\.mode === 'paged' \? slideOf\[current\] \?\? current : -1;\s*useEffect\(\(\) => \{ if \(zoom !== 1\) setZoom\(1\); \}, \[zoomSlide, bookId\]\);/);
});

// ---- R3: reset a series' own look ----

test('R3: the sheet offers the way back to the defaults when the series has its own look', () => {
  assert.match(page, /seriesLook=\{!!seriesId0 && hasSeriesLook\(seriesId0\)\}/);
  assert.match(page, /resetSeriesLook\(seriesId0, prefs, seriesSource\?\.id \?\? '', libraryLook\);/);
  assert.match(sheet, /\{seriesLook && onResetSeries && \(/);
  assert.match(sheet, /tr\('Reset this series to my defaults'\)/);
  // Rows tagged with where they are kept.
  for (const label of ['Reading direction', 'Page tone', 'Mode', 'Pages per view']) {
    assert.match(sheet, new RegExp(`<Row label=\\{tr\\('${label}'\\)\\} scope=\\{look\\}>`), `${label} is not tagged This series`);
  }
  assert.match(sheet, /<Row label=\{tr\('Tap zones'\)\} scope="device">/);
});

// ---- R4, R5, R6 ----

test('R4: the chapter star is on the last page SHOWN, and in the sheet', () => {
  assert.match(page, /\{chrome && activeChapter && chapterPageCount > 0 && atChapterEnd && armedNext == null && \(/);
  assert.doesNotMatch(page, /pageInChapter === chapterPageCount && hiddenHere === 0/);
  assert.match(page, /chapterStarred=\{activeChapter \? chapterStarred : undefined\}/);
  assert.match(sheet, /data-sheet-chapter-star/);
});

test('R5: the page grid offers skipping a page to an admin only', () => {
  assert.match(page, /onToggleJunk=\{isAdmin && pageActionsOnline \? toggleJunk : undefined\}/);
});

test('R6: Panel view turns where the device\'s tap zones say', () => {
  const pv = read('components/PanelView.tsx');
  assert.match(pv, /tapZone\(e\.clientX - rect\.left, e\.clientY - rect\.top, rect\.width, rect\.height, tapLayout, 'paged'\)/);
  assert.doesNotMatch(pv, /rel < 0\.3/, 'the thirds are hard-coded again');
  assert.match(page, /tapLayout=\{device\.tapLayout\}/);
  // And a page with no panels from the server says so.
  assert.match(pv, /cur\.panels === undefined && !whole/);
});

// ---- Page tone ----

test('Page tone: one row for the theme and the colour filter, nothing stored lost', () => {
  assert.deepEqual([...PAGE_TONES], ['original', 'paper', 'sepia', 'gray', 'invert', 'eink']);
  assert.equal(pageToneOf('amoled', 'none'), 'original');
  assert.equal(pageToneOf('sepia', 'none'), 'sepia');
  assert.equal(pageToneOf('sepia', 'invert'), 'invert', 'the device filter is the choice shown');
  assert.equal(pageToneOf('paper', 'grayscale'), 'gray', 'the old Grayscale filter shows as Gray');
  // Invert/E-ink go to the device and leave the theme alone; the others go to the theme and take the filter off.
  assert.deepEqual(toneChange('eink', 'none'), { colorFilter: 'eink' });
  assert.deepEqual(toneChange('sepia', 'invert'), { theme: 'sepia', colorFilter: 'none' });
  assert.deepEqual(toneChange('original', 'none'), { theme: 'amoled' });
  // Under a device filter no theme is drawn: the row's one choice is the look.
  assert.equal(drawnTheme('sepia', 'eink'), 'amoled');
  assert.equal(drawnTheme('sepia', 'none'), 'sepia');
  assert.doesNotMatch(sheet, /tr\('Colour filter'\)|tr\('Theme'\)/, 'the two rows are back');
});

// ---- the rest of the sheet ----

test('the sheet: three parts, Fit gone from the column, Collapse only in webtoon, one home for the speed', () => {
  for (const t of ['Page', 'Navigation', 'Advanced']) assert.match(sheet, new RegExp(`<Section title=\\{tr\\('${t}'\\)\\}>`));
  const order = ['Brightness', 'Reading direction', 'Page fit', 'Page tone'].map((l) => sheet.indexOf(`tr('${l}')`));
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'brightness, direction, fit and page tone are not first');
  assert.doesNotMatch(sheet, /fitWidth: width|prefs\.fitWidth/, 'the webtoon column\'s Fit is back');
  assert.match(sheet, /\{!paged && <button onClick=\{\(\) => set\(\{ junkPages: 'collapse' \}\)\}/);
  assert.match(sheet, /tr\('Load pages at screen size'\)/);
  assert.doesNotMatch(sheet, /tr\('Fit pages to my screen'\)/);
  assert.doesNotMatch(sheet, /type="range"[^>]*autoScroll|autoPage: n/, 'the sheet has its own speed slider again');
  assert.doesNotMatch(sheet, /framer-motion/);
});

test('the previous chapter opens at its start; only paging back past page 1 lands on its last page', () => {
  assert.equal((page.match(/goChapter\(prevId, true\)/g) ?? []).length, 1, 'a "previous chapter" key opens at the last page again');
  assert.match(page, /const hopBack = \(\) => \{[\s\S]{0,200}goChapter\(prevId, true\);/);
});

test('source and library defaults save the same thing, say so, and leave a series\' own look', () => {
  assert.match(page, /saveSourcePrefs\(seriesSource\.id, \{ mode: prefs\.mode, spread: prefs\.spread, pagedDirection: prefs\.pagedDirection \}\);/);
  assert.doesNotMatch(page, /saveSourcePrefs\([^)]*theme/, 'the source default carries the page tone again');
  assert.match(page, /A series with its own look keeps it\./);
  assert.match(sheet, /data-defaults-note/);
});

test('the shuffle key is labelled, neutral, and in the sheet rather than beside the settings key', () => {
  const skip = read('components/ShuffleSkip.tsx');
  assert.doesNotMatch(skip, /bg-accent/);
  assert.match(skip, /tr\('Different series'\)\}/);
  const header = page.slice(page.indexOf('<header'), page.indexOf('</header>'));
  assert.doesNotMatch(header, /ShuffleSkip/, 'the shuffle key is back in the top bar');
  assert.match(page, /shuffleSkip=\{shuffle && activeSeriesId \? \(/);
});

test('legibility: page numbers readable on black, round keys darker, no text under 12 px', () => {
  assert.doesNotMatch(page, /text-ink-600/);
  assert.doesNotMatch(page, /bg-black\/45/);
  for (const f of ['app/reader/page.tsx', 'components/ReaderSettings.tsx', 'components/ChapterSheet.tsx', 'components/ReaderShortcuts.tsx', 'components/ReaderKeys.tsx']) {
    assert.doesNotMatch(read(f), /text-\[(9|10|11)px\]/, `${f} has text under 12 px`);
  }
  assert.equal(DEFAULT_PREFS.coverEdges, false, 'the cover wash is on for a new reader');
});

test('bookmarks made offline are queued, and the chapter list shows marks without asking again', () => {
  assert.match(page, /const how = await setBookmark\(\{ userId: actor, bookId: activeChapter\.id, page, on: !on, at: Date\.now\(\) \}\);/);
  assert.doesNotMatch(page, /api\(`\/api\/bookmarks\/\$\{encodeURIComponent\(activeChapter\.id\)\}/, 'the reader writes bookmarks around the outbox');
  assert.match(page, /chapters=\{chapterRefs\.map\(\(c\) => \(\{ \.\.\.c, starred: marks\.has\(markKey\(c\.id, 0\)\) \}\)\)\}/);
  assert.match(page, /keepOffline=\{!isDesktop\(\) && refsFrom === 'live'/);
  assert.match(page, /await downloadChapter\(c\.id, undefined, actor\);/);
});
