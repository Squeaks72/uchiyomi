// Reading orders (fork, review 2026-12-21 #14): the table side. What an order is and how an entry finds its chapter is
// lib/readingOrderCore.ts; the routes are routes/readingOrder.ts.
//
// Matching sees what the list's OWNER may list (so neither an import's counts nor the list's series ever name a series in
// someone else's private library), and only the owner's requests match; what each VIEWER of a shared list is shown is
// decided again at read time, per viewer, like every list -- a held chapter they may not open reads as not held.
import { q, tx } from './db';
import { Params, SYSTEM_CTX, browsable, visible, type ViewCtx } from './visibility';
import { matchOrder, shortNames, titleYear, type HeldBook, type HeldIssue, type HeldRun, type Match, type OrderEntry } from './readingOrderCore';

export * from './readingOrderCore';

/** An unmatched entry is matched again on a read at most this often: the library gains issues over time. */
const REMATCH_MS = 10 * 60_000;

interface Row {
  position: number; series_name: string; number: string; volume: string | null; year: number | null; ext_ids: OrderEntry['ids'];
  matched_series: string | null; matched_book: string | null; matched_at: Date | null;
}
const entryOf = (r: Row): OrderEntry => ({ seriesName: r.series_name, number: r.number, volume: r.volume, year: r.year, ids: r.ext_ids ?? null });

/** Every held series under every name it goes by, and the followed runs' ids and start years. */
async function heldRuns(ctx: ViewCtx): Promise<HeldRun[]> {
  const p = new Params();
  const rows = await q<{ id: string; title: string; own: string | null; names: string[] | null; run_year: number | null; metron_id: number | null; cv_id: number | null; other: string[] | null }>(
    `SELECT s.id, s.title, NULLIF(btrim(o.title), '') AS own, cs.names, cs.run_year, cs.metron_id, cs.cv_id,
            ARRAY_REMOVE(ARRAY[ot.english, ot.romaji] || COALESCE((SELECT array_agg(a.title) FROM series_alt_titles a
                                                                    WHERE a.series_id = s.id AND a.removed_at IS NULL), '{}'), NULL) AS other
       FROM lib_series s
       LEFT JOIN series_overrides o ON o.series_id = s.id
       LEFT JOIN comic_series cs ON cs.series_id = s.id
       LEFT JOIN series_other_titles ot ON ot.series_id = s.id
      WHERE ${browsable('s', ctx, p)}`, p.values as any[]);
  return rows.map((r) => {
    const title = r.own ?? r.title;
    const names = [title, r.title, ...(r.names ?? []), ...(r.other ?? [])].filter(Boolean);
    return {
      id: r.id,
      names,
      shortNames: shortNames(names),
      year: r.run_year ?? titleYear(title) ?? titleYear(r.title),
      metronId: r.metron_id, cvId: r.cv_id,
    };
  });
}

async function heldIssues(): Promise<HeldIssue[]> {
  return (await q<{ series_id: string; number: string; metron_id: number | null; cv_id: number | null; book_id: string | null }>(
    `SELECT i.series_id, i.number, i.metron_id, i.cv_id, b.id AS book_id
       FROM comic_issues i LEFT JOIN lib_books b ON b.id = i.book_id AND b.pruned_at IS NULL`).catch(() => []))
    .map((r) => ({ seriesId: r.series_id, number: r.number, metronId: r.metron_id, cvId: r.cv_id, bookId: r.book_id }));
}

async function heldBooks(seriesIds: string[]): Promise<HeldBook[]> {
  if (!seriesIds.length) return [];
  return (await q<{ id: string; series_id: string; number: number }>(
    `SELECT id, series_id, number FROM lib_books WHERE series_id = ANY($1) AND pruned_at IS NULL ORDER BY series_id, number, id`,
    [seriesIds])).map((r) => ({ id: r.id, seriesId: r.series_id, number: Number(r.number) }));
}

/** matchOrder against the library as it is now: runs first, then the chapters of the runs it found. */
export async function matchEntries(entries: readonly OrderEntry[], ctx: ViewCtx): Promise<Match[]> {
  if (!entries.length) return [];
  // heldRuns is already only what this ctx may list (the shared predicate), so the issues follow its runs.
  const [runs, issuesAll] = await Promise.all([heldRuns(ctx), heldIssues()]);
  const shown = new Set(runs.map((r) => r.id));
  const issues = issuesAll.filter((i) => shown.has(i.seriesId));
  const first = matchOrder(entries, runs, issues, []);
  const ids = [...new Set(first.flatMap((m) => (m.seriesId ? [m.seriesId] : [])))];
  return matchOrder(entries, runs, issues, await heldBooks(ids));
}

/**
 * Append entries to a list's order (after the last one) and match them. Their series join the list's collection_items, so
 * the list's card and shelf show them. Returns how many were added and how many found their chapter.
 */
export async function appendEntries(listId: string, entries: readonly OrderEntry[], ctx: ViewCtx, known?: readonly Match[]): Promise<{ added: number; held: number }> {
  if (!entries.length) return { added: 0, held: 0 };
  const m = known && known.length === entries.length ? known : await matchEntries(entries, ctx);
  await tx(async (qq) => {
    await qq(
      `INSERT INTO collection_order (collection_id, position, series_name, number, volume, year, ext_ids, matched_series, matched_book, matched_at)
       SELECT $1, COALESCE((SELECT max(position) + 1 FROM collection_order WHERE collection_id = $1), 0) + t.ord - 1,
              t.name, t.num, t.vol, t.yr, t.ids::jsonb, t.ms, t.mb, now()
         FROM unnest($2::text[], $3::text[], $4::text[], $5::int[], $6::text[], $7::text[], $8::text[])
              WITH ORDINALITY AS t(name, num, vol, yr, ids, ms, mb, ord)`,
      [listId, entries.map((e) => e.seriesName), entries.map((e) => e.number), entries.map((e) => e.volume),
        entries.map((e) => e.year), entries.map((e) => (e.ids ? JSON.stringify(e.ids) : null)),
        m.map((x) => x.seriesId), m.map((x) => x.bookId)]);
    await addSeries(qq, listId, m);
  });
  return { added: entries.length, held: m.filter((x) => x.bookId).length };
}

async function addSeries(qq: <R = any>(text: string, params?: any[]) => Promise<R[]>, listId: string, m: readonly Match[]): Promise<void> {
  const ids = [...new Set(m.flatMap((x) => (x.seriesId ? [x.seriesId] : [])))];
  if (!ids.length) return;
  await qq(
    `INSERT INTO collection_items (collection_id, series_id, position)
     SELECT $1, t.s, COALESCE((SELECT max(position) + 1 FROM collection_items WHERE collection_id = $1), 0) + t.ord - 1
       FROM unnest($2::text[]) WITH ORDINALITY AS t(s, ord)
     ON CONFLICT DO NOTHING`, [listId, ids]);
}

/**
 * Match again the entries of a list whose chapter is not held: never matched, or matched to a chapter the library no longer
 * has (removed, its series forgotten or merged away). A held match is kept: it may be one a person picked by hand.
 */
export async function rematch(listId: string, ctx: ViewCtx): Promise<{ held: number; total: number }> {
  // "Still held" is the library's fact, not a viewer's: the system's predicate (a series not deleted or merged away).
  const p = new Params();
  const list = p.add(listId);
  const rows = await q<Row>(
    `SELECT c.* FROM collection_order c
      WHERE c.collection_id = ${list}
        AND NOT EXISTS (SELECT 1 FROM lib_books b JOIN lib_series s ON s.id = b.series_id AND ${visible('s', SYSTEM_CTX, p)}
                         WHERE b.id = c.matched_book AND b.pruned_at IS NULL)
      ORDER BY c.position`, p.values as any[]);
  if (rows.length) {
    const m = await matchEntries(rows.map(entryOf), ctx);
    await tx(async (qq) => {
      await qq(
        `UPDATE collection_order c SET matched_series = t.ms, matched_book = t.mb, matched_at = now()
           FROM unnest($2::int[], $3::text[], $4::text[]) AS t(pos, ms, mb)
          WHERE c.collection_id = $1 AND c.position = t.pos`,
        [listId, rows.map((r) => r.position), m.map((x) => x.seriesId), m.map((x) => x.bookId)]);
      await addSeries(qq, listId, m);
    });
  }
  const c = await q<{ held: number; total: number }>(
    `SELECT count(*) FILTER (WHERE matched_book IS NOT NULL)::int AS held, count(*)::int AS total FROM collection_order WHERE collection_id = $1`, [listId]);
  return c[0] ?? { held: 0, total: 0 };
}

/** One entry as a viewer is shown it. `bookId`/`seriesId` only when they may open it; `read` their own reading. */
export interface ShownEntry {
  position: number;
  seriesName: string;
  number: string;
  volume: string | null;
  year: number | null;
  seriesId: string | null;
  seriesTitle: string | null;
  bookId: string | null;
  bookTitle: string | null;
  read: boolean;
  /** Started, not finished: the page they are on. */
  page: number | null;
}
export interface OrderView {
  entries: ShownEntry[];
  total: number;
  held: number;
  read: number;
  /** The first held entry this viewer has not finished: where Continue goes. */
  next: ShownEntry | null;
}

/** Whether a list has an order at all (one cheap probe for GET /api/collections/:id). */
export async function orderCount(listId: string): Promise<number> {
  return (await q<{ n: number }>('SELECT count(*)::int AS n FROM collection_order WHERE collection_id = $1', [listId]).catch(() => []))[0]?.n ?? 0;
}

/**
 * A list's order as this viewer is shown it. When the owner reads it, unmatched entries are matched again first if the last
 * try is stale (the library gains issues); another reader sees the matches as the owner last left them.
 */
export async function orderFor(listId: string, ctx: ViewCtx, owner: boolean): Promise<OrderView> {
  const stale = !owner ? [] : await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM collection_order WHERE collection_id = $1 AND matched_book IS NULL
        AND (matched_at IS NULL OR matched_at < now() - ($2 || ' milliseconds')::interval)`, [listId, String(REMATCH_MS)]);
  if ((stale[0]?.n ?? 0) > 0) await rematch(listId, ctx).catch(() => undefined);
  // The series joins only when THIS viewer may list it (the shared predicate): one they may not reads as not held.
  const p = new Params();
  const list = p.add(listId);
  const rows = await q<Row & { book_series: string | null; book_title: string | null; series_title: string | null; s_ok: boolean }>(
    `SELECT c.*, b.series_id AS book_series, NULLIF(btrim(b.chapter_name), '') AS book_title,
            COALESCE(NULLIF(btrim(o.title), ''), s.title) AS series_title, (s.id IS NOT NULL) AS s_ok
       FROM collection_order c
       LEFT JOIN lib_books b ON b.id = c.matched_book AND b.pruned_at IS NULL
       LEFT JOIN lib_series s ON s.id = COALESCE(b.series_id, c.matched_series) AND ${browsable('s', ctx, p)}
       LEFT JOIN series_overrides o ON o.series_id = s.id
      WHERE c.collection_id = ${list} ORDER BY c.position`, p.values as any[]);
  const shown = new Set(rows.flatMap((r) => (r.s_ok ? [r.book_series ?? r.matched_series!] : [])));
  const bookIds = rows.flatMap((r) => (r.book_series && shown.has(r.book_series) ? [r.matched_book!] : []));
  const progress = new Map<string, { page: number; completed: boolean }>();
  if (ctx.userId && bookIds.length) {
    for (const p of await q<{ book_id: string; page: number; completed: boolean }>(
      'SELECT book_id, page, completed FROM read_progress WHERE user_id = $1 AND book_id = ANY($2)', [ctx.userId, bookIds])) progress.set(p.book_id, p);
  }
  const entries: ShownEntry[] = rows.map((r) => {
    const sid = r.s_ok ? (r.book_series ?? r.matched_series) : null;
    const mayOpen = !!sid && shown.has(sid);
    const bookId = mayOpen && r.book_series ? r.matched_book : null;
    const p = bookId ? progress.get(bookId) : undefined;
    return {
      position: r.position, seriesName: r.series_name, number: r.number, volume: r.volume, year: r.year,
      seriesId: mayOpen ? sid : null, seriesTitle: mayOpen ? r.series_title : null,
      bookId, bookTitle: bookId ? r.book_title : null,
      read: !!p?.completed, page: p && !p.completed && p.page > 0 ? p.page : null,
    };
  });
  const held = entries.filter((e) => e.bookId).length;
  const read = entries.filter((e) => e.read).length;
  return { entries, total: entries.length, held, read, next: entries.find((e) => e.bookId && !e.read) ?? null };
}

/** The entries of a list, as the file carries them (for the .cbl export). */
export async function orderEntries(listId: string): Promise<OrderEntry[]> {
  return (await q<Row>('SELECT * FROM collection_order WHERE collection_id = $1 ORDER BY position', [listId])).map(entryOf);
}

/** Drop entries by position and close the gaps, keeping the order. */
export async function removeEntries(listId: string, positions: readonly number[]): Promise<number> {
  if (!positions.length) return 0;
  return tx(async (qq) => {
    const gone = await qq('DELETE FROM collection_order WHERE collection_id = $1 AND position = ANY($2::int[]) RETURNING 1', [listId, positions]);
    await renumber(qq, listId);
    return gone.length;
  });
}

/** Put the entries in this order (every current position once); anything not named keeps its place after them. */
export async function reorder(listId: string, positions: readonly number[]): Promise<boolean> {
  return tx(async (qq) => {
    const have = (await qq<{ position: number }>('SELECT position FROM collection_order WHERE collection_id = $1 ORDER BY position FOR UPDATE', [listId])).map((r) => r.position);
    const named = positions.filter((p, i) => have.includes(p) && positions.indexOf(p) === i);
    const order = [...named, ...have.filter((p) => !named.includes(p))];
    // Two steps through negative positions: the key is (list, position), and a swap would collide on the way.
    await qq(
      `UPDATE collection_order c SET position = -1 - t.ord FROM unnest($2::int[]) WITH ORDINALITY AS t(pos, ord)
        WHERE c.collection_id = $1 AND c.position = t.pos`, [listId, order]);
    await qq('UPDATE collection_order SET position = -1 - position WHERE collection_id = $1 AND position < 0', [listId]);
    await renumber(qq, listId);
    return true;
  });
}

async function renumber(qq: <R = any>(text: string, params?: any[]) => Promise<R[]>, listId: string): Promise<void> {
  await qq(
    `UPDATE collection_order c SET position = -1 - t.rn
       FROM (SELECT position, row_number() OVER (ORDER BY position) - 1 AS rn FROM collection_order WHERE collection_id = $1) t
      WHERE c.collection_id = $1 AND c.position = t.position`, [listId]);
  await qq('UPDATE collection_order SET position = -1 - position WHERE collection_id = $1 AND position < 0', [listId]);
}

/**
 * Entries for chapters picked in the app (a manga list: "chapters 1-40 of A, then 12-20 of B"): the held books with their
 * series' title and number, in the order given. Only books the viewer may open.
 */
export async function entriesForBooks(bookIds: readonly string[], ctx: ViewCtx): Promise<{ entries: OrderEntry[]; matches: Match[] }> {
  const ids = [...new Set(bookIds)].slice(0, 2000);
  if (!ids.length) return { entries: [], matches: [] };
  const p = new Params();
  const rows = await q<{ id: string; series_id: string; number: number; title: string }>(
    `SELECT b.id, b.series_id, b.number, COALESCE(NULLIF(btrim(o.title), ''), s.title) AS title
       FROM lib_books b JOIN lib_series s ON s.id = b.series_id AND ${browsable('s', ctx, p)}
       LEFT JOIN series_overrides o ON o.series_id = s.id
      WHERE b.id = ANY(${p.add(ids)}) AND b.pruned_at IS NULL`, p.values as any[]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const entries: OrderEntry[] = [];
  const matches: Match[] = [];
  for (const id of ids) {
    const r = byId.get(id);
    if (!r) continue;
    const year = titleYear(r.title);
    entries.push({ seriesName: r.title, number: numText(Number(r.number)), volume: year ? String(year) : null, year: null, ids: null });
    matches.push({ seriesId: r.series_id, bookId: r.id });
  }
  return { entries, matches };
}
const numText = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000));

/** Where one chapter stands in a reading order this viewer may read, and what comes after it there. */
export interface OrderStep {
  listId: string;
  listName: string;
  /** 0-based place of the chapter in the order, and how long the order is. */
  position: number;
  total: number;
  /** The next entry after it that this viewer may open (held, in a series they may list); null when none is left. */
  next: { position: number; bookId: string; seriesId: string; seriesTitle: string; number: string; bookTitle: string | null; read: boolean } | null;
  /** Entries passed over between the two because the library does not hold them (or this viewer may not open them). */
  skipped: number;
}

/**
 * The reading orders a chapter is in (lists the viewer owns, and shared ones), each with the next entry this viewer may
 * open -- the reader's "Next in reading order" at a chapter's end. Matches are read as the owner last left them, like
 * orderFor; the chapter itself must be one this viewer may open, or nothing is said about it.
 */
export async function ordersAfter(bookId: string, ctx: ViewCtx): Promise<OrderStep[]> {
  if (!ctx.userId) return [];
  const p = new Params();
  const book = p.add(bookId);
  const uid = p.add(ctx.userId);
  const rows = await q<{
    list_id: string; list_name: string; position: number; total: number;
    next_pos: number | null; next_book: string | null; next_series: string | null; next_title: string | null; next_number: string | null;
    next_name: string | null; next_read: boolean | null;
  }>(
    `WITH here AS (
       SELECT DISTINCT ON (c.collection_id) c.collection_id, c.position, l.name
         FROM collection_order c
         JOIN collections l ON l.id = c.collection_id AND (l.user_id = ${uid}::uuid OR l.shared)
         JOIN lib_books hb ON hb.id = c.matched_book AND hb.pruned_at IS NULL
         JOIN lib_series hs ON hs.id = hb.series_id AND ${browsable('hs', ctx, p)}
        WHERE c.matched_book = ${book}
        ORDER BY c.collection_id, c.position)
     SELECT h.collection_id AS list_id, h.name AS list_name, h.position,
            (SELECT count(*)::int FROM collection_order t WHERE t.collection_id = h.collection_id) AS total,
            n.position AS next_pos, n.book_id AS next_book, n.series_id AS next_series, n.series_title AS next_title,
            n.number AS next_number, n.chapter_name AS next_name, n.read AS next_read
       FROM here h
       LEFT JOIN LATERAL (
         SELECT c2.position, b2.id AS book_id, s2.id AS series_id, COALESCE(NULLIF(btrim(o2.title), ''), s2.title) AS series_title,
                c2.number, NULLIF(btrim(b2.chapter_name), '') AS chapter_name,
                COALESCE((SELECT rp.completed FROM read_progress rp WHERE rp.user_id = ${uid}::uuid AND rp.book_id = b2.id LIMIT 1), false) AS read
           FROM collection_order c2
           JOIN lib_books b2 ON b2.id = c2.matched_book AND b2.pruned_at IS NULL
           JOIN lib_series s2 ON s2.id = b2.series_id AND ${browsable('s2', ctx, p)}
           LEFT JOIN series_overrides o2 ON o2.series_id = s2.id
          WHERE c2.collection_id = h.collection_id AND c2.position > h.position
          ORDER BY c2.position LIMIT 1) n ON true
      ORDER BY h.name, h.collection_id`, p.values as any[]);
  return rows.map((r) => ({
    listId: r.list_id, listName: r.list_name, position: r.position, total: r.total,
    next: r.next_book && r.next_series && r.next_pos != null ? {
      position: r.next_pos, bookId: r.next_book, seriesId: r.next_series, seriesTitle: r.next_title ?? '',
      number: r.next_number ?? '', bookTitle: r.next_name, read: !!r.next_read,
    } : null,
    skipped: r.next_pos != null ? r.next_pos - r.position - 1 : r.total - r.position - 1,
  }));
}
