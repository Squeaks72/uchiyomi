// Reading orders (fork, review 2026-12-21 #14): a list of chapters or issues in the order to read them, across runs.
//
// A comics event (Civil War, Secret Wars...) is read issue by issue across a dozen runs; a manga list can be the same
// (a crossover, a reading guide, "the arcs worth reading"). Kavita and Komga import such orders as ComicRack .cbl files.
// This is the pure part: reading a .cbl, writing one back, and deciding which held series and chapter each entry is.
// The table and the routes are lib/readingOrder.ts and routes/readingOrder.ts.
import { titleKey } from './onlineMatch';

/** Most entries one list keeps: the longest published orders (Marvel's whole 616) run to a few thousand. */
export const MAX_ENTRIES = 5000;

/** One entry of an order, as a file or a person names it. */
export interface OrderEntry {
  /** The run or series, as the list writes it ("Civil War", "Amazing Spider-Man"). */
  seriesName: string;
  /** The issue or chapter number, as written ("1", "0.5", "1.MU"). */
  number: string;
  /** The run's volume: in a .cbl the year it began ("2006"); otherwise free. */
  volume: string | null;
  /** The issue's cover year. */
  year: number | null;
  /** Ids the file carries for the run and the issue: ComicVine (`cv`) and Metron. */
  ids: { cv?: { series?: number; issue?: number }; metron?: { series?: number; issue?: number } } | null;
}

export interface ParsedOrder { name: string; entries: OrderEntry[]; truncated: boolean }

const decode = (s: string) => s
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const encode = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([A-Za-z_][\w.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? '');
  return out;
}
const posInt = (v: string | undefined): number | undefined => {
  const n = Number(String(v ?? '').trim());
  return Number.isSafeInteger(n) && n > 0 && n <= 2_147_483_647 ? n : undefined;
};

/**
 * A ComicRack reading list (.cbl), tolerantly: `<ReadingList><Name>…</Name><Books><Book Series= Number= Volume= Year=>`
 * with `<Database Name="cv" Series= Issue=/>` (or several under `<Databases>`, Metron's as `Name="metron"`) inside a Book.
 * Null when it is not one. Entries past MAX_ENTRIES are dropped and `truncated` says so.
 */
export function parseCbl(xml: string): ParsedOrder | null {
  if (typeof xml !== 'string' || !/<\s*ReadingList[\s>]/i.test(xml)) return null;
  const body = xml.replace(/<!--[\s\S]*?-->/g, '');
  const books = body.search(/<\s*Books[\s>]/i);
  const head = books >= 0 ? body.slice(0, books) : body;
  const nm = /<\s*Name\s*>([\s\S]*?)<\s*\/\s*Name\s*>/i.exec(head);
  const name = decode((nm?.[1] ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).trim().slice(0, 200) || 'Reading list';
  const entries: OrderEntry[] = [];
  let truncated = false;
  for (const m of body.matchAll(/<\s*Book\b([^>]*?)(\/\s*>|>([\s\S]*?)<\s*\/\s*Book\s*>)/gi)) {
    const a = attrs(m[1]);
    const seriesName = (a.series ?? '').trim().slice(0, 300);
    const number = (a.number ?? '').trim().slice(0, 40);
    if (!seriesName || !number) continue;
    if (entries.length >= MAX_ENTRIES) { truncated = true; break; }
    const ids: NonNullable<OrderEntry['ids']> = {};
    for (const d of (m[3] ?? '').matchAll(/<\s*Database\b([^>]*?)\/?\s*>/gi)) {
      const da = attrs(d[1]);
      const which = /^(cv|comicvine)$/i.test(da.name ?? '') ? 'cv' : /^metron$/i.test(da.name ?? '') ? 'metron' : null;
      if (!which) continue;
      const series = posInt(da.series), issue = posInt(da.issue);
      if (series || issue) ids[which] = { ...(series ? { series } : {}), ...(issue ? { issue } : {}) };
    }
    const vol = (a.volume ?? '').trim().slice(0, 40);
    const year = posInt(a.year);
    entries.push({ seriesName, number, volume: vol || null, year: year && year >= 1800 && year <= 3000 ? year : null, ids: Object.keys(ids).length ? ids : null });
  }
  return { name, entries, truncated };
}

/** An order written back as a .cbl, so it round-trips through Kavita, Komga or ComicRack. */
export function writeCbl(name: string, entries: readonly OrderEntry[]): string {
  const books = entries.map((e) => {
    const at = [`Series="${encode(e.seriesName)}"`, `Number="${encode(e.number)}"`,
      ...(e.volume ? [`Volume="${encode(e.volume)}"`] : []), ...(e.year ? [`Year="${e.year}"`] : [])].join(' ');
    const dbs = (['cv', 'metron'] as const).flatMap((k) => {
      const v = e.ids?.[k];
      if (!v?.series && !v?.issue) return [];
      return [`      <Database Name="${k}"${v.series ? ` Series="${v.series}"` : ''}${v.issue ? ` Issue="${v.issue}"` : ''} />`];
    });
    return dbs.length ? `    <Book ${at}>\n${dbs.join('\n')}\n    </Book>` : `    <Book ${at} />`;
  });
  return `<?xml version="1.0" encoding="utf-8"?>\n<ReadingList>\n  <Name>${encode(name)}</Name>\n  <NumIssues>${entries.length}</NumIssues>\n  <Books>\n${books.join('\n')}\n  </Books>\n</ReadingList>\n`;
}

// ---- matching (pure) -------------------------------------------------------------------------------------------

/** A number as a chapter number: "001" is 1, "0.5" is 0.5, "1.MU" / "½" / "" are not numbers (null). */
export function numberOf(s: string): number | null {
  const t = String(s).trim().replace(/^#/, '');
  if (t === '½') return 0.5;
  if (!/^-?\d+(?:\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** A run's start year from a volume that is one ("2006"); a manga "Vol. 3" is not a year. */
const yearOf = (v: string | null): number | null => {
  const m = /^\s*(\d{4})\s*$/.exec(v ?? '');
  const y = m ? Number(m[1]) : NaN;
  return y >= 1800 && y <= 3000 ? y : null;
};

/** A held series an entry may be: a followed comic run (with its Metron/ComicVine ids and start year) or any series. */
export interface HeldRun {
  id: string;
  /** Every name it goes by: the library title, a comic run's names, AniList's other titles. */
  names: string[];
  /** Its names without their subtitles (shortNames), tried only when no series goes by the list's name in full. */
  shortNames?: string[];
  /** The year the run began, from comic_series or a "(2016)" in the title. */
  year: number | null;
  metronId?: number | null;
  cvId?: number | null;
}
/** A comic run's issue that the metadata providers named (comic_issues). */
export interface HeldIssue { seriesId: string; number: string; metronId: number | null; cvId: number | null; bookId: string | null }
/** A held chapter (lib_books). */
export interface HeldBook { id: string; seriesId: string; number: number }

export interface Match { seriesId: string | null; bookId: string | null }

/**
 * Each name's main title without its subtitle ("Frieren - Beyond Journey's End" is also "Frieren"), when that part is long
 * enough to mean something. Matched only when no series goes by the list's name in full, so "Civil War" stays the Civil
 * War run and never becomes "Civil War: Front Line".
 */
export function shortNames(names: readonly string[]): string[] {
  const out: string[] = [];
  for (const n of names) {
    const short = n.split(/\s+[-–—:]\s+|:\s+/)[0]?.trim();
    if (short && short !== n && titleKey(short).length >= 4 && !names.includes(short) && !out.includes(short)) out.push(short);
  }
  return out;
}

/** The year in a title's trailing "(2016)", the way comic folders name a run's volume. */
export function titleYear(title: string): number | null {
  const m = /\((\d{4})\)\s*$/.exec(title);
  const y = m ? Number(m[1]) : NaN;
  return y >= 1800 && y <= 3000 ? y : null;
}

/**
 * Which held series and chapter each entry is. In order of trust: the issue's own Metron or ComicVine id (a followed run's
 * issue list), the run's id, then the run by name -- every name a held series goes by, by titleKey -- preferring the one
 * whose start year is the entry's volume (Amazing Spider-Man 1963 vs 2018), else the nearest before the issue's year.
 * The chapter is then the held book of that series with the entry's number (an issue the list names but the library
 * lacks stays `bookId: null` and is matched again later). Pure; index the inputs once per call.
 */
export function matchOrder(entries: readonly OrderEntry[], runs: readonly HeldRun[], issues: readonly HeldIssue[], books: readonly HeldBook[]): Match[] {
  const byMetronIssue = new Map<number, HeldIssue>(), byCvIssue = new Map<number, HeldIssue>();
  for (const i of issues) {
    if (i.metronId) byMetronIssue.set(i.metronId, i);
    if (i.cvId) byCvIssue.set(i.cvId, i);
  }
  const byMetronRun = new Map<number, HeldRun>(), byCvRun = new Map<number, HeldRun>(), byName = new Map<string, HeldRun[]>();
  const byShort = new Map<string, HeldRun[]>();
  const index = (m: Map<string, HeldRun[]>, r: HeldRun, names: readonly string[]) => {
    for (const n of new Set(names.map(titleKey).filter(Boolean))) {
      const l = m.get(n) ?? [];
      if (!l.includes(r)) l.push(r);
      m.set(n, l);
    }
  };
  for (const r of runs) {
    if (r.metronId) byMetronRun.set(r.metronId, r);
    if (r.cvId) byCvRun.set(r.cvId, r);
    index(byName, r, r.names);
    index(byShort, r, r.shortNames ?? []);
  }
  const booksOf = new Map<string, HeldBook[]>();
  for (const b of books) { const l = booksOf.get(b.seriesId) ?? []; l.push(b); booksOf.set(b.seriesId, l); }
  const issueOf = new Map<string, HeldIssue>();
  for (const i of issues) issueOf.set(`${i.seriesId}\u0000${String(numberOf(i.number) ?? i.number.trim().toLowerCase())}`, i);

  const pickRun = (e: OrderEntry): HeldRun | null => {
    const m = e.ids?.metron?.series ? byMetronRun.get(e.ids.metron.series) : undefined;
    if (m) return m;
    const c = e.ids?.cv?.series ? byCvRun.get(e.ids.cv.series) : undefined;
    if (c) return c;
    const key = titleKey(e.seriesName);
    const named = byName.get(key) ?? byShort.get(key) ?? [];
    if (named.length <= 1) return named[0] ?? null;
    const vy = yearOf(e.volume);
    if (vy != null) { const exact = named.find((r) => r.year === vy); if (exact) return exact; }
    const iy = e.year ?? vy;
    if (iy != null) {
      const before = named.filter((r) => r.year != null && r.year <= iy).sort((a, b) => b.year! - a.year!);
      if (before.length) return before[0];
    }
    // Same name, nothing to tell them apart by: the one with no year (the plain title), else the oldest.
    return named.find((r) => r.year == null) ?? [...named].sort((a, b) => (a.year ?? 0) - (b.year ?? 0))[0];
  };
  const bookIn = (seriesId: string, number: string): string | null => {
    const n = numberOf(number);
    const issue = issueOf.get(`${seriesId}\u0000${String(n ?? number.trim().toLowerCase())}`);
    if (issue?.bookId) return issue.bookId;
    if (n == null) return null;
    return (booksOf.get(seriesId) ?? []).find((b) => Math.abs(b.number - n) < 1e-6)?.id ?? null;
  };

  return entries.map((e) => {
    const iss = (e.ids?.metron?.issue && byMetronIssue.get(e.ids.metron.issue)) || (e.ids?.cv?.issue && byCvIssue.get(e.ids.cv.issue)) || null;
    if (iss) return { seriesId: iss.seriesId, bookId: iss.bookId ?? bookIn(iss.seriesId, iss.number) };
    const run = pickRun(e);
    if (!run) return { seriesId: null, bookId: null };
    return { seriesId: run.id, bookId: bookIn(run.id, e.number) };
  });
}

/**
 * The table (fork, 2026-12-21). Its own, not a book_id on collection_items: that table's key is one row per series in a
 * list (upstream's), and an order names the same run many times and keeps entries the library does not hold yet. A list
 * with entries here is a reading order; its series still go to collection_items, so its card, Home rail and OPDS shelf
 * work as for any list. matched_series/matched_book are a cache of matchOrder, checked against the library on every read
 * (a forgotten or merged series simply reads as not held until the next match), so no purge or merge has to know them.
 * Additive: an older build boots on this schema and never names it.
 */
export const READING_ORDER_DDL = `
CREATE TABLE IF NOT EXISTS collection_order (
  collection_id  uuid NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  position       int  NOT NULL,
  series_name    text NOT NULL,
  number         text NOT NULL,
  volume         text,
  year           int,
  ext_ids        jsonb,
  matched_series text,
  matched_book   text,
  matched_at     timestamptz,
  PRIMARY KEY (collection_id, position)
);
-- The reader's "Next in reading order" asks which orders hold the chapter being read (lib/readingOrder.ts ordersAfter).
CREATE INDEX IF NOT EXISTS idx_collection_order_book ON collection_order (matched_book) WHERE matched_book IS NOT NULL;
`;
