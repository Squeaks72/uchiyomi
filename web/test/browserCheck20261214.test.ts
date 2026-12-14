// Pins from the 2026-12-14 browser check: things a screenshot caught that no test had.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('a Modal renders on <body>, above the sticky desktop top bar, not inside main\'s stacking context', () => {
  const code = read('components/ConfirmDialog.tsx');
  assert.match(code, /import \{ createPortal \} from 'react-dom';/);
  assert.match(code, /return typeof document === 'undefined' \? dialog : createPortal\(dialog, document\.body\);/);
});

test('a series key\'s word fits: "Following" no longer breaks mid-word in the desktop column', () => {
  const code = read('components/SeriesKeys.tsx');
  assert.match(code, /const KEY = '[^']*\bpx-0\.5\b[^']*\btracking-tight\b/);
});

test('search fields with their own clear key hide the browser\'s, so there is one ×', () => {
  for (const p of ['components/SourceTools.tsx', 'app/search/page.tsx']) {
    assert.match(read(p), /\[&::-webkit-search-cancel-button\]:appearance-none/, p);
  }
});
