import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { limitParts } from '../lib/contentRatings';
import { isBlocked } from '../lib/sourcesPanel';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const code = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');

test('limits are said in seconds and gigabytes, never milliseconds or bytes', () => {
  assert.deepEqual(limitParts({ value: 8000, unit: 'ms' }), { kind: 's', n: '8' });
  assert.deepEqual(limitParts({ value: 1500, unit: 'ms' }), { kind: 's', n: '1.5' });
  assert.deepEqual(limitParts({ value: 5 * 2 ** 30, unit: 'bytes' }), { kind: 'gb', n: '5' });
  assert.deepEqual(limitParts({ value: 4, unit: 'count' }), { kind: 'plain', n: '4' });
  assert.deepEqual(limitParts({ value: 14, unit: 'files' }), { kind: 'plain', n: '14' });
});

test('a source is blocked when it is cooling or its state says so', () => {
  assert.equal(isBlocked({ standing: 'cooling', state: 'ok' } as never), true);
  assert.equal(isBlocked({ standing: 'ok', state: 'blocked' } as never), true);
  assert.equal(isBlocked({ standing: 'ok', state: 'ok' } as never), false);
});

test('Admin Settings mounts the 18+ filter, and the Downloads & politeness section is mounted', () => {
  const settings = code(read('components/AdminSettings.tsx'));
  assert.match(settings, /<AdultFilterSection [^\n]*\/>/, 'the 18+ filter is not mounted');
  assert.match(settings, /<PolitenessRow \/>/, 'Downloads & politeness is not mounted');
});

test('Downloads & politeness shows the limits read-only, in plain words, and sends a blocked source to its sheet', () => {
  const src = code(read('components/PolitenessSettings.tsx'));
  const section = src.slice(src.indexOf('export function PolitenessRow('));
  assert.match(section, /api<\{ limits: Limit\[\]; note: string \}>\('\/api\/admin\/limits'\)/);
  // Unblock lives on the source's sheet (2026-12-02): each blocked source here links there, and there is no second Unblock.
  assert.match(section, /href=\{`\/admin\/\?tab=Sources&source=\$\{encodeURIComponent\(x\.id\)\}`\}/, 'a blocked source does not open its sheet');
  assert.doesNotMatch(section, /\/unblock`/, 'a second Unblock is back');
  // Each variable has a human label, its name as secondary text; Backups to keep is a Maintenance setting, not listed.
  assert.match(src, /SUWAYOMI_PAGE_CONCURRENCY: \(\) => tr\('Pages fetched at once'\)/);
  assert.match(section, /data-limit-env>\{l\.key\}</);
  assert.match(src, /const NOT_HERE = new Set\(\['BACKUP_KEEP'\]\);/, 'BACKUP_KEEP is listed beside the setting that wins');
  assert.match(section, /tr\('No sources are blocked right now\.'\)/);
  assert.doesNotMatch(section, /<input|<NumberRow|<SwitchRow/, 'a read-only list grew a control for a variable the server reads at boot');
});
