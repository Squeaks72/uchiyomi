// The Reading studio heatmap: a tap on a day opens everything read that day (the fork's 909f5def; lost in the 10-16 squash
// when the Studio was rebuilt from #249, restored 2026-12-14 -- FORK-LOSS-AUDIT row 7). The fork's other half, a count on
// every block, stays out: #249's rebuild dropped it on purpose (test/insights.test.ts) and the owner chose that (2026-12-14).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dayChapterText } from '../components/ProfileYou';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

test('the heatmap makes each day a button only when asked', () => {
  const src = read('components/charts/Heatmap.tsx');
  assert.match(src, /role=\{onPick \? 'group' : 'img'\}/, 'a chart of buttons still says it is one image');
  assert.match(src, /role: 'button', tabIndex: 0,/);
  assert.match(src, /onClick: \(\) => onPick\(day\),/);
  assert.match(src, /if \(e\.key === 'Enter' \|\| e\.key === ' '\) \{ e\.preventDefault\(\); onPick\(day\); \}/, 'a keyboard cannot open a day');
});

test('in the Reading studio a picked day opens its sheet from /api/stats/day', () => {
  const src = read('components/ProfileYou.tsx');
  assert.match(src, /<Heatmap values=\{counts\} start=\{series\[0\]\.day\} onPick=\{setPicked\} \/>/, 'the window heatmap');
  assert.match(src, /<Heatmap values=\{counts\} start=\{series\[0\]\.day\} scroll onPick=\{setPicked\} \/>/, 'All time');
  assert.match(src, /\{picked && <DaySheet day=\{picked\} onClose=\{\(\) => setPicked\(null\)\} \/>\}/);
  assert.match(src, /api<DayPayload>\(`\/api\/stats\/day\?date=\$\{encodeURIComponent\(day\)\}`\)/);
  // The route is the bff's (routes/personal.ts, bff test/statsDay.test.ts).
  assert.match(read('../bff/src/routes/personal.ts'), /app\.get\('\/api\/stats\/day'/);

  const c = { bookId: 'b', title: '', number: 12, completed: false, page: 4, firstAt: '', lastAt: '' };
  assert.deepEqual(dayChapterText(c), { name: 'Chapter 12', state: 'Page 5' }, 'the page is 0-based on the wire');
  assert.deepEqual(dayChapterText({ ...c, title: 'The duel', completed: true }), { name: 'The duel', state: 'Finished' });
  assert.equal(dayChapterText({ ...c, number: null }).name, '');
});
