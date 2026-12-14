// The page grid's skip key on a touch screen (the fork's mobile audit; lost in the 10-29 squash onto v0.101.0, restored
// 2026-12-14 -- FORK-LOSS-AUDIT row 9): a full-width row under the thumbnail, not a 24 px dot on its corner that a finger
// aiming for the page hits instead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SKIP_KEY_PLACE } from '../components/PageGrid';

test('the page grid skip key leaves the thumbnail on touch', () => {
  const cls = SKIP_KEY_PLACE.split(/\s+/);
  for (const c of ['absolute', 'end-1', 'top-1', 'h-6', 'w-6']) assert.ok(cls.includes(c), `a mouse lost the corner key (${c})`);
  for (const c of ['pointer-coarse:static', 'pointer-coarse:h-9', 'pointer-coarse:w-full', 'pointer-coarse:border-t']) {
    assert.ok(cls.includes(c), `on touch the key is back on the thumbnail (${c} missing)`);
  }
  const src = readFileSync(join(__dirname, '..', 'components', 'PageGrid.tsx'), 'utf8');
  assert.match(src, /hover:bg-black\/85 hover:text-white \$\{SKIP_KEY_PLACE\}`\}/, 'the skip key does not use its placement');
  // The number stays on the picture: it is in the picture's own box, not at the bottom of the whole tile (the touch row).
  assert.match(src, /<span className="relative block">\s*<Thumb src=\{p\.src\} n=\{p\.number\} \/>/);
});
