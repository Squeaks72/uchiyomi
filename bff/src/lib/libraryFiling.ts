// Keeping every series in the library its kind belongs in (Tim, 2026-12-12), after the add has made its first guess.
//
// An add files by what the source says (lib/libraryKind.ts); the series' real type is often learned later -- AniList, the
// genres a scan reads, an admin's override -- and an 18+ rating can arrive the same way. The re-file reads each shared series
// again and moves it (the catalogue row only: its folder stays where it is, exactly as Admin -> Library's "Move to" does):
//   1. an 18+ series in a library that is not 18+ goes to the 18+ library for its kind -- ALWAYS, pinned or not: the one rule
//      that beats an admin's hand-move;
//   2. a series nobody pinned, in a library made for one kind (manga, webtoon, their adult twins, comic) or set to 'ignore',
//      whose trusted type says another kind, goes to the first library of that kind. A series in an 18+ library stays 18+
//      (manga_adult <-> webtoon_adult), never moved out to an all-ages one on a type alone. Genre and "Any" libraries are
//      chosen on purpose and are left alone.
// "Trusted": an admin's override, or what AniList, the source or the genres said (lib/seriesTypeSignals.ts) -- not the page
// shape alone (a colour or vertical release of a manga reads as a webtoon), and 'comic' only from the Comics source or the
// admin (a "Comic" genre tag is also how some sites label manhwa).
//
// Runs shortly after boot and every six hours, and for one series when its type is learned or an admin edits its details.
import { q, tx } from './db';
import { lockLibrarySaves } from './libraryFolders';
import { libraryChanged } from './discoverIdentity';
import { adultFilter } from './visibility';
import { logAudit } from './audit';
import { LIBRARY_KINDS, adultLibraryFor, anyAdultLibrary, firstLibraryOfKind, isAdultKind, isExplicitSeries, kindForType, type LibraryKind } from './libraryKind';
import { isKnownSeriesType, type KnownSeriesType } from './seriesTypeSignals';

export interface FilingFacts {
  id: string; title: string; libraryId: string; libraryKind: string | null; libraryAge: number | null; pinned: boolean;
  type: string | null; typeFrom: string | null; typeOverride: string | null; ageRating: number | null;
  genres: string[] | null; sourceId: string | null;
  /** The admin's Content rating (series_overrides.age_rating, series editor): 18 is 18+, anything lower is All ages -- either way it
   *  beats the genres and the source. null is Automatic. */
  ageOverride?: number | null;
  /** The engine source's display name (Simply Hentai (EN)): a hentai site's name says what it holds. */
  sourceName?: string | null;
  /** Genres the series was given from elsewhere (AniList, another source: series_auto_details), weighed for 18+ only. */
  autoGenres?: string[] | null;
}

/** Which kind of library this series should move to, or null to leave it. Pure; exported for its test. */
export function refileKind(f: FilingFacts, adultGenres: readonly string[], adultSources: readonly string[]): { kind: LibraryKind; why: 'adult' | 'type' | 'rating' } | null {
  const libAdult = (f.libraryAge ?? 0) >= 18;
  const adult = adultOf(f, adultGenres, adultSources);
  const type = trustedType(f);
  if (adult && !libAdult) return { kind: kindForType(type, true) ?? 'manga_adult', why: 'adult' };
  // Content rating "All ages" on a series in an adult library (not a genre library, which is chosen on purpose): back out.
  if (f.ageOverride != null && f.ageOverride < 18 && libAdult && isAdultKind(f.libraryKind)) return { kind: kindForType(type, false) ?? 'manga', why: 'rating' };
  if (f.pinned || !type) return null;
  const managed = (LIBRARY_KINDS as readonly string[]).includes(f.libraryKind ?? '') || f.libraryKind === 'ignore';
  if (!managed) return null;
  const want = kindForType(type, adult || libAdult);
  if (!want || want === f.libraryKind) return null;
  return { kind: want, why: 'type' };
}

/**
 * Which all-ages kind a series leaves its 18+ library for, after a person made a source that is not Adult only its main
 * source in place of one that is -- or null to leave it (2026-12-22, JoJo Part 1). Pure; exported for its test.
 *
 * Why: a series added from an Adult only source (Simply Hentai) is filed in the 18+ library by that source alone, and the
 * filing is often pinned (the 2026-09 import pinned every folder). When the owner later finds it is a mainstream title and
 * switches it to MangaDex, nothing else says it is 18+ any more, yet rule 1 above only ever moves INTO an 18+ library and
 * rule 2 never takes a series out of one on a type alone -- so JoJo stayed in hentai, behind Show 18+, with the hentai
 * cover tag. This is the way out, and only this narrow one:
 *   - the OLD main was Adult only (server_settings.adult_sources) and the new one is not;
 *   - the series is in a manga_adult / webtoon_adult library (a genre library is chosen on purpose);
 *   - nothing else makes it 18+ -- not the admin's Content rating, not an 18 age rating, explicit genres (its own or from
 *     elsewhere), an explicit title word or the new source's name (adultOf, the rule that would file it straight back).
 * Whether the new source's own listing of the title is clean is the caller's question (refileOffAdultSource).
 */
export function offAdultSourceKind(f: FilingFacts, from: string | null, adultGenres: readonly string[], adultSources: readonly string[]): LibraryKind | null {
  const adultOnly = (id: string | null) => !!id && adultSources.includes(id.toLowerCase());
  if (!adultOnly(from) || adultOnly(f.sourceId)) return null;
  if (!isAdultKind(f.libraryKind)) return null;
  if (adultOf(f, adultGenres, adultSources)) return null;
  return kindForType(trustedType(f), false) ?? (f.libraryKind === 'webtoon_adult' ? 'webtoon' : 'manga');
}

/**
 * After a hand switch of the main source (lib/mainSource.ts, via 'manual': Make main, a manual attach as main, detaching the
 * main): move the series out of its 18+ library when offAdultSourceKind says so AND the new source's listing of the title is
 * one a clean series may take (sourceHunt.ts sweepTitleGate: never an Adult only source, and from an NSFW-flagged one only
 * with positive evidence that the title is safe). The catalogue row only, as "Move to" does: the folder stays. Undo is
 * Admin -> Library "Move to" back; the audit line (series.refile, why 'source') names where it came from.
 */
export async function refileOffAdultSource(seriesId: string, from: string | null, theirs: { ref: string; title?: string | null }): Promise<Refiled | null> {
  const [f] = await q<FilingFacts>(`${FACTS_SQL} AND s.id = $1`, [seriesId]);
  if (!f) return null;
  const lists = await adultFilter().catch(() => null);
  if (!lists) return null;
  const kind = offAdultSourceKind(f, from, lists.genres, lists.sources);
  if (!kind || !f.sourceId) return null;
  // Imported lazily: lib/sourceHunt.ts reads seriesIsAdult from this file.
  const { sweepTitleGate } = await import('./sourceHunt.js');
  const gate = await sweepTitleGate(false);
  if (!(await gate(f.sourceId, { sourceId: theirs.ref, source: f.sourceId, title: theirs.title || f.title }).catch(() => false))) return null;
  const to = await firstLibraryOfKind(kind);
  if (!to || to === f.libraryId) return null;
  const ok = await tx(async (qq) => {
    await lockLibrarySaves(qq);
    return (await qq(`UPDATE lib_series SET library_id = $2 WHERE id = $1 AND library_id = $3 AND merged_into IS NULL RETURNING id`, [f.id, to, f.libraryId])).length > 0;
  }).catch(() => false);
  if (!ok) return null;
  const entry: Refiled = { id: f.id, title: f.title, from: f.libraryId, to, why: 'source' };
  libraryChanged();
  await logAudit('series.refile', { detail: { n: 1, moves: [{ ...entry, oldMain: from, main: f.sourceId }] } }).catch(() => {});
  return entry;
}

/** 18+ by the admin's Content rating when set, else by the rule in lib/libraryKind.ts. */
function adultOf(f: FilingFacts, adultGenres: readonly string[], adultSources: readonly string[]): boolean {
  if (f.ageOverride != null) return f.ageOverride >= 18;
  return isExplicitSeries({ genres: [...(f.genres ?? []), ...(f.autoGenres ?? [])], ageRating: f.ageRating, title: f.title, sourceName: f.sourceName,
    sourceAdult: !!f.sourceId && adultSources.includes(f.sourceId.toLowerCase()) }, adultGenres);
}

function trustedType(f: FilingFacts): KnownSeriesType | null {
  if (isKnownSeriesType(f.typeOverride)) return f.typeOverride;
  if (!isKnownSeriesType(f.type)) return null;
  if (f.type === 'comic') return f.sourceId === 'comics' ? 'comic' : null;
  return f.typeFrom === 'anilist' || f.typeFrom === 'source' || f.typeFrom === 'genre' ? f.type : null;
}

const FACTS_SQL = `
  SELECT s.id, s.title, s.library_id AS "libraryId", l.kind AS "libraryKind", l.age_rating AS "libraryAge", s.library_pinned AS pinned,
         s.series_type AS type, s.series_type_from AS "typeFrom", o.series_type AS "typeOverride",
         s.age_rating AS "ageRating", o.age_rating AS "ageOverride", COALESCE(NULLIF(o.genres, '{}'), s.genres) AS genres, s.source_id AS "sourceId",
         ss.name AS "sourceName", CASE WHEN NULLIF(o.genres, '{}') IS NULL THEN m.genres END AS "autoGenres"
    FROM lib_series s JOIN libraries l ON l.id = s.library_id LEFT JOIN series_overrides o ON o.series_id = s.id
         LEFT JOIN series_auto_details m ON m.series_id = s.id LEFT JOIN suwayomi_sources ss ON s.source_id = 'sw:' || ss.source_id
   WHERE s.merged_into IS NULL AND s.deleted_at IS NULL AND NOT s.is_private AND NOT l.managed_private`;

export interface Refiled { id: string; title: string; from: string; to: string; why: 'adult' | 'type' | 'rating' | 'source' }

/** Re-file every shared series (or these), as above. `dryRun` reports what would move and moves nothing. */
export async function refileSeries(o: { ids?: string[]; dryRun?: boolean } = {}): Promise<{ moved: Refiled[]; stuck: Refiled[] }> {
  const rows = await q<FilingFacts>(`${FACTS_SQL}${o.ids ? ' AND s.id = ANY($1::text[])' : ''}`, o.ids ? [o.ids] : []);
  const lists = await adultFilter().catch(() => ({ genres: [] as string[], sources: [] as string[] }));
  const libCache = new Map<LibraryKind, string | null>();
  const target = async (k: LibraryKind) => {
    if (!libCache.has(k)) libCache.set(k, isAdultKind(k) ? await adultLibraryFor(k) : await firstLibraryOfKind(k));
    return libCache.get(k)!;
  };
  const moved: Refiled[] = []; const stuck: Refiled[] = [];
  const adultRule = await anyAdultLibrary();
  for (const f of rows) {
    const r = refileKind(f, lists.genres, lists.sources);
    if (!r || (r.why === 'adult' && !adultRule)) continue;
    const to = await target(r.kind);
    const entry = { id: f.id, title: f.title, from: f.libraryId, to: to ?? `(no ${r.kind} library)`, why: r.why };
    if (!to || to === f.libraryId) { if (!to && r.why === 'adult') stuck.push(entry); continue; }
    if (o.dryRun) { moved.push(entry); continue; }
    const ok = await tx(async (qq) => {
      await lockLibrarySaves(qq);
      const done = await qq(`UPDATE lib_series SET library_id = $2 WHERE id = $1 AND library_id = $3 AND merged_into IS NULL RETURNING id`, [f.id, to, f.libraryId]);
      return done.length > 0;
    }).catch(() => false);
    if (ok) moved.push(entry);
  }
  if (moved.length && !o.dryRun) {
    libraryChanged();
    await logAudit('series.refile', { detail: { n: moved.length, moves: moved.slice(0, 100) } }).catch(() => {});
  }
  return { moved, stuck };
}

let timer: NodeJS.Timeout | null = null;

/** The sweep: a few minutes after boot, then every six hours. */
export function scheduleRefile(log: { info: (m: string) => void; warn: (m: string) => void }): void {
  const run = async () => {
    try {
      const r = await refileSeries();
      if (r.moved.length) log.info(`refile: moved ${r.moved.length} series to the library for their kind`);
      if (r.stuck.length) log.warn(`refile: ${r.stuck.length} 18+ series are in a library that is not 18+ and there is no 18+ library to move them to`);
    } catch (e) { log.warn(`refile: ${(e as Error).message}`); }
  };
  setTimeout(() => { void run(); timer = setInterval(() => void run(), 6 * 3_600_000); timer.unref?.(); }, 3 * 60_000).unref?.();
}

/** One series, in the background: after its type is learned or its details edited. */
export function refileSoon(id: string): void {
  setTimeout(() => { void refileSeries({ ids: [id] }).catch(() => {}); }, 15_000).unref?.(); // after the learner's transaction commits
}

/** The 18+ series among these (by the rule refileKind applies), with their titles. */
async function adultAmong(where: string, params: unknown[]): Promise<{ id: string; title: string }[]> {
  const rows = await q<FilingFacts>(`${FACTS_SQL} AND ${where}`, params);
  const lists = await adultFilter().catch(() => ({ genres: [] as string[], sources: [] as string[] }));
  return rows.filter((f) => adultOf(f, lists.genres, lists.sources)).map((f) => ({ id: f.id, title: f.title }));
}

/** The 18+ series a library holds: it may not drop below 18 while it holds any. */
export const adultSeriesIn = (libraryId: string) => adultAmong('s.library_id = $1', [libraryId]);
// (The library PATCH only asks when a library is being lowered below 18: a server with no 18+ library left loses the rule anyway.)

/** Whether this series is 18+ for filing. */
export async function seriesIsAdult(id: string): Promise<boolean> {
  return (await adultAmong('s.id = $1', [id])).length > 0;
}
