// One Reading studio heatmap day, as GET /api/stats/day answers it (the fork's, 909f5def; restored 2026-12-14): the rows
// the route reads -- one per chapter touched that UTC day, in the order first touched -- grouped by series, first-touched
// series first. Pure, so the shape is unit-tested (test/statsDay.test.ts) without a database.

export interface StatsDayRow {
  series_id: string;
  series_title: string;
  book_id: string;
  book_title: string;
  number: number | null;
  completed: boolean;
  /** The furthest page reached that day (0-based, as reading_events stores it). */
  pages: number;
  first_at: string;
  last_at: string;
}

export interface StatsDayChapter { bookId: string; title: string; number: number | null; completed: boolean; page: number; firstAt: string; lastAt: string }
export interface StatsDaySeries { seriesId: string; title: string; firstAt: string; chapters: StatsDayChapter[] }
export interface StatsDay { date: string; chaptersCompleted: number; chaptersTouched: number; series: StatsDaySeries[] }

export function statsDay(date: string, rows: ReadonlyArray<StatsDayRow>): StatsDay {
  const bySeries = new Map<string, StatsDaySeries>();
  for (const r of rows) {
    let g = bySeries.get(r.series_id);
    if (!g) { g = { seriesId: r.series_id, title: r.series_title, firstAt: r.first_at, chapters: [] }; bySeries.set(r.series_id, g); }
    g.chapters.push({ bookId: r.book_id, title: r.book_title, number: r.number, completed: r.completed, page: r.pages, firstAt: r.first_at, lastAt: r.last_at });
  }
  return {
    date,
    // One row per chapter, so each finished chapter counts once -- the heatmap block's own number.
    chaptersCompleted: rows.filter((r) => r.completed).length,
    chaptersTouched: rows.length,
    series: [...bySeries.values()],
  };
}
