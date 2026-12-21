// One by one (2026-12-14): moving a source's series to other sources a series at a time, with a person choosing.
//
// The owner: Replace is no use when every series on a source has under three chapters -- each ends `too_few` (a gallery
// source lists one chapter per entry), and the per-series Add or move source sheet means finding each series again by
// hand. This is the server half of the Replace dialog's One by one step (web/components/OneByOne.tsx):
//   - `oneByOneQueue`: the series whose main source the source is, with what the step shows of each (title, chapters,
//     latest number, author, the source's own id for it), and the sources it suggests searching, best first;
//   - `oneByOneCandidates`: one series' candidates on the sources the person chose, in their order -- each source searched
//     under the series' title (its gallery tags off, lib/shortMatch.ts searchTerm) or the person's own words, its best
//     few results looked up (cover, title, author, chapter count, latest number) and judged by lib/shortMatch.ts, so a
//     sure match is marked and comes first.
// Nothing here writes: the step moves a series through POST /api/admin/series/:id/attach-source (lib/manualAttach.ts),
// the same checked write the series page's Add or move source uses, and the Replace run moves the sure ones itself
// (lib/findSources.ts findShort).
import { q, one } from './db';
import { getSource, listSources } from './sources';
import type { SourceAdapter, SourceChapter, SourceSeries } from './sources/types';
import { bounded } from './autoFollow';
import { budgetFor } from './sources/budget';
import { altTitlesFor } from './altTitles';
import { sourceAllowedFor, sourceRatedAdult, type ViewCtx } from './visibility';
import { titleGateFor } from './sourceHunt';
import { seriesOfMainSource, mainSourceCounts } from './findScope';
import { healthAll } from './sourceHealth';
import { languageFits, sourceLanguage } from './seriesLang';
import { candidateRank, shortTitle, shortVerdict, searchTerm, type ShortDoubt, type ShortTitle } from './shortMatch';
import { MIN_HAVE } from './fill';

/** Results looked up per source: the best few by title, more when a person typed the words. */
const LOOKUPS = 3;
const LOOKUPS_TYPED = 6;
/** How long one source may take to search, and to look one result up. */
const SEARCH_MS = 20_000;
const LOOKUP_MS = 20_000;
/** Sources the step suggests when the person has not chosen yet. */
const SUGGESTED = 3;

export interface OneByOneSeries {
  id: string;
  title: string;
  author: string | null;
  /** The source's own id for it, for Undo (attach it back). */
  sourceSeriesId: string | null;
  /** Distinct chapter numbers the series lists, and the highest. */
  chapters: number;
  latest: number | null;
  /** Chapters on disk. */
  files: number;
}

export interface OneByOneTarget { id: string; name: string; lang: string | null; adult: boolean; uses: number; suggested: boolean }

/** The queue: every series on the source, and the sources to look on. */
export async function oneByOneQueue(sourceId: string, ctx: ViewCtx): Promise<{
  source: { id: string; name: string; lang: string | null; adult: boolean };
  series: OneByOneSeries[];
  targets: OneByOneTarget[];
}> {
  const src = getSource(sourceId);
  const list = await seriesOfMainSource(sourceId, ctx);
  const ids = list.map((s) => s.id);
  const facts = ids.length ? await q<{ id: string; author: string | null; source_series_id: string | null; chapters: number; latest: number | null; files: number }>(
    `SELECT s.id, COALESCE(o.author, s.author) AS author, s.source_series_id,
            (SELECT count(DISTINCT l.number)::int FROM series_listing l WHERE l.series_id = s.id) AS chapters,
            (SELECT max(l.number)::float FROM series_listing l WHERE l.series_id = s.id) AS latest,
            (SELECT count(*)::int FROM lib_books b WHERE b.series_id = s.id) AS files
       FROM lib_series s LEFT JOIN series_overrides o ON o.series_id = s.id WHERE s.id = ANY($1)`, [ids]).catch(async () =>
    // series_overrides may lack an author column on an older schema: the series' own then.
    q<{ id: string; author: string | null; source_series_id: string | null; chapters: number; latest: number | null; files: number }>(
      `SELECT s.id, s.author, s.source_series_id,
              (SELECT count(DISTINCT l.number)::int FROM series_listing l WHERE l.series_id = s.id) AS chapters,
              (SELECT max(l.number)::float FROM series_listing l WHERE l.series_id = s.id) AS latest,
              (SELECT count(*)::int FROM lib_books b WHERE b.series_id = s.id) AS files
         FROM lib_series s WHERE s.id = ANY($1)`, [ids])) : [];
  const by = new Map(facts.map((f) => [f.id, f]));
  const series = list.map((s) => {
    const f = by.get(s.id);
    return {
      id: s.id, title: s.title, author: f?.author?.trim() || null, sourceSeriesId: f?.source_series_id ?? null,
      chapters: Number(f?.chapters ?? 0), latest: f?.latest == null ? null : Number(f.latest), files: Number(f?.files ?? 0),
    };
  });
  return {
    source: { id: sourceId, name: src?.name ?? sourceId, lang: src?.lang ?? null, adult: sourceRatedAdult(src) },
    series,
    targets: await targetsFor(sourceId, ctx),
  };
}

/**
 * The sources a person may look on: loaded, within their age reach, switched on and not cooling down, in the replaced
 * source's language or every language. Best first: the replaced source's kind (18+ or not) first; then, for a source
 * whose series are mostly short (a gallery site: one chapter an entry), the sources whose series in the library are
 * mostly short too -- a manga aggregator rarely carries a gallery; then the ones more of the library already reads from,
 * then by name. The first SUGGESTED are suggested, of the replaced source's kind, and of its language unless short-ness
 * picked them (a gallery site in every language files each gallery under its own language).
 */
async function targetsFor(sourceId: string, ctx: ViewCtx): Promise<OneByOneTarget[]> {
  const from = getSource(sourceId);
  const health = new Map((await healthAll().catch(() => [])).map((h) => [h.source_id, h]));
  const now = Date.now();
  const resting = (id: string) => {
    const h = health.get(id);
    return !!h?.disabled || (!!h?.blocked_until && new Date(h.blocked_until).getTime() > now);
  };
  const all = listSources().filter((s) => s.id !== sourceId && sourceAllowedFor(s, ctx.maxAgeRating) && !resting(s.id)
    && languageFits(s.id, { lang: from?.lang ?? '', sameBaseSibling: false }, { mixed: true }));
  const uses = await mainSourceCounts(all.map((s) => s.id), ctx);
  // The share of each source's series (as their main source) that list under MIN_HAVE numbers.
  const shortShare = new Map((await q<{ source_id: string; n: number; short: number }>(
    `SELECT s.source_id, count(*)::int AS n,
            count(*) FILTER (WHERE (SELECT count(DISTINCT l.number) FROM series_listing l WHERE l.series_id = s.id) < $2)::int AS short
       FROM lib_series s WHERE s.source_id = ANY($1) AND s.deleted_at IS NULL AND s.merged_into IS NULL GROUP BY s.source_id`,
    [[sourceId, ...all.map((s) => s.id)], MIN_HAVE]).catch(() => [])).map((r) => [r.source_id, Number(r.n) ? Number(r.short) / Number(r.n) : 0]));
  const gallery = (shortShare.get(sourceId) ?? 0) >= 0.5;
  const galleryLike = (id: string) => gallery && (shortShare.get(id) ?? 0) >= 0.5;
  // The kind is the admin's Adult only rating, not the extension's own NSFW flag (2026-12-21, Tim): MangaDex, Weeb Central
  // and the other general sites that flag themselves are where a clean series is found, and their titles are judged one
  // by one (oneByOneCandidates).
  const adult = sourceRatedAdult(from);
  const ranked = all
    .map((s) => ({ id: s.id, name: s.name, lang: s.lang ?? null, adult: sourceRatedAdult(s), uses: uses.get(s.id) ?? 0 }))
    .sort((a, b) => Number(a.adult !== adult) - Number(b.adult !== adult)
      || Number(galleryLike(b.id)) - Number(galleryLike(a.id)) || b.uses - a.uses
      || a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
  let n = 0;
  return ranked.map((t) => {
    const suggested = n < SUGGESTED && t.adult === adult && (galleryLike(t.id) || t.lang === from?.lang || !from?.lang);
    if (suggested) n++;
    return { ...t, suggested };
  });
}

export interface OneByOneCandidate {
  sourceId: string;
  sourceName: string;
  sourceSeriesId: string;
  title: string;
  coverUrl?: string;
  url?: string;
  author?: string;
  /** Distinct chapter numbers it lists, and the highest; null when the lookup did not answer. */
  chapters: number | null;
  latest: number | null;
  match: ShortTitle | null;
  /** lib/shortMatch.ts shortVerdict: safe to move without asking. */
  sure: boolean;
  doubt?: ShortDoubt;
}
export interface OneByOneAsked { sourceId: string; name: string; answered: boolean; results: number }

type Lookup = (src: SourceAdapter, id: string) => Promise<{ series: SourceSeries | null; chapters: SourceChapter[] }>;

/** The default lookup: the source's own two calls, under its budget. Routes pass the shared, cached one. */
const directLookup: Lookup = async (src, id) => {
  const [series, chapters] = await bounded(Promise.all([src.getSeries(id), src.listChapters(id)]), budgetFor(src, LOOKUP_MS));
  return { series, chapters: chapters ?? [] };
};

/** How long the series' own source may take to say who made it, when the library does not know. */
const AUTHOR_MS = 8_000;

/**
 * Who made the series, when the library does not say: asked of its main source (a gallery site often gives no author at
 * the add, and has one on its page). Never stored; null when the source cannot say or does not answer in AUTHOR_MS.
 */
export async function authorFromMain(sourceId: string | null, sourceSeriesId: string | null): Promise<string | null> {
  const src = sourceId ? getSource(sourceId) : null;
  if (!src || !sourceSeriesId) return null;
  const s = await bounded(src.getSeries(sourceSeriesId), budgetFor(src, AUTHOR_MS)).catch(() => null);
  return s?.author?.trim() || null;
}

/** What the step shows of the series itself, and what the verdict reads. */
export async function seriesFactsFor(seriesId: string): Promise<{
  id: string; title: string; author: string | null; altTitles: string[]; numbers: number[]; sourceId: string | null; sourceSeriesId: string | null;
} | null> {
  const row = await one<{ title: string; author: string | null; source_id: string | null; source_series_id: string | null }>(
    `SELECT COALESCE(o.title, s.title) AS title, s.author, s.source_id, s.source_series_id
       FROM lib_series s LEFT JOIN series_overrides o ON o.series_id = s.id WHERE s.id = $1 AND s.deleted_at IS NULL AND s.merged_into IS NULL`, [seriesId]);
  if (!row) return null;
  const numbers = (await q<{ number: number }>('SELECT DISTINCT number FROM series_listing WHERE series_id = $1', [seriesId]))
    .map((r) => Number(r.number)).filter((n) => Number.isFinite(n));
  return {
    id: seriesId, title: row.title,
    author: row.author?.trim() || await authorFromMain(row.source_id, row.source_series_id).catch(() => null),
    altTitles: await altTitlesFor(seriesId).catch(() => []),
    numbers, sourceId: row.source_id, sourceSeriesId: row.source_series_id,
  };
}

/**
 * One source's candidates for a series: searched under `term` (or the series' title, tags off, then as it is), the best
 * few results by title looked up and judged. A source that does not answer is `answered: false`, with nothing.
 */
export async function candidatesOnSource(
  src: SourceAdapter,
  ours: { title: string; altTitles: readonly string[]; author: string | null; numbers: readonly number[] },
  // Whether a looked-up title may be offered at all (lib/sourceHunt.ts sweepTitleGate, bound to this source): handed the
  // result with its details' genres, so a title on a source that declares itself NSFW is judged by its own.
  o: { term?: string; lookup?: Lookup; left?: () => number; titleOk?: (hit: SourceSeries) => Promise<boolean> } = {},
): Promise<{ answered: boolean; results: number; candidates: OneByOneCandidate[] }> {
  const lookup = o.lookup ?? directLookup;
  const left = o.left ?? (() => SEARCH_MS);
  const terms = o.term ? [o.term] : [...new Set([searchTerm(ours.title), ours.title.trim()])];
  let results: SourceSeries[] | null = null;
  for (const term of terms) {
    const ms = Math.min(budgetFor(src, SEARCH_MS), left());
    if (ms < 1000) break;
    const found = await bounded(src.search(term), ms).catch(() => null);
    if (!found) { if (results === null) results = null; break; }
    results = found;
    if (found.some((r) => shortTitle(r.title, ours))) break;
  }
  if (!results) return { answered: false, results: 0, candidates: [] };
  const seen = new Set<string>();
  const hits = results.filter((r) => r.sourceId && !seen.has(r.sourceId) && seen.add(r.sourceId));
  const judged = hits.map((r) => ({ r, match: shortTitle(r.title, ours) }));
  // How many on this source match as well as the best: two of one name is a person's choice (shortMatch rule 2).
  const alikeOf = (m: ShortTitle | null) => judged.filter((j) => j.match && m && (j.match === m || (m === 'name' && j.match === 'same'))).length;
  const rank = (m: ShortTitle | null) => (m === 'same' ? 0 : m === 'name' ? 1 : m === 'similar' ? 2 : 3);
  // Typed words show what the source said even when the titles differ; the series' own title shows only what matches.
  const pool = [...judged].sort((a, b) => rank(a.match) - rank(b.match)).filter((j) => o.term || j.match);
  const top = pool.slice(0, o.term ? LOOKUPS_TYPED : LOOKUPS);
  const looked = await Promise.all(top.map(async ({ r, match }): Promise<OneByOneCandidate | null> => {
    const got = left() >= 1000 ? await lookup(src, r.sourceId).catch(() => null) : null;
    const series = got?.series ?? null;
    if (o.titleOk) {
      const genres = series?.genres?.length ? series.genres : r.genres;
      const item = { ...r, ...(series ?? {}), sourceId: r.sourceId, genres, ...(series?.genres?.length ? { genresChecked: true } : {}) };
      if (!(await o.titleOk(item as SourceSeries).catch(() => false))) return null;
    }
    const nums = got ? [...new Set(got.chapters.map((c) => Number(c.number)).filter((n) => Number.isFinite(n)))] : null;
    const title = series?.title?.trim() || r.title;
    const author = (series?.author ?? r.author)?.trim() || undefined;
    const m = shortTitle(title, ours) ?? match;
    const v = nums
      ? shortVerdict({ title: ours.title, altTitles: ours.altTitles, author: ours.author, numbers: ours.numbers },
        { title, author, numbers: nums, alike: alikeOf(m) })
      : { match: m, sure: false, doubt: 'chapters' as const };
    // Rule 6 (lib/shortMatch.ts): a source in every language is never sure.
    const sure = v.sure && sourceLanguage(src.id) !== 'any';
    const doubt = v.sure && !sure ? 'language' as const : v.doubt;
    return {
      sourceId: src.id, sourceName: src.name, sourceSeriesId: r.sourceId, title,
      ...(series?.coverUrl || r.coverUrl ? { coverUrl: series?.coverUrl || r.coverUrl } : {}),
      ...(series?.url || r.url ? { url: series?.url || r.url } : {}),
      ...(author ? { author } : {}),
      chapters: nums ? nums.length : null, latest: nums?.length ? Math.max(...nums) : null,
      match: v.match, sure, ...(doubt ? { doubt } : {}),
    };
  }));
  const candidates = looked.filter((c): c is OneByOneCandidate => !!c);
  return { answered: true, results: hits.length, candidates };
}

/**
 * A series' candidates on the chosen sources, in the chosen order, all asked at once: sure first, then by how the title
 * matched, the chosen order breaking ties. Sources not loaded, beyond the viewer's age reach, or the series' main source
 * are left out.
 */
export async function oneByOneCandidates(seriesId: string, sourceIds: readonly string[], ctx: ViewCtx, o: { term?: string; lookup?: Lookup } = {}): Promise<{
  series: NonNullable<Awaited<ReturnType<typeof seriesFactsFor>>>; candidates: OneByOneCandidate[]; asked: OneByOneAsked[];
} | null> {
  const series = await seriesFactsFor(seriesId);
  if (!series) return null;
  const srcs = [...new Set(sourceIds)].map((id) => getSource(id))
    .filter((s): s is SourceAdapter => !!s && s.id !== series.sourceId && sourceAllowedFor(s, ctx.maxAgeRating));
  // A series that is not adult is offered a title on a source that declares itself NSFW only when the title's own genres
  // or rating say it is safe (2026-12-21, Tim; lib/sourceHunt.ts sweepTitleGate), and nothing from an Adult only source.
  // Reintroduce by dropping it: "one by one offers a clean series only the safe titles of a flagged source" in
  // flaggedSweep.int.test.ts finds the adult one offered.
  const titleOk = await titleGateFor(seriesId);
  const per = await Promise.all(srcs.map((src) => candidatesOnSource(src, series, {
    term: o.term?.trim() || undefined, lookup: o.lookup, titleOk: (hit) => titleOk(src.id, hit) })
    .catch(() => ({ answered: false, results: 0, candidates: [] as OneByOneCandidate[] }))));
  const order = new Map(srcs.map((s, i) => [s.id, i]));
  const candidates = per.flatMap((p) => p.candidates)
    .map((c, i) => ({ c, i }))
    .sort((a, b) => candidateRank(a.c) - candidateRank(b.c) || (order.get(a.c.sourceId)! - order.get(b.c.sourceId)!) || a.i - b.i)
    .map(({ c }) => c);
  return {
    series, candidates,
    asked: srcs.map((s, i) => ({ sourceId: s.id, name: s.name, answered: per[i].answered, results: per[i].results })),
  };
}
