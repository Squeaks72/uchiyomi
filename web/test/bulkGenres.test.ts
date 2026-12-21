// Library bulk "Edit genres" (fork 2129f964, 2026-10-08; lost in the 10-29 squash onto v0.101.0 when upstream's library
// page replaced the fork's selection menu, and the component deleted as unused 11-23; FORK-LOSS-AUDIT row 1, restored
// 2026-12-14). Pins the row in the select bar's More sheet, the dialog's request, and the summary it ends with.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bulkGenresSummary } from '../components/BulkGenres';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

test('the bulk genre edit says how many changed and how many were gone', () => {
  assert.equal(bulkGenresSummary({ applied: 1, skipped: 0 }), '1 series updated');
  assert.equal(bulkGenresSummary({ applied: 3, skipped: 0 }), '3 series updated');
  assert.equal(bulkGenresSummary({ applied: 2, skipped: 1 }), '2 series updated · 1 series is no longer in the library');
  assert.equal(bulkGenresSummary({ applied: 0, skipped: 2 }), '0 series updated · 2 series are no longer in the library');
});

test('an admin can edit the genres of a Library selection from More', () => {
  const page = read('app/library/page.tsx');
  const sheet = page.slice(page.indexOf('{isAdmin && (\n              <>'), page.indexOf("{tr('Remove from library')}"));
  assert.match(sheet, /setMore\(false\); setEditingGenres\(true\); \}\} data-genres-selected/, 'Edit genres is not a row of the admin\'s More sheet');
  assert.match(sheet, /\{tr\('Edit genres'\)\}/);
  assert.match(page, /\{editingGenres && <BulkGenresModal seriesIds=\{\[\.\.\.picked\]\}/, 'the dialog does not get the selection');
  assert.match(page, /queryKey: \['genre-names'\] \}\); settle\(\);/, 'a done edit does not refresh the genre suggestions and leave select mode');

  const dialog = read('components/BulkGenres.tsx');
  assert.match(dialog, /api<BulkGenresResult>\('\/api\/admin\/series\/bulk\/genres', \{ json: \{ seriesIds, add, remove \} \}\)/);
  assert.match(dialog, /disabled=\{busy \|\| \(!add\.length && !remove\.length\)\}/, 'Apply is open with nothing to change (the server answers 400)');

  // The route the dialog calls is still there and still the admin's: the fork's admin routes (routes/adminSeriesTools.ts)
  // are a child of adminRoutes, behind its admin hooks.
  const tools = read('../bff/src/routes/adminSeriesTools.ts');
  assert.match(tools, /app\.post\('\/api\/admin\/series\/bulk\/genres'/);
  assert.match(read('../bff/src/routes/admin.ts'), /await app\.register\(adminSeriesToolRoutes\);/);
});
