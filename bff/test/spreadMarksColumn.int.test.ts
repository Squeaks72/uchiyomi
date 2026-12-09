// spread_marks.pages on an install whose table predates the column (2026-12-02): CREATE TABLE IF NOT EXISTS skips the whole
// statement on such an install, so the column has to be added on its own. Without it every join or split failed with
// 'column "pages" does not exist' (Tim's server, v0.89.0 table). Skipped automatically unless TEST_DATABASE_URL is set.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';

const DSN = process.env.TEST_DATABASE_URL;
if (DSN) {
  process.env.DATABASE_URL = DSN;
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-16-chars';
  process.env.CONFIG_DIR = process.env.CONFIG_DIR || '/tmp/uchiyomi-test-config';
  process.env.LIBRARY_BACKEND = 'owned';
}
const skip = DSN ? false : 'set TEST_DATABASE_URL to run';
let q: any, migrate: any;

before(async () => {
  if (!DSN) return;
  ({ migrate } = await import('../src/lib/migrate'));
  ({ q } = (await import('../src/lib/db')) as any);
  await migrate();
});

test('a spread_marks table without pages gets the column, and old marks their chapter\'s page count', { skip }, async () => {
  const lib = 'lib_smc', s = 's_smc', b = 'b_smc_1';
  await q('DELETE FROM spread_marks WHERE book_id = $1', [b]).catch(() => {});
  await q('DELETE FROM lib_books WHERE id = $1', [b]).catch(() => {});
  await q('DELETE FROM lib_series WHERE id = $1', [s]).catch(() => {});
  await q('DELETE FROM libraries WHERE id = $1', [lib]).catch(() => {});
  await q(`DELETE FROM users WHERE username = 'smc-reader'`).catch(() => {});
  await q(`INSERT INTO libraries (id, name, path) VALUES ($1,'Smc','/smc')`, [lib]);
  await q(`INSERT INTO lib_series (id, source, title, folder, books_count, library_id) VALUES ($1,'T!smc',$1,$1,1,$2)`, [s, lib]);
  await q(`INSERT INTO lib_books (id, series_id, source, file, number, title, root, mtime, pages) VALUES ($1,$2,'T!smc','T!smc/ch1.cbz',1,'Chapter 1','/library',0,24)`, [b, s]);
  const user = (await q(`INSERT INTO users (username, display_name, password_hash, role, auth_kind) VALUES ('smc-reader','smc','x','user','password') RETURNING id`))[0].id;

  // The table as v0.89.0 made it: no pages column.
  await q('ALTER TABLE spread_marks DROP COLUMN pages');
  await q(`INSERT INTO spread_marks (user_id, book_id, page, mark) VALUES ($1, $2, 4, 'join')`, [user, b]);
  await migrate();

  const cols = (await q(`SELECT column_name FROM information_schema.columns WHERE table_name = 'spread_marks'`)).map((r: any) => r.column_name);
  assert.ok(cols.includes('pages'), 'the column is there after the migration');
  const row = (await q('SELECT pages FROM spread_marks WHERE user_id = $1 AND book_id = $2', [user, b]))[0];
  assert.equal(row.pages, 24, 'the old mark takes its chapter\'s page count, so it still applies');

  const { setMark, marksFor } = await import('../src/lib/spreadMarks');
  await setMark(user, b, 10, 'split', 24);
  const marks = await marksFor(user, b, 24);
  assert.equal(marks.get(10), 'split', 'a new mark can be made');
  assert.equal(marks.get(4), 'join', 'and the old one still applies');
});
