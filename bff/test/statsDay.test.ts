// A Reading studio heatmap day (GET /api/stats/day; the fork's 909f5def, lost in the 10-16 squash, restored 2026-12-14 --
// FORK-LOSS-AUDIT row 7): the chapters read that day, under their series, and the counts the sheet says.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { statsDay, type StatsDayRow } from '../src/lib/statsDay';

const row = (series: string, book: string, completed: boolean, at: string, pages = 10): StatsDayRow => ({
  series_id: series, series_title: `T ${series}`, book_id: book, book_title: '', number: Number(book.slice(1)),
  completed, pages, first_at: at, last_at: at,
});

test('a day groups its chapters under their series, first touched first, and counts each finished chapter once', () => {
  const d = statsDay('2026-12-01', [
    row('a', 'b1', true, '2026-12-01T08:00:00Z'),
    row('b', 'b7', false, '2026-12-01T09:00:00Z', 3),
    row('a', 'b2', true, '2026-12-01T10:00:00Z'),
  ]);
  assert.equal(d.date, '2026-12-01');
  assert.equal(d.chaptersCompleted, 2);
  assert.equal(d.chaptersTouched, 3);
  assert.deepEqual(d.series.map((s) => s.seriesId), ['a', 'b']);
  assert.deepEqual(d.series[0].chapters.map((c) => c.bookId), ['b1', 'b2']);
  assert.equal(d.series[0].firstAt, '2026-12-01T08:00:00Z');
  assert.deepEqual(d.series[1].chapters[0], { bookId: 'b7', title: '', number: 7, completed: false, page: 3, firstAt: '2026-12-01T09:00:00Z', lastAt: '2026-12-01T09:00:00Z' });
  assert.deepEqual(statsDay('2026-12-02', []), { date: '2026-12-02', chaptersCompleted: 0, chaptersTouched: 0, series: [] });
});

test('the route reads one UTC day of the caller\'s own reading, through the visibility rule', () => {
  const src = readFileSync(join(__dirname, '..', 'src', 'routes', 'personal.ts'), 'utf8');
  const route = src.slice(src.indexOf("app.get('/api/stats/day'"), src.indexOf("app.get('/api/stats/insights'"));
  assert.ok(route.length > 100, 'GET /api/stats/day is gone');
  assert.match(route, /WHERE e\.user_id = \$\{uid\}/, 'another member\'s reading shows');
  assert.match(route, /\(e\.created_at AT TIME ZONE 'UTC'\)::date = \$\{day\}::date/, 'not the UTC day the heatmap draws');
  assert.match(route, /JOIN lib_series s ON s\.id = e\.series_id AND \$\{browsable\('s', dctx, dp\)\}/, 'a hidden series shows');
  assert.match(route, /AND NOT \$\{noticeBook\('b\.id'\)\}/);
  assert.match(route, /GROUP BY e\.series_id, s\.title, o\.title, e\.book_id, b\.title, b\.number/, 'a chapter read twice is two rows');
  assert.match(route, /return reply\.code\(400\)\.send\(\{ error: 'bad_date' \}\)/);
});
