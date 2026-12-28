// A change to which series may be shown reaches all of Home, its banner included (discussion #542).
//
// Kedryn rated series 18+ one by one: each left every rail at once and stayed in the banner for ten minutes, because the
// banner is a request of its own (['featured']) and the save named ['home'] alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';
import { HOME_KEYS } from '../lib/homeQueries';
import { keysFor } from '../lib/liveUpdates';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

test('HOME_KEYS names every request Home makes for series', () => {
  // Reintroduce by dropping ['hero'] from HOME_KEYS (the fork's banner): it is found on the page and not in the list.
  // 'collection' is the lists', named beside HOME_KEYS where a list can change.
  const page = read('app/page.tsx');
  const asked = [...page.matchAll(/queryKey: \['([a-z-]+)'/g)].map((m) => m[1]).filter((k) => !k.startsWith('collection'));
  assert.ok(asked.includes('home') && asked.includes('hero'), `PREMISE: the page's queries were not found: ${asked}`);
  const named = HOME_KEYS.map((k) => k[0]);
  for (const k of new Set(asked)) assert.ok(named.includes(k), `Home asks for ['${k}'] and HOME_KEYS leaves it out`);
});

test('what hides or moves a series refreshes all of Home', () => {
  // Reintroduce by writing ['home'] back in any of these: that change leaves the series in the banner. The fork's actions
  // name a library change through lib/liveUpdates.ts instead, whose keys must hold every one of Home's.
  for (const kind of ['library', 'settings'] as const) {
    const keys = keysFor({ kind }).map((k) => JSON.stringify(k));
    if (kind === 'settings') { assert.deepEqual(keys, ['[]'], 'a settings change no longer refreshes everything'); continue; }
    for (const k of HOME_KEYS) assert.ok(keys.includes(JSON.stringify(k)), `a library change leaves ${JSON.stringify(k)} stale`);
  }
  for (const [file, near] of [
    ['app/series/page.tsx', '<SeriesEditor key={id}'], ['app/series/page.tsx', 'moveSeriesToLibrary([id]'],
    ['app/series/page.tsx', "{ method: 'DELETE' });\n      for"],
    ['app/library/page.tsx', 'const settle = ()'], ['components/SeriesMenu.tsx', 'const settle = ()'],
    ['components/SeriesPrivacyControls.tsx', "method: 'PUT', json: { isPrivate"], ['components/PrivateLibraryManager.tsx', 'setConfirmation(null);\n      for'],
    ['app/admin/page.tsx', "const refresh = () => { for (const k of [['admin-libraries']"],
  ] as const) {
    const src = read(file);
    const at = src.indexOf(near);
    assert.ok(at > 0, `PREMISE: ${file} has no ${near}`);
    assert.match(src.slice(at, at + 500), /\.\.\.HOME_KEYS|applyChange\(qc, \{ kind: '(?:library|series)'/, `${file} at ${near} refreshes only part of Home`);
  }
});

test('the installed iPhone app keeps its full height where Lenis runs (#544)', () => {
  // Reintroduce by dropping !important: Lenis's rule is outside every layer and later, so it wins and the band is back.
  const css = read('app/globals.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /html\.lenis, html\.lenis body \{ height: auto; \}/, 'PREMISE: Lenis no longer sets the height');
  assert.match(css, /@supports \(-webkit-touch-callout: none\) \{\s*@media \(display-mode: standalone\) \{\s*html, body \{ height: 100vh !important; \}/);
});
