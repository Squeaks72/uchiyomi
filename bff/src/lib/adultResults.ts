// Show 18+ off, wherever sources are searched or browsed (2026-11-18): one judgement of each RESULT, instead of hiding whole sources.
//
// Most general aggregators' extensions declare themselves NSFW because they host some adult titles, so hiding every such source left
// almost nothing to search, while a source left in -- and every "add a source" search, which skipped the filter -- showed explicit
// results. Now only sources the admin rated adult are left out whole (lib/visibility.ts sourceBrowsableFor), and each result is judged:
//
//   adult  its source is on the admin's 18+ list, MangaDex rates it erotica/pornographic, a genre is on the admin's 18+ list or the
//          built-in explicit list below, or its title carries an explicit word;
//   safe   MangaDex rates it safe/suggestive, its genres are known and none is adult -- or the same title is in this library outside
//          the 18+ filter (the evidence a self-declared NSFW source's unlabelled results need);
//   else   unknown: shown from an ordinary source, hidden from a source that declares itself NSFW. Strict on purpose: a few real titles
//          only such sites carry go unseen, and explicit ones do not slip through. Discover's multi-source cards also count a title
//          carried by any ordinary source as safe (lib/searchAll.ts cardRating).
import { q } from './db';
import { EXPLICIT_TITLE_WORDS, taggedContentRating } from './ageRating';
import { ratingOf, type AdultLists, type Judged } from './searchAll';
import { nameKey } from './onlineMatch';
import { adultFilter, browsable, Params, sourceRatedAdult, SYSTEM_CTX, type ViewCtx } from './visibility';
import { withMangadexRatings } from './mangadexRatings';
import type { SourceAdapter } from './sources/types';

/** Genres that mean 18+ whatever the admin's own list holds. */
const EXPLICIT_GENRES = new Set(['hentai', 'smut', 'pornographic', 'porn', 'erotica', 'adult', '18+', 'r-18', 'r18', 'nsfw', 'doujinshi (18+)']);
/**
 * Whether a genre or tag NAME means 18+: on the built-in explicit list or the admin's 18+ genres (2026-12-21). What a source's own
 * filter list offers with Show 18+ off reads this (lib/sources/filterAdult.ts), so its "Hentai" tag is not a control to tap.
 */
export function adultGenreName(name: string, lists: Pick<AdultLists, 'genres'>): boolean {
  const g = name.trim().toLowerCase();
  return !!g && (EXPLICIT_GENRES.has(g) || lists.genres.some((x) => x.trim().toLowerCase() === g));
}
/** Words in a title that mean 18+ (shared with library filing, lib/libraryKind.ts). */
const EXPLICIT_WORDS = EXPLICIT_TITLE_WORDS;
/**
 * More words that hide a result, in its title or in one of its tags (2026-12-21, Tim: the 18+ rule is strict). Only for what is
 * shown with Show 18+ off and what the unattended paths may take -- NOT library filing, where Tim keeps Ecchi out of 18+, so
 * they are not in EXPLICIT_TITLE_WORDS. Whole words: "Another" is not NTR. Reintroduce by dropping it: "Omega Scans' Milf
 * title and ToonTop's Uncensored one stay hidden" in adultResults.test.ts sees them shown.
 */
// horny/hornier/horniest and sexually (2026-12-21, Tim): KokoMangas' "...Sleeps with Every Horny Heroine..." lists only plain
// genres. Not bare "sexual": "Sexual Awakening"-style titles are not explicit by that word alone.
const JUDGE_WORDS = /\b(?:milf|ntr|netorare|ecchi|horn(?:y|ier|iest)|sexually)\b/i;
const explicitText = (t: string) => EXPLICIT_WORDS.test(t) || JUDGE_WORDS.test(t);
/**
 * Tags that say what form a title takes, not what is in it (2026-12-21): a details page listing only these is no evidence a
 * title from a site that flags itself NSFW is safe. Omega Scans lists "Milf Hunting in Another World" under Manhwa alone.
 */
const FORMAT_TAGS = new Set([
  'manga', 'manhwa', 'manhua', 'webtoon', 'webtoons', 'comic', 'comics', 'full color', 'full colour', 'full colored', 'colored',
  'long strip', 'long-strip', 'longstrip', 'web comic', 'webcomic', 'one shot', 'oneshot', 'one-shot', 'novel', 'light novel',
  'korean', 'chinese', 'japanese', 'english', 'official colored', 'adaptation', 'safe', 'suggestive',
]);
/** Whether a genre list names at least one thing a title is ABOUT: the positive evidence a flagged source's title needs. */
export const hasContentGenre = (genres: readonly string[]): boolean => genres.some((g) => g && !FORMAT_TAGS.has(g));

type Item = { title?: string; genres?: string[]; contentRating?: string; genresChecked?: boolean };
type Src = { id?: string; name?: string; isNsfw?: boolean } | null | undefined;
/**
 * `safeFilter`: the results come from a browse that asked the source itself for Safe titles only (lib/sources/filterAdult.ts
 * safeRatingOnly), which is the evidence an unknown result from a site that flags itself NSFW otherwise lacks.
 */
type JudgeOpts = { safeFilter?: boolean };

/** One result's rating by every signal it carries itself (ratingOf, plus the explicit genres and title words). */
export function judgeResult(item: Item, src: Src, lists: AdultLists, opts: JudgeOpts = {}): Judged | undefined {
  // A source the admin rated Adult only is adult for every result, before any genre, rating or library evidence (2026-12-21).
  // By the lists this judge was given and by the server's own copy (sourceRatedAdult), so a stale or failed read of one
  // cannot let a rated source's titles through. Reintroduce by dropping this: "a source rated Adult only stays hidden
  // however safe its genres look" in adultResults.test.ts sees its results shown.
  if (src?.id && (lists.sources.includes(String(src.id).trim().toLowerCase()) || sourceRatedAdult(src))) return 'adult';
  const genres = (Array.isArray(item.genres) ? item.genres : []).filter((g): g is string => typeof g === 'string').map((g) => g.trim().toLowerCase());
  if (genres.some((g) => EXPLICIT_GENRES.has(g) || explicitText(g))) return 'adult';
  if (item.title && explicitText(item.title)) return 'adult';
  const j = ratingOf(item as any, src, lists);
  // The title's own rating outranks its site's blanket flag (2026-12-14): `flagged` means nothing but the extension's NSFW
  // declaration spoke, and ratingOf has already ruled out the admin's 18+ sources and genres. MangaDex rates every title,
  // and the MangaDex extension flags itself NSFW, so without this its safe titles were hidden with Show 18+ off.
  // A Safe or Suggestive tag among its genres is the same rating, as MangaDex-like extensions give it (taggedContentRating).
  const rated = item.contentRating ?? taggedContentRating(item.genres);
  if (j === 'flagged' && (rated === 'safe' || rated === 'suggestive')) return 'safe';
  // The title's own full genre list, read from its details (withCheckedGenres), outranks the site's flag too (2026-12-21): a
  // listing with no genres says nothing, but details that name no adult genre -- by the built-in list above and the admin's
  // (ratingOf) -- are the evidence the flag lacked. MangaDot and Atsumaru flag themselves NSFW and list no genres in a search,
  // so with Show 18+ off a search on either showed nothing at all. Reintroduce by dropping this: "a checked title with no
  // adult genre shows from a flagged source" in adultResults.test.ts finds it hidden.
  // Positive evidence only (2026-12-21, Tim): at least one genre that is about the content. Details naming only the form
  // (Manga, Manhwa, Webtoon, Full Color, Long Strip) leave it unknown, so hidden, and counted as hidden. Reintroduce `genres.length`
  // here: "a flagged title whose only genre is Manhwa stays hidden" in adultResults.test.ts finds it shown.
  if (j === 'flagged' && item.genresChecked && hasContentGenre(genres)) return 'safe';
  // The source's own content-rating filter set to Safe outranks its flag as well (2026-12-21, Tim): browsing MangaDot with Content
  // Rating = Safe, or MangaDex with Safe alone, the site has already left its adult titles out, so a dozen detail lookups a page
  // were all that let any of it through. Everything above still holds: the admin's Adult only sources, an adult genre the title
  // lists and an explicit title word stay hidden. Reintroduce by dropping this: "a Safe-only browse of a flagged source shows its
  // unknown results" in adultResults.test.ts finds them hidden.
  if (opts.safeFilter && (j === 'flagged' || j === undefined)) return 'safe';
  return j;
}

let safeCache: { at: number; keys: Set<string> } | null = null;
/** The title keys of every series in the library outside the 18+ filter (as a viewer with Show 18+ off would see it). Cached a few minutes. */
export async function safeLibraryTitles(): Promise<Set<string>> {
  if (safeCache && Date.now() - safeCache.at < 5 * 60_000) return safeCache.keys;
  const lists = await adultFilter().catch(() => ({ genres: [] as string[], sources: [] as string[] }));
  const ctx: ViewCtx = { ...SYSTEM_CTX, hideAdultLibraries: true, adultGenres: lists.genres, adultSources: lists.sources };
  const p = new Params();
  const rows = await q<{ title: string }>(`SELECT s.title FROM lib_series s WHERE ${browsable('s', ctx, p)}`, p.values as any[]).catch(() => []);
  const keys = new Set(rows.map((r) => nameKey(r.title)).filter(Boolean));
  safeCache = { at: Date.now(), keys };
  return keys;
}

/** The judge for one search, with the library's safe titles folded in: what lib/searchAll.ts's Rated.of takes. */
export async function resultJudge(opts: JudgeOpts = {}): Promise<(item: Item, src: Src) => Judged | undefined> {
  const [lists, safe] = await Promise.all([adultFilter(), safeLibraryTitles()]);
  return (item, src) => {
    const j = judgeResult(item, src, lists, opts);
    return (j === undefined || j === 'flagged') && item.title && safe.has(nameKey(item.title)) ? 'safe' : j;
  };
}

/** How many result details one shaping may fetch from a site, and how long it may wait for them (withCheckedGenres). */
export const CHECK_FETCH = 12;
export const CHECK_BUDGET_MS = 4000;
/**
 * The same lookup for a source's Newest / Popular / filter listing (2026-12-21). It read only what the engine already held
 * (fetch 0), so with Show 18+ off a flagged source's page was nearly empty: on timnode Weeb Central, Atsumaru, MangaDot,
 * Tapas, MangaPanda and MangaReader showed 0 of 24 newest. A page now fetches a few details itself; the engine keeps them,
 * so each later visit reads those locally and fetches the next few. Fewer than a search: the wall asks several sources at once.
 */
export const LIST_CHECK_FETCH = 8;

/**
 * Results of a source that declares itself NSFW, with their own genres where its catalogue can give them (2026-12-21).
 *
 * With Show 18+ off such a source's results are hidden unless something says they are not adult, and most extensions list
 * no genres in a search, so a search on MangaDot or Atsumaru showed nothing. Each result the judge would still hide as
 * unknown is looked up (SourceAdapter.checkedGenres): what the engine already holds for all of them, and up to `fetch`
 * details from the site, which the engine then keeps for the next search. A result that gets its genres carries
 * `genresChecked`, and judgeResult rates it by them; one that does not stays hidden. A source without the lookup, or one
 * that does not flag itself, is returned as it was. `fetch: 0` reads only what the engine already holds (the listings).
 */
export async function withCheckedGenres<T extends Item & { sourceId?: string }>(
  items: T[], src: (Src & { checkedGenres?: SourceAdapter['checkedGenres'] }), opts: { fetch?: number; budgetMs?: number } = {},
  judge?: (item: Item, src: Src) => Judged | undefined,
): Promise<T[]> {
  if (!src?.isNsfw || typeof src.checkedGenres !== 'function' || !items.length) return items;
  const j = judge ?? (await resultJudge());
  const want = items.filter((r) => r.sourceId && !r.genresChecked && j(r, src) === 'flagged').map((r) => r.sourceId!);
  if (!want.length) return items;
  const found = await src.checkedGenres(want, { fetch: opts.fetch ?? CHECK_FETCH, budgetMs: opts.budgetMs ?? CHECK_BUDGET_MS })
    .catch(() => new Map<string, string[]>());
  if (!found.size) return items;
  return items.map((r) => {
    const genres = r.sourceId ? found.get(r.sourceId) : undefined;
    return genres?.length ? { ...r, genres, genresChecked: true } : r;
  });
}

/** One source's results with Show 18+ off: the adult ones out, and an unknown one out when its source declares itself NSFW. */
export async function tameResults<T extends Item & { url?: string; path?: string; sourceId?: string }>(
  items: T[], src: Src & { checkedGenres?: SourceAdapter['checkedGenres'] }, opts: { fetch?: number } & JudgeOpts = {},
): Promise<T[]> {
  // Results that link to a MangaDex title get MangaDex's rating first (lib/mangadexRatings.ts): the MangaDex extension's
  // lists carry none, so its whole Newest list was hidden as unknown-from-an-NSFW-source.
  const [judge, mdRated] = await Promise.all([resultJudge({ safeFilter: opts.safeFilter }), withMangadexRatings(items, src)]);
  // A Safe-only browse needs no genre lookup: the judge already counts its unknown results as safe (judgeResult `safeFilter`).
  const rated = opts.safeFilter ? mdRated : await withCheckedGenres(mdRated, src, opts, judge);
  return rated.filter((r) => {
    const j = judge(r, src);
    return j === 'safe' || (j === undefined && !src?.isNsfw);
  });
}

/** How long the one detail lookup behind foundTitleSafe may take. */
export const FOUND_CHECK_MS = 6000;
/**
 * Whether one title found on a source that declares itself NSFW is safe by its OWN evidence (2026-12-21, Tim): its
 * MangaDex rating where it links to MangaDex, else its genres -- the result's, or its details' read through the engine
 * (withCheckedGenres, one fetch). judgeResult decides, so the admin's Adult only sources, an adult genre and an explicit
 * title word all refuse it, and a title whose genres cannot be read stays refused. Unlike resultJudge, the library's own
 * titles are NOT folded in: the unattended paths ask this on behalf of a library series of the same name, which would
 * vouch for every candidate. Never throws: a failed read is a refusal.
 */
export async function foundTitleSafe<T extends Item & { sourceId?: string; url?: string; path?: string }>(
  item: T, src: Src & { checkedGenres?: SourceAdapter['checkedGenres'] }, lists?: AdultLists,
): Promise<boolean> {
  try {
    const l = lists ?? await adultFilter();
    const judge = (i: Item, s: Src) => judgeResult(i, s, l);
    if (judge(item, src) === 'safe') return true;
    const [rated] = await withMangadexRatings([item], src).catch(() => [item]);
    const [checked] = await withCheckedGenres([rated], src, { fetch: 1, budgetMs: FOUND_CHECK_MS }, judge);
    return judge(checked, src) === 'safe';
  } catch {
    return false;
  }
}
