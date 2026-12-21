// Review #9 (2026-12-21): on a phone the series page showed no chapter on its first two screens, and the row's keys cut its title to
// "Ch. 22 · (1r0…". Read from source, as the layout tests are: the phone's row leaves the versions and save keys to its ⋯ menu, the
// chapter bar keeps Oldest, Ch. #, Filter and Select with the rest under its own ⋯, and the hero is shorter under `sm`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

const ROOT = join(__dirname, '..');
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const page = walk(join(ROOT, 'app/series')).filter((f) => /\.tsx?$/.test(f)).map((f) => readFileSync(f, 'utf8')).join('\n');

test('a phone row leaves its versions and save keys to the row menu', () => {
  assert.match(page, /data-copies-toggle[\s\S]{0,600}max-sm:hidden/, 'the versions key still shows on a phone');
  assert.match(page, /hook: 'row-versions'/, 'the row menu has no versions entry for a phone');
  assert.match(page, /hook: 'row-save'/, 'the row menu has no Save offline for a phone');
});

test('the chapter bar on a phone: the list actions move under its own ⋯', () => {
  assert.match(page, /data-chapter-toolbar-more/);
  assert.match(page, /onClick=\{markAllRead\} className="btn-key max-sm:hidden"/);
});

test('the phone hero is shorter than a whole screen', () => {
  assert.match(page, /data-series-hero[^>]*max-sm:h-\[min\(108vw,56svh\)\]/);
});
