// Per-library "visible by default" and the multi-select Library filter (fork, restored 2026-12-08 -- first 99743efd,
// 2026-10-09, lost in the 10-29 squash onto v0.101.0 when upstream's single `lib` param won; FORK-LOSS-AUDIT row 2).
//
// An admin's "Visible by default in the library" switch was still saved and its help text still promised the behaviour,
// while the Library ignored it and took one library at a time. These hold the rule (lib/librarySelection.ts), the address
// it lives in, the condition the server is asked, and the panel that picks several libraries.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as React from 'react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { setActiveLocale } from '../lib/format';
import { setActiveDict } from '../lib/i18n';
import {
  ALL_LIBRARIES, defaultSelection, libraryFiltered, libraryIds, libraryParamFor, librarySelection, toggleLibrary,
} from '../lib/librarySelection';
import { conditionFrom, libraryHref, queryOfParams, sameQuery, suggestListName } from '../lib/libraryQuery';
import { LibraryFilters } from '../components/LibraryFilters';
import type { LibraryRow } from '../components/AdultToggle';

(globalThis as { React?: unknown }).React = React;
setActiveLocale('en');
setActiveDict({});

const ROOT = join(__dirname, '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const code = (src: string): string => src.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
  .split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');

// Tim's shape: two libraries off by default among five.
const LIBS: LibraryRow[] = [
  { id: 'lib', name: 'default', defaultVisible: true },
  { id: 'manga', name: 'manga', defaultVisible: true },
  { id: 'webtoons', name: 'webtoons', defaultVisible: true },
  { id: 'hentai', name: 'hentai', defaultVisible: false },
  { id: 'pornhwa', name: 'pornhwa', defaultVisible: false },
];
const ALL_ON: LibraryRow[] = LIBS.map((l) => ({ ...l, defaultVisible: true }));

test('the Library starts with the libraries visible by default, and with every one when none is off', () => {
  // Reintroduce the single `lib` (no param = every library): the hidden two are on the shelf from the first visit.
  assert.deepEqual(librarySelection(null, LIBS), ['lib', 'manga', 'webtoons']);
  assert.deepEqual(librarySelection('', LIBS), ['lib', 'manga', 'webtoons'], 'an empty param is no param');
  // [] is every library: nothing off by default, a server that does not say (Komga, an older one), one library, or every
  // library off (a shelf that starts empty would help nobody).
  assert.deepEqual(librarySelection(null, ALL_ON), []);
  assert.deepEqual(librarySelection(null, LIBS.map(({ defaultVisible: _d, ...l }) => l)), []);
  assert.deepEqual(librarySelection(null, [LIBS[3]]), []);
  assert.deepEqual(librarySelection(null, LIBS.map((l) => ({ ...l, defaultVisible: false }))), []);
  assert.deepEqual(librarySelection(null, []), [], 'no libraries known yet: the page waits for them (see the page test)');
  assert.deepEqual(defaultSelection(LIBS), ['lib', 'manga', 'webtoons']);
});

test('the address: one id as every old link wrote it, several comma-separated, and * for every library on purpose', () => {
  assert.deepEqual(librarySelection('hentai', LIBS), ['hentai'], 'an old single-library link opens that library, hidden or not');
  assert.deepEqual(librarySelection('manga,hentai', LIBS), ['manga', 'hentai']);
  assert.deepEqual(librarySelection(' manga , manga,,hentai ', LIBS), ['manga', 'hentai'], 'blanks and repeats are not ids');
  assert.deepEqual(librarySelection(ALL_LIBRARIES, LIBS), [], '* is every library, the hidden ones included');
  assert.deepEqual(libraryIds('*,a'), ['a']);
  // Only a pick counts as a filter: the defaults are the starting point, and * widens.
  assert.equal(libraryFiltered(null), false);
  assert.equal(libraryFiltered(ALL_LIBRARIES), false);
  assert.equal(libraryFiltered('manga,hentai'), true);
});

test('picking several libraries, and the param each pick writes', () => {
  // From the defaults, a hidden library joins them.
  const withHentai = toggleLibrary(librarySelection(null, LIBS), 'hentai');
  assert.deepEqual(withHentai, ['lib', 'manga', 'webtoons', 'hentai']);
  assert.equal(libraryParamFor(withHentai, LIBS), 'lib,manga,webtoons,hentai');
  // ... and leaving it again is the plain Library: the defaults need no param.
  assert.equal(libraryParamFor(toggleLibrary(withHentai, 'hentai'), LIBS), '');
  assert.equal(libraryParamFor(['webtoons', 'manga', 'lib'], LIBS), '', 'the defaults in another order are still the defaults');
  // Every library, or none left picked, is All: `*` while the defaults narrow, so the hidden ones stay on the shelf.
  assert.equal(libraryParamFor(LIBS.map((l) => l.id), LIBS), ALL_LIBRARIES);
  assert.equal(libraryParamFor([], LIBS), ALL_LIBRARIES);
  assert.equal(libraryParamFor([], ALL_ON), '', 'with nothing off by default, All is the plain Library');
  // From All a pick narrows to that library alone; unpicking the last is All again.
  assert.deepEqual(toggleLibrary([], 'manga'), ['manga']);
  assert.deepEqual(toggleLibrary(['manga'], 'manga'), []);
  assert.equal(libraryParamFor(['manga'], LIBS), 'manga');
  assert.equal(libraryParamFor(['manga', 'manga', 'pornhwa'], LIBS), 'manga,pornhwa');
});

test('several libraries ask the server for any of them; one is the leaf it always was', () => {
  // kouchiyomi and every older client send the single leaf; the Library still does for one library.
  assert.deepEqual(conditionFrom('', '', [], 'manga'), { allOf: [{ libraryId: { operator: 'is', value: 'manga' } }] });
  assert.deepEqual(conditionFrom('READ', '', [], 'manga,hentai'), { allOf: [
    { anyOf: [{ libraryId: { operator: 'is', value: 'manga' } }, { libraryId: { operator: 'is', value: 'hentai' } }] },
    { readStatus: { operator: 'is', value: 'READ' } },
  ] });
  assert.equal(conditionFrom('', '', [], ''), undefined, 'every library is no condition');
});

test('Save as list keeps the libraries on screen, the defaults included, and Edit filters opens them again', () => {
  // The plain Library with two libraries off by default: the list holds the three on screen, not "every library".
  const plain = queryOfParams(new URLSearchParams('sort=az'), { sort: 'az', lib: librarySelection(null, LIBS) });
  assert.deepEqual(plain, { v: 1, lib: 'lib,manga,webtoons', sort: 'az' });
  // Every library on purpose is a list with no library, and its Edit filters says * so the defaults do not narrow it.
  const all = queryOfParams(new URLSearchParams('lib=*&sort=az'), { sort: 'az', lib: librarySelection('*', LIBS) });
  assert.deepEqual(all, { v: 1, sort: 'az' });
  const href = libraryHref(all);
  assert.match(href, /[?&]lib=\*(&|$)/);
  assert.deepEqual(librarySelection(new URLSearchParams(href.split('?')[1]).get('lib'), LIBS), []);
  // A pick round-trips through the address.
  const picked = queryOfParams(new URLSearchParams('lib=manga%2Chentai&sort=az'));
  assert.equal(picked.lib, 'manga,hentai');
  assert.equal(new URLSearchParams(libraryHref(picked).split('?')[1]).get('lib'), 'manga,hentai');
  // The same libraries in another order are the same shelf, so Update stays off.
  assert.ok(sameQuery({ v: 1, sort: 'az', lib: 'manga,hentai' }, { v: 1, sort: 'az', lib: 'hentai,manga' }));
  assert.ok(!sameQuery({ v: 1, sort: 'az', lib: 'manga' }, { v: 1, sort: 'az', lib: 'manga,hentai' }));
  // Its name names each library.
  const names: Record<string, string> = { manga: 'Manga', hentai: 'Hentai' };
  assert.equal(suggestListName({ v: 1, lib: 'manga,hentai', sort: 'az' }, { lib: (id) => names[id] }), 'Manga · Hentai');
});

const panel = (libSel: string[], onLibs: (ids: string[]) => void = () => {}, defaultsNarrow = false) => {
  const qc = new QueryClient();
  qc.setQueryData(['library', 'sources'], { sources: [], none: 0 });
  qc.setQueryData(['genres-overview'], []);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client: qc },
    createElement(LibraryFilters, { read: '', status: '', genres: [], libSel, onLibs, defaultsNarrow, libs: LIBS, mainSrc: '', anySrc: '', onSet: () => {} })));
};
const pressed = (html: string, attr: string) => new RegExp(`aria-pressed="true"[^>]*${attr}|${attr}[^>]*aria-pressed="true"`).test(html);

test('the Library section ticks every library on the shelf, and All only for every library', () => {
  // Reintroduce the single choice (`on={lib === l.id}`): with the defaults on, no row is ticked.
  const html = panel(['lib', 'manga', 'webtoons'], undefined, true);
  for (const id of ['lib', 'manga', 'webtoons']) assert.ok(pressed(html, `data-library-option="${id}"`), `${id} is not ticked`);
  for (const id of ['hentai', 'pornhwa']) assert.ok(!pressed(html, `data-library-option="${id}"`), `${id} is ticked`);
  assert.ok(!pressed(html, 'data-library-all'), 'All is ticked while two libraries are off');
  assert.match(html, /Some libraries show only once you pick them here\./, 'nothing says the others are a pick away');
  const every = panel([]);
  assert.ok(pressed(every, 'data-library-all'));
  assert.doesNotMatch(every, /Some libraries show only once/);
});

test('the page reads the selection, waits for the defaults, and counts only a pick as a filter', () => {
  const page = code(read('app/library/page.tsx'));
  assert.match(page, /const libSel = useMemo\(\(\) => librarySelection\(libParam, libs\), \[libParam, libs\]\);/);
  // The grid must not ask for every library while the defaults are unknown: the hidden ones would flash on screen.
  assert.match(page, /const libsReady = libsKnown \|\| libraryFiltered\(libParam\) \|\| libParam === ALL_LIBRARIES;/);
  assert.match(page, /const libsKnown = allLibs !== undefined \|\| librariesFailed;/);
  assert.match(page, /enabled: view === 'series' && libsReady(?: && !onDevice)?,/);
  assert.match(page, /\(libraryFiltered\(libParam\) \? libSel\.length : 0\)/, 'a pick is not in the Filters badge');
  assert.match(page, /conditionFrom\(read, status, genres, lib, src, anysrc, author\)/);
  assert.match(page, /queryKey: \['library', active\.key, dir, read, status, genres\.join\(','\), lib,/, 'the selection is not in the query key');
  assert.match(page, /queryOfParams\(params, \{ sort: active\.key, dir, lib: libSel \}\)/, 'Save as list does not hold the libraries on screen');
  assert.equal((page.match(/libSel=\{libSel\} onLibs=\{setLibs\}/g) ?? []).length, 2, 'the sidebar and the sheet both pick several');
  // The admin's promise is what the page does.
  const admin = read('app/admin/page.tsx');
  assert.match(admin, /tr\('When on, the Library starts with this library selected\. When off, its series show only once someone picks it, or All, in the Library filter, where several libraries can be picked at once\.'\)/);
});
