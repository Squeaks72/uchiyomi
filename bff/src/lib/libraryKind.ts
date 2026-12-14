// Where an Automatic add files a new series (2026-11-18, libraries.kind + auto_genres, Admin -> Libraries -> "Automatic adding").
//
// A library says what Automatic may put in it: series of a kind (manga or manhwa/manhua/webtoon, adult or not), series with one of its
// genres ('genre': Ecchi -> the ecchi library), anything ("Any", null: the fallback), or nothing ('ignore'). The order an add asks in:
//   1. an adult series: the first library for its adult kind -- before the genres, so an adult title tagged Ecchi lands with the adult ones;
//   2. a genre library one of its genres names;
//   3. the first library for its kind;
//   4. otherwise the add's own choice (the library around the source's folder, else the default) -- unless that library is set to
//      'ignore', when it is the first "Any" library that is not.
// A library set to 'ignore' is never picked by Automatic, whichever step would have picked it. An add that names a library is never moved.
//
// 18+ (Tim, 2026-12-12): an 18+ series is never filed in a library that is not 18+ (age rating 18) -- not by an add, an import, a
// move or a re-file (lib/libraryFiling.ts). "18+" is the EXPLICIT half of the server's adult genres: Mature and Ecchi alone do not
// make a series 18+ (Berserk stays in manga; an ecchi title still goes to an ecchi library by that library's genres).
import { one, q } from './db';
import { typeFromGenres, typeFromLanguage, type KnownSeriesType } from './seriesTypeSignals';
import { EXPLICIT_TITLE_WORDS, adultContentRating, adultSourceSeries, explicitSourceName } from './ageRating';
import { adultFilter } from './visibility';

export const LIBRARY_KINDS = ['manga', 'manga_adult', 'webtoon', 'webtoon_adult', 'comic'] as const;
export type LibraryKind = (typeof LIBRARY_KINDS)[number];

const fold = (g: string) => g.trim().toLowerCase();

/** Genres that say a series is explicit whatever the admin's list holds. */
const EXPLICIT_GENRES = ['hentai', 'adult', 'smut', 'erotica', 'pornographic'];
/** In the admin's adult list (it hides them from capped accounts), but not 18+ by themselves for filing. */
const SOFT_ADULT_GENRES = new Set(['mature', 'ecchi']);

/** The genres that make a series 18+: the explicit ones, plus the admin's adult list less Mature and Ecchi. Exported for its test. */
export function explicitGenreSet(adultGenres: readonly string[]): Set<string> {
  return new Set([...EXPLICIT_GENRES, ...adultGenres.map(fold).filter((g) => g && !SOFT_ADULT_GENRES.has(g))]);
}

/**
 * Whether a series is 18+ for filing: an 18 age rating, a source rating of erotica/pornographic (its own, or as a rating tag),
 * an adult source (on the admin's list, or one whose name says it is a hentai/porn site), an explicit word in its title
 * ("Uncensored", "Hentai"...), or an explicit genre. Pure; exported for its test.
 */
export function isExplicitSeries(
  s: { genres?: readonly unknown[] | null; contentRating?: string | null; ageRating?: number | null; sourceAdult?: boolean;
       title?: string | null; sourceName?: string | null },
  adultGenres: readonly string[],
): boolean {
  if ((s.ageRating ?? 0) >= 18 || s.sourceAdult || adultContentRating(s.contentRating) || adultSourceSeries(s)) return true;
  if (explicitSourceName(s.sourceName) || (typeof s.title === 'string' && EXPLICIT_TITLE_WORDS.test(s.title))) return true;
  const explicit = explicitGenreSet(adultGenres);
  return (Array.isArray(s.genres) ? s.genres : []).some((g) => typeof g === 'string' && explicit.has(fold(g)));
}

/** The library kind for a series type, adult or not; null for a type that says nothing. Pure; exported for its test. */
export function kindForType(type: KnownSeriesType | 'unknown' | null | undefined, adult: boolean): LibraryKind | null {
  if (type === 'manhwa' || type === 'manhua' || type === 'webtoon') return adult ? 'webtoon_adult' : 'webtoon';
  if (type === 'manga') return adult ? 'manga_adult' : 'manga';
  if (type === 'comic') return adult ? 'manga_adult' : 'comic';
  return null;
}

export const isAdultKind = (k: string | null | undefined): boolean => k === 'manga_adult' || k === 'webtoon_adult';

/** The kind of library a series belongs in, by what its source says of it: its genres, its language, its content rating, its source. */
export async function kindOfSeries(
  series: { genres?: readonly unknown[] | null; contentRating?: string | null; title?: string | null } | null | undefined,
  o: { lang?: string | null; sourceAdult?: boolean; sourceName?: string | null; type?: KnownSeriesType | null } = {},
): Promise<LibraryKind> {
  const genres = Array.isArray(series?.genres) ? series!.genres : [];
  const type = o.type ?? typeFromGenres(genres)?.type ?? typeFromLanguage(o.lang ?? null);
  const lists = await adultFilter().catch(() => ({ genres: [] as string[], sources: [] as string[] }));
  const adult = isExplicitSeries({ genres, contentRating: series?.contentRating, sourceAdult: o.sourceAdult, title: series?.title, sourceName: o.sourceName }, lists.genres);
  return kindForType(type, adult) ?? (adult ? 'manga_adult' : 'manga');
}

/** The first shared library of that kind (by the libraries' order), or null when none is set up for it. */
export async function firstLibraryOfKind(kind: LibraryKind): Promise<string | null> {
  const r = await one<{ id: string }>(
    `SELECT id FROM libraries WHERE kind = $1 AND owner_user_id IS NULL AND NOT managed_private ORDER BY sort_order, name LIMIT 1`, [kind]).catch(() => null);
  return r?.id ?? null;
}

/** The first genre library one of these genres names, or null. */
export async function firstLibraryForGenres(genres: readonly unknown[] | null | undefined): Promise<string | null> {
  const have = new Set((Array.isArray(genres) ? genres : []).filter((g): g is string => typeof g === 'string').map(fold));
  if (!have.size) return null;
  const libs = await q<{ id: string; auto_genres: string[] | null }>(
    `SELECT id, auto_genres FROM libraries WHERE kind = 'genre' AND owner_user_id IS NULL AND NOT managed_private ORDER BY sort_order, name`).catch(() => []);
  return libs.find((l) => (l.auto_genres ?? []).some((g) => have.has(fold(g))))?.id ?? null;
}

/** Where Automatic files this series, by the steps above; null leaves the add's own choice. */
export async function automaticLibraryFor(
  series: { genres?: readonly unknown[] | null; contentRating?: string | null; title?: string | null } | null | undefined,
  o: { lang?: string | null; sourceAdult?: boolean; sourceName?: string | null; type?: KnownSeriesType | null },
): Promise<string | null> {
  const kind = await kindOfSeries(series, o);
  if (isAdultKind(kind)) {
    const adult = await adultLibraryFor(kind);
    if (adult) return adult;
  }
  if (kind === 'comic') return (await firstLibraryOfKind('comic')) ?? (await firstLibraryForGenres(series?.genres));
  return (await firstLibraryForGenres(series?.genres)) ?? (await firstLibraryOfKind(kind));
}

/** Whether the server has any shared 18+ library. Without one the 18+ rule has nowhere to file to and stays off. */
export async function anyAdultLibrary(): Promise<boolean> {
  return !!(await one('SELECT 1 FROM libraries WHERE owner_user_id IS NULL AND NOT managed_private AND COALESCE(age_rating, 0) >= 18 LIMIT 1').catch(() => null));
}

/**
 * Whether a library may hold an 18+ series: rated 18, or a member's own private library (only its owner, whose cap applies, sees
 * it) -- or any library while the server has no 18+ library at all (a fresh install files adult titles as it always did).
 */
export async function libraryAllowsAdult(libraryId: string): Promise<boolean> {
  const r = await one<{ ok: boolean }>('SELECT (COALESCE(age_rating, 0) >= 18 OR managed_private) AS ok FROM libraries WHERE id = $1', [libraryId]).catch(() => null);
  return !!r?.ok || !(await anyAdultLibrary());
}

/**
 * The 18+ library an 18+ series goes to: the first of its adult kind, else the other adult kind, else the first 18+ shared library
 * Automatic may use (not 'ignore', not a genre library). null when the server has none.
 */
export async function adultLibraryFor(kind: LibraryKind): Promise<string | null> {
  const want = kind === 'webtoon_adult' || kind === 'webtoon' ? 'webtoon_adult' : 'manga_adult';
  const r = await one<{ id: string }>(
    `SELECT id FROM libraries WHERE owner_user_id IS NULL AND NOT managed_private AND COALESCE(age_rating, 0) >= 18
        AND COALESCE(kind, '') NOT IN ('ignore', 'genre')
      ORDER BY (kind = $1) DESC NULLS LAST, (kind IN ('manga_adult', 'webtoon_adult')) DESC NULLS LAST, sort_order, name LIMIT 1`, [want]).catch(() => null);
  return r?.id ?? null;
}

/** Whether Automatic may file into this library (not set to 'ignore'). */
export async function automaticMayUse(libraryId: string): Promise<boolean> {
  const r = await one<{ kind: string | null }>('SELECT kind FROM libraries WHERE id = $1', [libraryId]).catch(() => null);
  return r?.kind !== 'ignore';
}

/** Instead of a library set to 'ignore': the default library if it may be used, else the first "Any" library that may; null when none. */
export async function automaticFallback(): Promise<string | null> {
  const r = await one<{ id: string }>(
    `SELECT id FROM libraries WHERE kind IS NULL AND owner_user_id IS NULL AND NOT managed_private ORDER BY (id = 'lib') DESC, sort_order, name LIMIT 1`).catch(() => null);
  return r?.id ?? null;
}
