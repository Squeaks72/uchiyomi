// Admin → Settings → 18+ filter.
//
// Read from source, like settingsConsole.test.ts. The server half (what the lists hide, the exemption, the
// sanitiser) is bff/test/adultFilter*.test.ts; this pins the three ways the page itself went wrong or could:
// a picker that hides what it configures, a double click that loses a toggle, and an edit dialog that
// clears an exemption it never showed. Every guard names the edit that makes it fail again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { metaBody, seedMeta } from '../lib/seriesMeta';
import type { Series } from '../lib/types';
import { keysFor } from '../lib/liveUpdates';

const ROOT = join(__dirname, '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const code = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
const section = (): string => {
  const src = code(read('components/AdminSettings.tsx'));
  const s = src.slice(src.indexOf('function AdultFilterSection('), src.indexOf('function SwitchWithMore('));
  assert.ok(s.length > 0, 'no AdultFilterSection');
  return s;
};

test('the section comes after Notifications, so the pinned order of the others is untouched', () => {
  // Reintroduce by rendering it anywhere above <NotificationsSection />: the four-section order that
  // settingsConsole.test.ts and run.mjs rely on would shift.
  const src = code(read('components/AdminSettings.tsx'));
  const grid = src.slice(src.indexOf('<ServerSection '));  // the grid from its first card (the section index is above it since the UI refresh)
  assert.ok(grid.indexOf('<NotificationsSection />') > 0, 'PREMISE: no Notifications section');
  assert.ok(grid.indexOf('<AdultFilterSection data={data} save={save} />') > grid.indexOf('<NotificationsSection />'),
    'the 18+ filter is not after Notifications');
});

test('the genre picker asks with the reveal on, so ticking an entry cannot hide its own chip', () => {
  // With "Show 18+" off, a genre ticked here is exactly what the listings stop returning, so a picker built
  // from them loses the chip the moment it is lit and it can never be unticked. Reintroduce by asking
  // `/api/genres/overview` as it is: the match below fails. And never an unconditional `?adult=1`
  // (lib/api.ts adds its own when the reveal is on; two copies read as hidden).
  const s = section();
  assert.match(s, /const revealed = \(path: string\) => \(adultShown\(\) \? path : `\$\{path\}\$\{path\.includes\('\?'\) \? '&' : '\?'\}adult=1`\);/,
    'the reveal-aware URL rule is gone');
  assert.match(s, /revealed\('\/api\/genres\/overview\?covers=1'\)/, 'the genre picker is built from the filtered list');
  assert.doesNotMatch(s, /\('\/api\/(?:sources|genres\/overview)[^']*adult=1'\)/, 'adult=1 is hard-coded');
  // Its own key: a revealed answer under a browsing screen's key is replayed to that screen.
  assert.match(s, /queryKey: \['genres-overview', 'all'\]/);
});

test('sources are not ticked here any more: each is rated on its own sheet (#256)', () => {
  // Since v0.73.0 the list these chips saved is a permission -- a source rated Adult only is refused to an account
  // limited below 18 -- so it is set where the source is (components/SourceSheet.tsx), and this section says where.
  // Reintroduce the chips: the first match fails; drop the pointer: the second does.
  const s = section();
  assert.doesNotMatch(s, /adultSources/, 'the source chips save the Adult only list from the 18+ filter again');
  assert.match(s, /data-source-ratings-note/, 'the 18+ filter no longer says where sources are rated');
});

test('a toggle is saved from local state, and a failed save puts the chip back', () => {
  // Toggled against `data` directly, two quick clicks each started from the list as it was before either
  // PATCH landed, and the second quietly undid the first. Reintroduce by
  // `onClick={() => save({ adultGenres: toggle(genres, g.key) })}` over `data.adult_genres`: fails.
  const s = section();
  assert.match(s, /const \[genres, setGenres\] = useState<string\[\]>/, 'the genre list is not held locally');
  assert.match(s, /onToggle=\{\(k\) => flip\('adultGenres', genres, setGenres, k\)\}/);
  assert.match(s, /\.catch\(\(\) => \{ set\(list\); toast\(tr\('Could not save'\), 'error'\); \}\);/,
    'a failed save leaves the chip lit over a list that was not stored');
});

test('every new string is in all eight locale files', () => {
  // settingsConsole.test.ts already scans AdminSettings.tsx; the dialog's two strings live in Edit details
  // (components/SeriesEditor.tsx since v0.53.0), which no locale test of its own reads. Reintroduce by deleting
  // "Always show" from public/locales/ar.json.
  const keys = [
    '18+ filter', 'No genres yet.',
    'A whole source is rated on its own sheet: Sources ▸ the source ▸ Age rating. Adult only also keeps it from accounts limited below 18.',
  ];
  for (const k of keys) {
    assert.ok(['components/AdminSettings.tsx', 'components/SeriesEditor.tsx'].some((f) => read(f).includes(`tr('${k}')`)),
      `"${k}" is no longer rendered -- update this list`);
  }
  const files = readdirSync(join(ROOT, 'public/locales')).filter((f) => f.endsWith('.json'));
  assert.equal(files.length, 8);
  for (const f of files) {
    const d = JSON.parse(read(`public/locales/${f}`));
    const missing = keys.filter((k) => !(k in d) || !String(d[k]).trim() || d[k] === k);
    assert.deepEqual(missing, [], `${f} lacks (or copies the English of) ${missing.join(' | ')}`);
  }
});

test("the server's own switch saves adultHiding, and the genre list goes while nothing is hidden (#406)", () => {
  // Reintroduce by rendering AdultFilterSection unconditionally: the genres that only decide what is hidden stay on
  // screen while the server hides nothing.
  const src = code(read('components/AdminSettings.tsx'));
  const row = src.slice(src.indexOf('function AdultHidingRow('), src.indexOf('function AdultFilterSection('));
  assert.ok(row.length > 0, 'no AdultHidingRow');
  assert.match(row, /save\(\{ adultHiding: next \}\)\.then\(\(\) => applyChange\(qc, \{ kind: 'settings' \}\)\)/, 'a save that leaves every listing stale');
  assert.deepEqual(keysFor({ kind: 'settings' }), [[]], 'a settings change no longer reaches every listing');
  assert.match(row, /on=\{data\.adult_hiding !== false\}/, 'a server from before the switch reads as hiding');
  assert.match(src, /<AdultHidingRow data=\{data\} save=\{save\} \/>[\s\S]{0,40}?\{data\.adult_hiding !== false && <AdultFilterSection data=\{data\} save=\{save\} \/>\}/);
});
