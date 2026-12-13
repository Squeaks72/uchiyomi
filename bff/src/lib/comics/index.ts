// Western comics (fork): follow a comic run issue by issue, know when the next one is out, and fetch it.
//
// A followed run (comic_series) is an ordinary series of this library -- a folder under "Comics/" made by
// followRun, or any series already here -- whose issues are listed in comic_issues:
//   * from Metron or ComicVine (lib/comics/metadata.ts), with store dates months ahead, refreshed twice a day;
//   * or, with neither, just the next number after the highest issue held.
// An issue is `upcoming` until its store date, then `wanted`; `pending` while SABnzbd works on it; `held` once a file
// is in the series; `missing` for a back issue nobody asked for (follow with want = 'all', or "Want" it, to fetch it);
// `ignored` when the admin said so. A `want = 'off'` run is tracked, never fetched.
//
// Every tick (15 minutes) does, in order:
//   1. refresh the issue lists that are due, and settle each issue's state against the files held;
//   2. look at the downloads handed to SABnzbd;
//   3. read the new-post feeds (GetComics, the Internet Archive) and grab any wanted issue among them;
//   4. search for the wanted issues whose time has come (lib/comics/schedule.ts), asking the sources in the admin's
//      order -- the first source with a match wins, its best copy is fetched;
//   5. file whatever a person dropped into the comics drop folder that matches a followed issue;
//   6. on Wednesday afternoon, the New Comic Day digest.
// Everything is announced to the admins (web push) and to the notification targets that asked for `comics`.
import { promises as fs } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { q, one } from '../db';
import { runtime } from '../runtime';
import { tryJobLock } from '../jobLock';
import { newSeriesId } from '../ids';
import { haveNumbers } from '../libraryNumbers';
import { libraryIdFor, libraryRows, setBookDates, setBookMeta } from '../library';
import { firstLibraryOfKind } from '../libraryKind';
import { sanitize } from '../downloader';
import { Params, visibleToAll } from '../visibility';
import { notifyAdmins } from '../push';
import { sendComicNews } from '../notify';
import { comicsConfig, markDigestSent, type ComicsConfig, type SourceName } from './settings';
import { sourceFor, sourcesFor, type Candidate } from './sources';
import { MATCH_SCORE, normNumber, normSeries, parseRelease, releaseGroup, scoreRelease, searchText, type WantedIssue } from './parse';
import { nextTry, releasedBy, comicDay, ymd } from './schedule';
import { cvCover, issueCredits, providersFor, runDetails, runIssues, type Provider } from './metadata';
import { importIssue, kindOf } from './importer';
import { COMICS_SOURCE, parseRunId, runIdOf } from './source';
import { listingRows, replaceListing } from '../seriesListing';
import type { SourceChapter } from '../sources/types';
import { folderForScope, scopeSql, type AddScope } from '../contentScope';

type Log = { info: (m: string) => void; warn: (m: string) => void };

export const COMICS_FOLDER = 'Comics';
const LOCK = 0x636f6d78; // 'comx'
const TICK_MS = 15 * 60_000;
const REFRESH_EVERY_MS = 12 * 3_600_000;
const SEARCHES_PER_TICK = 12;
const TMP = join(process.env.CONFIG_DIR || '/config', 'comics-tmp');

export type IssueState = 'upcoming' | 'wanted' | 'pending' | 'held' | 'missing' | 'ignored';
export type WantMode = 'new' | 'all' | 'off';

interface SeriesRow {
  series_id: string; names: string[]; run_year: number | null; publisher: string | null; metron_id: number | null;
  cv_id: number | null; want: WantMode; auto_fetch: boolean; refreshed_at: string | null; created_at: string; title: string;
}
interface IssueRow {
  id: string; series_id: string; number: string; sort_number: number | null; title: string | null; store_date: string | Date | null;
  state: IssueState; wanted_since: string | null; attempts: number; last_try: string | null; next_try: string | null;
  pending: Record<string, unknown> | null;
}

const SERIES_SQL = `SELECT c.*, s.title FROM comic_series c JOIN lib_series s ON s.id = c.series_id AND ${visibleToAll('s')}`;

const sortOf = (n: string): number | null => { const x = parseFloat(n); return Number.isFinite(x) ? x : null; };

/** The run's names for matching: its own, the series title, without a trailing "(2016)". */
function namesOf(s: Pick<SeriesRow, 'names' | 'title'>): string[] {
  const all = [...(s.names ?? []), s.title].map((n) => n.replace(/\s*\((19|20)\d\d\)\s*$/, '').trim()).filter(Boolean);
  return [...new Set(all)];
}

function wantedOf(s: SeriesRow, i: Pick<IssueRow, 'number' | 'store_date'>): WantedIssue {
  return {
    names: namesOf(s), runYear: s.run_year, number: normNumber(i.number),
    year: ymd(i.store_date) ? Number(ymd(i.store_date)!.slice(0, 4)) : null, kind: 'issue',
  };
}

async function log(issueId: string | null, source: string, title: string, score: number | null, outcome: string, note: string | null) {
  await q('INSERT INTO comic_grabs (issue_id, source, title, score, outcome, note) VALUES ($1,$2,$3,$4,$5,$6)',
    [issueId, source, title.slice(0, 500), score, outcome, note?.slice(0, 500) ?? null]).catch(() => {});
}

// ---------------------------------------------------------------------------------------------------------------
// Following a run

export interface FollowInput {
  /** An existing series to follow; without it a new one is made under Comics/. */
  seriesId?: string;
  title: string;
  year?: number | null;
  publisher?: string | null;
  provider?: Provider | null;
  providerId?: number | null;
  want?: WantMode;
}

export async function followRun(input: FollowInput, log?: Log): Promise<string> {
  const cfg = await comicsConfig();
  let details = input.provider && input.providerId ? await runDetails(cfg, input.provider, input.providerId).catch(() => null) : null;
  const title = (input.title || details?.name || '').trim();
  if (!title) throw new Error('A run needs a name.');
  const year = input.year ?? details?.year ?? null;
  let seriesId = input.seriesId ?? null;
  if (seriesId) {
    const s = await one<{ id: string }>(`SELECT s.id FROM lib_series s WHERE s.id = $1 AND ${visibleToAll('s')}`, [seriesId]);
    if (!s) throw new Error('That series is gone.');
  } else {
    const folder = `${COMICS_FOLDER}/${sanitize(year ? `${title} (${year})` : title)}`;
    const existing = await one<{ id: string }>(`SELECT s.id FROM lib_series s WHERE s.folder = $1 AND ${visibleToAll('s')}`, [folder]);
    if (existing) seriesId = existing.id;
    else {
      // Stamped with the Comics source (lib/comics/source.ts) and monitored, as an add from Discover is: the updater
      // hands such a row to comicsUpdate, and Monitor / Unmonitor in the library pauses its searches.
      const row = await one<{ id: string }>(`INSERT INTO lib_series (id, source, title, summary, web, folder, books_count, library_id, scanned_at, auto_update, source_id, source_series_id)
        VALUES ($1, $2, $3, $4, $5, $6, 0, $7, now(), true, $8, $9) RETURNING id`,
      [newSeriesId(), COMICS_FOLDER, year ? `${title} (${year})` : title, details?.summary ?? null, details?.url ?? null, folder,
        libraryIdFor(folder, await libraryRows()), COMICS_SOURCE, details ? runIdOf(details.provider, details.id) : null]);
      seriesId = row!.id;
    }
  }
  // The admin said it is a comic: type and direction as the admin's own word (they outrank every learned signal).
  await q(`INSERT INTO series_overrides (series_id, series_type, reading_direction) VALUES ($1, 'comic', 'LEFT_TO_RIGHT')
           ON CONFLICT (series_id) DO UPDATE SET series_type = COALESCE(series_overrides.series_type, 'comic'),
             reading_direction = COALESCE(series_overrides.reading_direction, 'LEFT_TO_RIGHT')`, [seriesId]).catch(() => {});
  const metronId = details?.provider === 'metron' ? details.id : null;
  const cvId = details?.provider === 'comicvine' ? details.id : details?.cvId ?? null;
  await q(`INSERT INTO comic_series (series_id, names, run_year, publisher, metron_id, cv_id, want)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (series_id) DO UPDATE SET names = EXCLUDED.names, run_year = EXCLUDED.run_year,
             publisher = COALESCE(EXCLUDED.publisher, comic_series.publisher),
             metron_id = COALESCE(EXCLUDED.metron_id, comic_series.metron_id), cv_id = COALESCE(EXCLUDED.cv_id, comic_series.cv_id),
             want = EXCLUDED.want, refreshed_at = NULL`,
  [seriesId, [title], year, input.publisher ?? details?.publisher ?? null, metronId, cvId, input.want ?? 'new']);
  void refreshRun(seriesId!, cfg).then(() => kickComics(), (e) => (log ?? console).warn(`comics: refreshing ${title} failed: ${(e as Error).message}`));
  details = null;
  return seriesId!;
}

/** What an add from the Comics source (Discover, the add dialog, a request) answers: AddResult's shape (routes/sources.ts). */
export interface ComicAddResult {
  ok: boolean; status: number; error?: string; message?: string; title?: string; folder?: string; chapters?: number;
  started?: boolean; nothing?: boolean; seriesId?: string;
  existing?: { id: string; title: string; source?: string };
}

/**
 * An add from the Comics source: the run becomes a followed series in the add's own scope (its library, owner and
 * privacy, as addSeriesFromSource writes a row), and the add dialog's choice becomes what is wanted --
 *   all issues            want 'all': every released issue is searched for;
 *   the newest / oldest N  want 'new' and those N released issues marked wanted once the issue list is read;
 *   none ("just follow")  want 'new': issues from now on.
 * Issues out after the follow are always wanted (settleRun). Nothing is downloaded here: the comics tick searches,
 * kicked at once.
 */
export async function addComicRun(o: {
  sourceId: string; scope?: AddScope; chapterCount?: number; chapterFrom?: 'oldest' | 'newest' | 'none'; autoUpdate?: boolean; log?: Log;
}): Promise<ComicAddResult> {
  const run = parseRunId(o.sourceId);
  if (!run) return { ok: false, status: 400, error: 'bad_request' };
  const cfg = await comicsConfig();
  if (!cfg.enabled) return { ok: false, status: 403, error: 'disabled', message: 'Comics are switched off (Admin → Settings → Connections → Comics).' };
  const d = await runDetails(cfg, run.provider, run.id).catch(() => null);
  if (!d?.name) return { ok: false, status: 503, error: 'no_title', message: `${run.provider === 'metron' ? 'Metron' : 'ComicVine'} did not return this run just now. Try again in a moment.` };
  if (!d.cover && d.cvId) d.cover = await cvCover(cfg, d.cvId).catch(() => null);
  const title = d.year ? `${d.name} (${d.year})` : d.name;
  const base = `${COMICS_FOLDER}/${sanitize(title)}`;
  // No library named: the first library for comics (Admin -> Libraries -> Automatic adding: Comic), else whichever declares Comics/.
  const scope: AddScope = o.scope ?? { key: 'shared', libraryId: (await firstLibraryOfKind('comic')) ?? libraryIdFor(base, await libraryRows()),
    ownerUserId: null, visibility: 'shared', folderPrefix: '' };
  const folder = await folderForScope(scope, base);
  const p = new Params();
  const there = await one<{ id: string; title: string; followed: boolean }>(
    `SELECT s.id, s.title, EXISTS (SELECT 1 FROM comic_series c WHERE c.series_id = s.id) AS followed FROM lib_series s
      WHERE ((s.source_id = ${p.add(COMICS_SOURCE)} AND s.source_series_id = ${p.add(o.sourceId)}) OR s.folder = ${p.add(folder)})
        AND s.merged_into IS NULL AND ${visibleToAll('s')} AND ${scopeSql('s', scope, p)} LIMIT 1`, p.values);
  if (there?.followed) {
    return { ok: false, status: 409, error: 'duplicate', existing: { id: there.id, title: there.title, source: 'Comics' },
      message: `"${there.title}" is already followed in Comics.` };
  }
  const want: WantMode = o.chapterFrom === 'none' || o.chapterCount ? 'new' : 'all';
  let seriesId = there?.id;
  if (!seriesId) {
    seriesId = (await one<{ id: string }>(
      `INSERT INTO lib_series (id, source, title, summary, author, status, genres, web, folder, books_count, library_id, scanned_at,
                               auto_update, source_id, source_series_id, lang, owner_user_id, is_private)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,0,$10,now(),$11,$12,$13,'en',$14,$15)
       ON CONFLICT (library_id, folder) DO NOTHING RETURNING id`,
      [newSeriesId(), COMICS_FOLDER, title, d.summary ?? null, d.publisher ?? null, d.status ?? null, d.genres ?? [], d.url ?? null, folder,
        scope.libraryId, o.autoUpdate !== false, COMICS_SOURCE, o.sourceId, scope.ownerUserId, scope.visibility === 'private']))?.id;
    if (!seriesId) return { ok: false, status: 409, error: 'busy', message: 'That folder is taken in this library. Try again in a moment.' };
  } else {
    await q(`UPDATE lib_series SET source_id = COALESCE(source_id, $2), source_series_id = COALESCE(source_series_id, $3) WHERE id = $1`,
      [seriesId, COMICS_SOURCE, o.sourceId]);
  }
  if (d.cover) {
    await q(`INSERT INTO series_art (series_id, cover, checked_at) VALUES ($1, $2, NULL)
      ON CONFLICT (series_id) DO UPDATE SET cover = COALESCE(series_art.cover, EXCLUDED.cover)`, [seriesId, d.cover]).catch(() => {});
  }
  await q(`INSERT INTO series_overrides (series_id, series_type, reading_direction) VALUES ($1, 'comic', 'LEFT_TO_RIGHT')
           ON CONFLICT (series_id) DO UPDATE SET series_type = COALESCE(series_overrides.series_type, 'comic'),
             reading_direction = COALESCE(series_overrides.reading_direction, 'LEFT_TO_RIGHT')`, [seriesId]).catch(() => {});
  await q(`INSERT INTO comic_series (series_id, names, run_year, publisher, metron_id, cv_id, want)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (series_id) DO UPDATE SET want = EXCLUDED.want, refreshed_at = NULL`,
  [seriesId, [d.name], d.year, d.publisher, d.provider === 'metron' ? d.id : null, d.cvId, want]);
  const id = seriesId;
  const pick = want === 'new' && o.chapterCount && o.chapterFrom !== 'none' ? { count: o.chapterCount, from: o.chapterFrom ?? 'oldest' } : null;
  void refreshRun(id, cfg)
    .then(async () => { if (pick) await wantSome(id, pick.count, pick.from); })
    .then(() => kickComics(), (e) => (o.log ?? console).warn(`comics: reading the issues of ${title} failed: ${(e as Error).message}`));
  return { ok: true, status: 200, title, folder, seriesId: id, chapters: pick?.count ?? (want === 'all' ? d.issues ?? 0 : 0),
    started: want === 'all' || !!pick, nothing: want === 'new' && !pick };
}

/**
 * A Fetch on the series page (routes/sources.ts /api/sources/fetch) for a comic: the issues with those numbers are
 * wanted now, and searched for at once. How many were not already in the library or on their way.
 */
export async function wantNumbers(seriesId: string, numbers: number[], o: { deletedFile?: boolean } = {}): Promise<number> {
  // `deletedFile`: Fetch again on an issue whose file was deleted on purpose -- its state still says held.
  const r = await q<{ id: string }>(`UPDATE comic_issues SET state = 'wanted', wanted_since = COALESCE(wanted_since, now()), next_try = now(),
              attempts = 0, pending = NULL, updated_at = now()
            WHERE series_id = $1 AND sort_number = ANY($2::real[]) AND state NOT IN (${o.deletedFile ? "'pending'" : "'held', 'pending'"}) RETURNING id`, [seriesId, numbers]);
  if (r.length) kickComics();
  return r.length;
}

/** Mark the oldest / newest `count` released issues not held wanted (an add dialog's "first 10" / "latest 5"). */
async function wantSome(seriesId: string, count: number, from: 'oldest' | 'newest'): Promise<void> {
  await q(`UPDATE comic_issues SET state = 'wanted', wanted_since = now(), next_try = now(), updated_at = now()
            WHERE id IN (SELECT id FROM comic_issues WHERE series_id = $1 AND state IN ('missing', 'wanted')
                          ORDER BY sort_number ${from === 'newest' ? 'DESC' : 'ASC'} NULLS LAST LIMIT $2)`, [seriesId, count]);
}

export async function unfollowRun(seriesId: string): Promise<void> {
  await q('DELETE FROM comic_series WHERE series_id = $1', [seriesId]);
}

export async function setRunOptions(seriesId: string, o: { want?: WantMode; names?: string[]; runYear?: number | null; metronId?: number | null; cvId?: number | null }): Promise<void> {
  const sets: string[] = []; const vals: unknown[] = [seriesId];
  const set = (c: string, v: unknown) => { vals.push(v); sets.push(`${c} = $${vals.length}`); };
  if (o.want) set('want', o.want);
  if (o.names) set('names', o.names.map((n) => n.trim()).filter(Boolean));
  if (o.runYear !== undefined) set('run_year', o.runYear);
  if (o.metronId !== undefined) set('metron_id', o.metronId);
  if (o.cvId !== undefined) set('cv_id', o.cvId);
  if (!sets.length) return;
  await q(`UPDATE comic_series SET ${sets.join(', ')}, refreshed_at = NULL WHERE series_id = $1`, vals);
  await refreshRun(seriesId).catch(() => {});
}

// ---------------------------------------------------------------------------------------------------------------
// Issue lists and states

/** Read a run's issue list again (or, without a provider, the next number) and settle every issue's state. */
export async function refreshRun(seriesId: string, cfg?: ComicsConfig): Promise<{ issues: number; note: string }> {
  cfg ??= await comicsConfig();
  const s = await one<SeriesRow>(`${SERIES_SQL} WHERE c.series_id = $1`, [seriesId]);
  if (!s) return { issues: 0, note: 'not followed' };
  let note = 'no issue list (Metron or ComicVine not set up, or the run not matched): watching for the next number';
  const providers = providersFor(cfg);
  const pick: { p: Provider; id: number } | null =
    s.metron_id && providers.includes('metron') ? { p: 'metron', id: s.metron_id }
    : s.cv_id && providers.includes('comicvine') ? { p: 'comicvine', id: s.cv_id } : null;
  let count = 0;
  if (pick) {
    try {
      const list = await runIssues(cfg, pick.p, pick.id);
      for (const i of list) {
        if (!i.number) continue;
        await q(`INSERT INTO comic_issues (series_id, number, sort_number, title, store_date, cover_url, metron_id, cv_id)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
                 ON CONFLICT (series_id, number) DO UPDATE SET title = COALESCE(EXCLUDED.title, comic_issues.title),
                   store_date = COALESCE(EXCLUDED.store_date, comic_issues.store_date), cover_url = COALESCE(EXCLUDED.cover_url, comic_issues.cover_url),
                   metron_id = COALESCE(EXCLUDED.metron_id, comic_issues.metron_id), cv_id = COALESCE(EXCLUDED.cv_id, comic_issues.cv_id),
                   sort_number = EXCLUDED.sort_number, updated_at = now()`,
        [seriesId, i.number, sortOf(i.number), i.title, i.storeDate, i.cover, i.metronId, i.cvId]);
        count++;
      }
      note = `${count} issues from ${pick.p === 'metron' ? 'Metron' : 'ComicVine'}`;
    } catch (e) {
      note = `${pick.p} failed: ${(e as Error).message}`;
    }
  }
  await settleRun(s, !pick);
  await q('UPDATE comic_series SET refreshed_at = now(), refresh_note = $2 WHERE series_id = $1', [seriesId, note]);
  await writeComicListing(seriesId).catch(() => {});
  if (pick?.p === 'metron') await fillRunMeta(cfg, seriesId, pick.id).catch((e) => console.warn(`comics: metadata for ${s.title}: ${(e as Error).message}`));
  await stampIssues(seriesId).catch(() => {});
  return { issues: count, note };
}

/**
 * Every issue's state against the files held and the calendar. Held numbers become `held`; a released issue becomes
 * `wanted` when the run wants it (all of them, or -- `new` -- those out since the run was followed), else `missing`;
 * a future one `upcoming`. `pending` and `ignored` are left alone. With no issue list, the number after the highest
 * held is kept on the list as wanted.
 */
async function settleRun(s: SeriesRow, noList: boolean): Promise<void> {
  const held = new Set((await haveNumbers(s.series_id)).map((n) => String(n)));
  const now = new Date();
  if (noList) {
    const top = Math.max(0, ...[...held].map(Number).filter((n) => Number.isInteger(n)));
    const next = String(top + 1);
    await q(`INSERT INTO comic_issues (series_id, number, sort_number, state, wanted_since)
             VALUES ($1, $2, $3, $4, now()) ON CONFLICT (series_id, number) DO NOTHING`,
    [s.series_id, next, top + 1, s.want === 'off' ? 'upcoming' : 'wanted']);
  }
  const issues = await q<IssueRow>('SELECT * FROM comic_issues WHERE series_id = $1', [s.series_id]);
  const followed = new Date(s.created_at).getTime() - 7 * 86_400_000;
  for (const i of issues) {
    const n = sortOf(i.number);
    let state: IssueState = i.state;
    if (n !== null && held.has(String(n))) state = 'held';
    else if (i.state === 'pending' || i.state === 'ignored') continue;
    else if (i.store_date && !releasedBy(i.store_date, now)) state = 'upcoming';
    else if (s.want === 'off') state = i.store_date ? 'missing' : 'upcoming';
    else if (i.state === 'wanted') state = 'wanted';
    else if (s.want === 'all') state = 'wanted';
    else if (!i.store_date) state = noList ? 'wanted' : 'missing';
    else state = new Date(`${ymd(i.store_date)}T12:00:00Z`).getTime() >= followed ? 'wanted' : 'missing';
    if (state === i.state) continue;
    await q(`UPDATE comic_issues SET state = $2, updated_at = now(),
               wanted_since = CASE WHEN $2 = 'wanted' THEN COALESCE(wanted_since, now()) ELSE wanted_since END,
               next_try = CASE WHEN $2 = 'wanted' THEN COALESCE(next_try, now()) ELSE next_try END,
               pending = CASE WHEN $2 = 'held' THEN NULL ELSE pending END
             WHERE id = $1`, [i.id, state]);
  }
}

/**
 * The released issues as the series' listing (lib/seriesListing.ts), so the series page shows the issues not in the
 * library as it shows any source's missing chapters -- with the same Fetch, which for a comic marks the issue wanted
 * (routes/sources.ts /api/sources/fetch). An announced issue is not listed: nobody can have it yet.
 */
/** Metron's status words in the library's vocabulary (lib/komgaDto.ts komgaStatus reads these). */
function runStatus(s: string | null | undefined): string | null {
  const v = (s ?? '').toLowerCase();
  if (!v) return null;
  if (v.includes('hiatus')) return 'HIATUS';
  if (v.includes('cancel')) return 'CANCELLED';
  if (v.includes('complete') || v.includes('ended') || v.includes('finished')) return 'COMPLETED';
  if (v.includes('ongoing')) return 'ONGOING';
  return null;
}

/**
 * The run's details from Metron as series overrides (the layer a scan never overwrites -- the archives' ComicInfo
 * would otherwise rename the series after its first file and blank its summary), each filled only where nobody has
 * set one: "Name (Year)", the description, writers then artists of the newest released issue, genres, status.
 * Read again monthly, so a run that ends picks up its status.
 */
async function fillRunMeta(cfg: ComicsConfig, seriesId: string, metronId: number): Promise<void> {
  const due = await one<{ ok: boolean }>(`SELECT (meta_at IS NULL OR meta_at < now() - interval '30 days') AS ok FROM comic_series WHERE series_id = $1`, [seriesId]);
  if (!due?.ok) return;
  const d = await runDetails(cfg, 'metron', metronId);
  if (!d) return;
  const newest = await one<{ metron_id: number }>(
    `SELECT metron_id FROM comic_issues WHERE series_id = $1 AND metron_id IS NOT NULL AND state <> 'upcoming'
      ORDER BY sort_number DESC NULLS LAST LIMIT 1`, [seriesId]);
  const credits = newest ? await issueCredits(cfg, newest.metron_id).catch(() => null) : null;
  const people = [...(credits?.writers ?? []), ...(credits?.artists ?? [])].filter((p, k, a) => a.indexOf(p) === k).slice(0, 4);
  const title = d.name ? (d.year ? `${d.name} (${d.year})` : d.name) : null;
  await q(`INSERT INTO series_overrides (series_id, title, summary, author, genres, status) VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (series_id) DO UPDATE SET
             title = COALESCE(NULLIF(series_overrides.title, ''), EXCLUDED.title),
             summary = COALESCE(NULLIF(series_overrides.summary, ''), EXCLUDED.summary),
             author = COALESCE(NULLIF(series_overrides.author, ''), EXCLUDED.author),
             genres = CASE WHEN COALESCE(cardinality(series_overrides.genres), 0) = 0 THEN EXCLUDED.genres ELSE series_overrides.genres END,
             status = CASE WHEN series_overrides.status IS NULL OR series_overrides.status IN ('ONGOING', 'HIATUS', 'COMPLETED', 'CANCELLED')
                           THEN COALESCE(EXCLUDED.status, series_overrides.status) ELSE series_overrides.status END,
             updated_at = now()`,
  [seriesId, title, d.summary || null, people.length ? people.join(', ') : null, d.genres?.length ? d.genres : null, runStatus(d.status)]);
  await q('UPDATE comic_series SET meta_at = now() WHERE series_id = $1', [seriesId]);
}

/** Every held issue gets its store date as its release date and the issue's name as its chapter name (where it has none). */
async function stampIssues(seriesId: string): Promise<void> {
  const s = await one<{ folder: string }>('SELECT folder FROM lib_series WHERE id = $1', [seriesId]);
  if (!s) return;
  const rows = await q<{ sort_number: number; store_date: string | null; title: string | null }>(
    `SELECT sort_number, store_date::text AS store_date, title FROM comic_issues WHERE series_id = $1 AND state = 'held' AND sort_number IS NOT NULL`, [seriesId]);
  await setBookDates(s.folder, rows.filter((r) => r.store_date).map((r) => ({ number: Number(r.sort_number), publishedAt: `${r.store_date}T05:00:00Z` })));
  const named = rows.filter((r) => r.title);
  if (named.length) {
    await q(`UPDATE lib_books b SET chapter_name = v.name
               FROM unnest($2::real[], $3::text[]) AS v(n, name), lib_series s
              WHERE s.folder = $1 AND b.series_id = s.id AND b.number = v.n AND b.pruned_at IS NULL
                AND (b.chapter_name IS NULL OR b.chapter_name = '') AND b.chapter_name_source IS NULL`,
    [s.folder, named.map((r) => Number(r.sort_number)), named.map((r) => r.title)]);
  }
}

async function writeComicListing(seriesId: string): Promise<void> {
  const rows = await q<{ id: string; number: string; sort_number: number | null; title: string | null; store_date: string | null }>(
    `SELECT id, number, sort_number, title, store_date::text AS store_date FROM comic_issues
      WHERE series_id = $1 AND state <> 'upcoming' AND sort_number IS NOT NULL ORDER BY sort_number`, [seriesId]);
  const chapters: SourceChapter[] = rows.map((r) => ({
    sourceId: `issue:${r.id}`, source: COMICS_SOURCE, number: Number(r.sort_number), lang: 'en',
    ...(r.title ? { title: r.title } : {}),
    ...(ymd(r.store_date) ? { publishedAt: `${ymd(r.store_date)}T05:00:00Z` } : {}),
  }));
  await replaceListing(seriesId, listingRows(chapters, chapters, new Set(), COMICS_SOURCE));
}

/** The admin's hand on one issue: want it now, ignore it, or put it back to what the calendar says. */
export async function setIssueState(issueId: string, action: 'want' | 'ignore' | 'reset'): Promise<void> {
  if (action === 'want') {
    await q(`UPDATE comic_issues SET state = 'wanted', wanted_since = now(), next_try = now(), attempts = 0, updated_at = now()
              WHERE id = $1 AND state <> 'held'`, [issueId]);
  } else if (action === 'ignore') {
    await q(`UPDATE comic_issues SET state = 'ignored', updated_at = now() WHERE id = $1 AND state <> 'held'`, [issueId]);
  } else {
    await q(`UPDATE comic_issues SET state = 'missing', updated_at = now() WHERE id = $1 AND state IN ('ignored', 'wanted')`, [issueId]);
    const r = await one<{ series_id: string }>('SELECT series_id FROM comic_issues WHERE id = $1', [issueId]);
    const s = r ? await one<SeriesRow>(`${SERIES_SQL} WHERE c.series_id = $1`, [r.series_id]) : null;
    if (s) await settleRun(s, !s.metron_id && !s.cv_id);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Searching and grabbing

export interface ScoredCandidate extends Candidate { score: number; reason: string }

/** Ask every source (or one) for an issue; each answer scored. Errors are reported per source, never thrown. */
export async function searchIssue(issueId: string, only?: SourceName): Promise<{ results: ScoredCandidate[]; errors: Record<string, string> }> {
  const cfg = await comicsConfig();
  const i = await one<IssueRow>('SELECT * FROM comic_issues WHERE id = $1', [issueId]);
  if (!i) return { results: [], errors: { issue: 'gone' } };
  const s = await one<SeriesRow>(`${SERIES_SQL} WHERE c.series_id = $1`, [i.series_id]);
  if (!s) return { results: [], errors: { series: 'not followed' } };
  const want = wantedOf(s, i);
  const results: ScoredCandidate[] = [];
  const errors: Record<string, string> = {};
  const srcs = only ? [sourceFor(cfg, only)] : sourcesFor(cfg);
  for (const src of srcs) {
    try {
      for (const c of await candidatesFor(src.name, src.search.bind(src), want)) {
        const v = scoreRelease(parseRelease(c.title), want);
        results.push({ ...c, score: v.score, reason: v.reason });
      }
    } catch (e) {
      errors[src.name] = (e as Error).message;
    }
  }
  return { results, errors };
}

/** A source's results for an issue: the plain search first, then the zero-padded spelling ("Batman 016") if that found nothing. */
async function candidatesFor(_name: string, search: (t: string) => Promise<Candidate[]>, want: WantedIssue): Promise<Candidate[]> {
  const seen = new Map<string, Candidate>();
  for (const text of [searchText(want), searchText(want, { pad: 3, year: false })]) {
    for (const c of await search(text)) seen.set(c.key, c);
    if ([...seen.values()].some((c) => scoreRelease(c.title, want).score >= MATCH_SCORE)) break;
  }
  return [...seen.values()];
}

/** Fetch one release for an issue: imported now, or handed on (pending). Throws with the reason on failure. */
export async function grab(issueId: string, c: Candidate, score: number | null = null): Promise<'held' | 'pending'> {
  const cfg = await comicsConfig();
  const i = await one<IssueRow & { series_title: string }>(
    `SELECT i.*, s.title AS series_title FROM comic_issues i JOIN lib_series s ON s.id = i.series_id WHERE i.id = $1`, [issueId]);
  if (!i) throw new Error('the issue is gone');
  const src = sourceFor(cfg, c.source);
  await fs.mkdir(TMP, { recursive: true });
  const tmp = join(TMP, `${randomBytes(8).toString('hex')}.part`);
  try {
    const got = await src.fetch(c, tmp);
    if (got.kind === 'pending') {
      await q(`UPDATE comic_issues SET state = 'pending', pending = $2, last_note = $3, updated_at = now() WHERE id = $1`,
        [issueId, { source: c.source, title: c.title, ...got.pending }, got.note]);
      await log(issueId, c.source, c.title, score, 'sent', got.note);
      return 'pending';
    }
    const r = await importIssue(i.series_id, i.number, got.file);
    if (!r.ok) throw new Error(r.note);
    await landed(i, c.source, c.title, score, r.bookId);
    return 'held';
  } finally {
    await fs.rm(tmp, { force: true }).catch(() => {});
  }
}

async function landed(i: IssueRow & { series_title: string }, source: string, title: string, score: number | null, bookId: string | null) {
  await q(`UPDATE comic_issues SET state = 'held', book_id = $2, pending = NULL, last_note = $3, updated_at = now() WHERE id = $1`,
    [i.id, bookId, `imported from ${source}`]);
  await log(i.id, source, title, score, 'imported', null);
  const folder = (await one<{ folder: string }>('SELECT folder FROM lib_series WHERE id = $1', [i.series_id]))?.folder;
  const date = ymd(i.store_date);
  if (folder && i.sort_number != null) {
    await setBookMeta(folder, [{ number: Number(i.sort_number), scanlator: releaseGroup(title) ?? undefined, source: COMICS_SOURCE, title: i.title ?? undefined }]).catch(() => {});
    if (date) await setBookDates(folder, [{ number: Number(i.sort_number), publishedAt: `${date}T05:00:00Z` }]).catch(() => {});
  }
  // A back issue filling in a run is not news: only issues out in the last two weeks are announced.
  if (date && Date.now() - new Date(`${date}T12:00:00Z`).getTime() > 14 * 86_400_000) return;
  const name = `${i.series_title} #${i.number}`;
  await notifyAdmins(name, `New issue in your library (from ${sourceLabel(source)}).`, `/series/?id=${encodeURIComponent(i.series_id)}`, 'comics').catch(() => {});
  await sendComicNews(`${name} is in your library.`, [{ id: i.series_id, title: i.series_title, added: 1 }]).catch(() => {});
}

const sourceLabel = (s: string) => ({ getcomics: 'GetComics', archive: 'the Internet Archive', libgen: 'Libgen', usenet: 'Usenet', inbox: 'the comics drop folder' }[s] ?? s);

/** Search for one wanted issue and fetch the best match (the first source with a match wins). The issue's ladder moves on. */
async function hunt(i: IssueRow, s: SeriesRow, cfg: ComicsConfig): Promise<string> {
  const want = wantedOf(s, i);
  const tried: string[] = [];
  for (const src of sourcesFor(cfg)) {
    let found: ScoredCandidate[] = [];
    try {
      found = (await candidatesFor(src.name, src.search.bind(src), want))
        .map((c) => ({ ...c, ...scoreRelease(parseRelease(c.title), want) }))
        .filter((c) => c.score >= MATCH_SCORE)
        .sort((a, b) => b.score - a.score);
    } catch (e) {
      tried.push(`${src.label}: ${(e as Error).message}`);
      continue;
    }
    if (!found.length) { tried.push(`${src.label}: nothing`); continue; }
    for (const c of found.slice(0, 3)) {
      try {
        const how = await grab(i.id, c, c.score);
        return how === 'held' ? `imported from ${src.label}` : `sent to ${src.label}`;
      } catch (e) {
        await log(i.id, c.source, c.title, c.score, 'failed', (e as Error).message);
        tried.push(`${src.label}: ${(e as Error).message}`);
      }
    }
  }
  return tried.join('; ') || 'no source is set up';
}

async function searchDue(cfg: ComicsConfig, logger: Log): Promise<void> {
  const due = await q<IssueRow & { series_id: string }>(
    `SELECT i.* FROM comic_issues i JOIN comic_series c ON c.series_id = i.series_id
       JOIN lib_series s ON s.id = i.series_id AND s.auto_update AND ${visibleToAll('s')}
      WHERE i.state = 'wanted' AND c.want <> 'off' AND c.auto_fetch AND (i.next_try IS NULL OR i.next_try <= now())
      ORDER BY i.store_date DESC NULLS LAST, i.next_try NULLS FIRST LIMIT $1`, [SEARCHES_PER_TICK]);
  for (const i of due) {
    if (runtime.stopping) return;
    const s = await one<SeriesRow>(`${SERIES_SQL} WHERE c.series_id = $1`, [i.series_id]);
    if (!s) continue;
    const note = await hunt(i, s, cfg).catch((e) => `search failed: ${(e as Error).message}`);
    const now = new Date();
    const after = await one<{ state: IssueState }>('SELECT state FROM comic_issues WHERE id = $1', [i.id]);
    if (after?.state === 'wanted') {
      const since = new Date(ymd(i.store_date) ? `${ymd(i.store_date)}T05:00:00Z` : (i.wanted_since ?? now.toISOString()));
      const next = nextTry(since, i.attempts + 1, now, now);
      await q(`UPDATE comic_issues SET attempts = attempts + 1, last_try = now(), next_try = $2, last_note = $3, updated_at = now() WHERE id = $1`,
        [i.id, next, note.slice(0, 500)]);
    } else {
      await q('UPDATE comic_issues SET attempts = attempts + 1, last_try = now() WHERE id = $1', [i.id]);
    }
    logger.info(`comics: ${s.title} #${i.number}: ${note}`);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// SABnzbd hand-offs

async function pollPending(cfg: ComicsConfig, logger: Log): Promise<void> {
  const rows = await q<IssueRow & { series_title: string }>(
    `SELECT i.*, s.title AS series_title FROM comic_issues i JOIN lib_series s ON s.id = i.series_id WHERE i.state = 'pending'`);
  for (const i of rows) {
    const p = i.pending ?? {};
    const src = sourceFor(cfg, String(p.source) as SourceName);
    if (!src.poll) { await q(`UPDATE comic_issues SET state = 'wanted', pending = NULL WHERE id = $1`, [i.id]); continue; }
    let r;
    try { r = await src.poll(p); } catch (e) { logger.warn(`comics: polling ${i.series_title} #${i.number}: ${(e as Error).message}`); continue; }
    if (r.state === 'waiting') { await q('UPDATE comic_issues SET last_note = $2 WHERE id = $1', [i.id, r.note ?? null]); continue; }
    if (r.state === 'done' && r.file) {
      const imp = await importIssue(i.series_id, i.number, r.file);
      if (imp.ok) {
        await landed(i, String(p.source), String(p.title ?? ''), null, imp.bookId);
        if (r.cleanup) await removeJobFolder(r.cleanup, cfg.sabCategory);
        continue;
      }
      if (imp.retry) continue;
      r = { state: 'failed' as const, note: imp.note };
    }
    await log(i.id, String(p.source), String(p.title ?? ''), null, 'failed', r.note ?? null);
    await q(`UPDATE comic_issues SET state = 'wanted', pending = NULL, last_note = $2, next_try = now() + interval '1 hour', updated_at = now() WHERE id = $1`,
      [i.id, r.note ?? 'failed']);
  }
}

/**
 * A finished SABnzbd job folder, removed once its comic is filed. Only ever a job's own folder: one level inside a
 * folder named after the comics category (`.../complete/comics/<job>`), at least four levels deep -- never the
 * category folder, a share or a library.
 */
export function isJobFolder(dir: string, category: string): boolean {
  const d = resolve(dir);
  const parts = d.split('/').filter(Boolean);
  return parts.length >= 4 && parts[parts.length - 2] === category && !!category && !/^\.+$/.test(parts[parts.length - 1]);
}
async function removeJobFolder(dir: string, category: string): Promise<void> {
  if (!isJobFolder(dir, category)) return;
  await fs.rm(resolve(dir), { recursive: true, force: true }).catch(() => {});
}

// ---------------------------------------------------------------------------------------------------------------
// Feeds: the newest posts, matched against everything wanted

async function readFeeds(cfg: ComicsConfig, logger: Log): Promise<void> {
  const wanted = await q<IssueRow & { series_title: string }>(
    `SELECT i.*, s.title AS series_title FROM comic_issues i JOIN comic_series c ON c.series_id = i.series_id
       JOIN lib_series s ON s.id = i.series_id AND s.auto_update AND ${visibleToAll('s')}
      WHERE i.state = 'wanted' AND c.want <> 'off' AND c.auto_fetch`);
  const runs = new Map<string, SeriesRow>();
  for (const r of await q<SeriesRow>(SERIES_SQL)) runs.set(r.series_id, r);
  for (const src of sourcesFor(cfg)) {
    if (!src.latest || runtime.stopping) continue;
    let items: Candidate[];
    try { items = await src.latest(); } catch (e) { logger.warn(`comics: ${src.label} feed: ${(e as Error).message}`); continue; }
    for (const c of items) {
      const fresh = await one<{ item: string }>(
        'INSERT INTO comic_feed_seen (source, item) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING item', [src.name, c.key]);
      if (!fresh) continue;
      const parsed = parseRelease(c.title);
      let best: { i: IssueRow & { series_title: string }; score: number } | null = null;
      for (const i of wanted) {
        const s = runs.get(i.series_id);
        if (!s) continue;
        const v = scoreRelease(parsed, wantedOf(s, i));
        if (v.score >= MATCH_SCORE && (!best || v.score > best.score)) best = { i, score: v.score };
      }
      if (!best) continue;
      try {
        await grab(best.i.id, c, best.score);
        logger.info(`comics: ${best.i.series_title} #${best.i.number} found in the ${src.label} feed`);
      } catch (e) {
        await log(best.i.id, src.name, c.title, best.score, 'failed', (e as Error).message);
      }
    }
  }
  await q(`DELETE FROM comic_feed_seen WHERE seen_at < now() - interval '90 days'`).catch(() => {});
}

// ---------------------------------------------------------------------------------------------------------------
// The comics drop folder

/** File the comics dropped into the drop folder (Admin → Comics; off when none is set) that are an issue of a followed run. Anything else stays where it is. */
export async function scanInbox(logger?: Log, cfg?: ComicsConfig): Promise<{ filed: number; left: string[] }> {
  const left: string[] = [];
  let filed = 0;
  cfg ??= await comicsConfig();
  const INBOX = cfg.inboxDir;
  if (!INBOX) return { filed, left };
  let names: string[];
  try { names = (await fs.readdir(INBOX, { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name); }
  catch { return { filed, left }; }
  const runs = await q<SeriesRow>(SERIES_SQL);
  for (const name of names) {
    if (!/\.(cbz|cbr|cb7|zip|rar|pdf)$/i.test(name)) continue;
    const abs = join(INBOX, name);
    const st = await fs.stat(abs).catch(() => null);
    if (!st || Date.now() - st.mtimeMs < 60_000) continue; // still being written
    const parsed = parseRelease(name);
    let hit: { s: SeriesRow; number: string; score: number } | null = null;
    for (const s of runs) {
      if (!parsed.number) break;
      const v = scoreRelease(parsed, { names: namesOf(s), runYear: s.run_year, number: parsed.number, year: null, kind: 'issue' });
      if (v.score >= MATCH_SCORE && (!hit || v.score > hit.score)) hit = { s, number: parsed.number, score: v.score };
    }
    if (!hit || !(await kindOf(abs).catch(() => null))) { left.push(name); continue; }
    await q(`INSERT INTO comic_issues (series_id, number, sort_number, state) VALUES ($1, $2, $3, 'missing') ON CONFLICT DO NOTHING`,
      [hit.s.series_id, hit.number, sortOf(hit.number)]);
    const i = await one<IssueRow & { series_title: string }>(
      `SELECT i.*, s.title AS series_title FROM comic_issues i JOIN lib_series s ON s.id = i.series_id WHERE i.series_id = $1 AND i.number = $2`,
      [hit.s.series_id, hit.number]);
    if (!i || i.state === 'held') { left.push(name); continue; }
    const r = await importIssue(hit.s.series_id, hit.number, abs);
    if (r.ok) { await landed(i, 'inbox', name, hit.score, r.bookId); filed++; }
    else { left.push(name); logger?.warn(`comics: ${name} not filed: ${r.note}`); }
  }
  return { filed, left };
}

// ---------------------------------------------------------------------------------------------------------------
// New Comic Day

/** Wednesday from 14:00 UTC, once: what of the followed runs is out today, held or still looked for. */
async function maybeDigest(cfg: ComicsConfig): Promise<void> {
  const now = new Date();
  const day = comicDay(now);
  if (now.getUTCDay() !== 3 || now.getUTCHours() < 14 || cfg.digestSentFor === day) return;
  const rows = await q<{ title: string; number: string; state: IssueState; series_id: string }>(
    `SELECT s.title, i.number, i.state, i.series_id FROM comic_issues i JOIN lib_series s ON s.id = i.series_id
      WHERE i.store_date = $1::date ORDER BY s.title, i.sort_number`, [day]);
  await markDigestSent(day);
  if (!rows.length) return;
  const have = rows.filter((r) => r.state === 'held');
  const looking = rows.filter((r) => r.state !== 'held');
  const line = (r: { title: string; number: string }) => `${r.title} #${r.number}`;
  const body = [
    have.length ? `In your library: ${have.map(line).join(', ')}.` : '',
    looking.length ? `Still looking: ${looking.map(line).join(', ')}.` : '',
  ].filter(Boolean).join(' ');
  await notifyAdmins(`New Comic Day: ${rows.length} issue${rows.length === 1 ? '' : 's'}`, body, '/comics/', 'comics').catch(() => {});
  const series = [...new Map(rows.map((r) => [r.series_id, { id: r.series_id, title: r.title, added: rows.filter((x) => x.series_id === r.series_id && x.state === 'held').length }])).values()];
  await sendComicNews(`New Comic Day. ${body}`, series).catch(() => {});
}

// ---------------------------------------------------------------------------------------------------------------
// The tick

export async function comicsTick(logger: Log): Promise<void> {
  const cfg = await comicsConfig();
  if (!cfg.enabled) return;
  const release = await tryJobLock(LOCK);
  if (!release) return;
  try {
    const due = await q<{ series_id: string }>(
      `SELECT c.series_id FROM comic_series c JOIN lib_series s ON s.id = c.series_id AND ${visibleToAll('s')}
        WHERE c.refreshed_at IS NULL OR c.refreshed_at < now() - ($1 || ' milliseconds')::interval
        ORDER BY c.refreshed_at NULLS FIRST LIMIT 8`, [String(REFRESH_EVERY_MS)]);
    for (const r of due) if (!runtime.stopping) await refreshRun(r.series_id, cfg).catch((e) => logger.warn(`comics: refresh: ${(e as Error).message}`));
    // Settle the runs not refreshed this tick too: a release date passing, a file arriving by another way.
    for (const s of await q<SeriesRow>(SERIES_SQL)) {
      if (runtime.stopping) return;
      if (!due.some((d) => d.series_id === s.series_id)) await settleRun(s, !s.metron_id && !s.cv_id).catch(() => {});
    }
    await pollPending(cfg, logger);
    await readFeeds(cfg, logger);
    await searchDue(cfg, logger);
    await scanInbox(logger, cfg);
    await maybeDigest(cfg);
  } finally {
    await release();
  }
}

// Unmonitored in the library (lib_series.auto_update off) means no searching: the two queries above join on it.

/**
 * The updater's visit to a series of the Comics source (lib/updater.ts visitSeries): such a series has no chapter list
 * to download from, so the visit goes here. A person's Check now / Fetch reads the issue list again and searches for
 * every wanted issue at once; the unattended sweep leaves the timing to the comics tick, which keeps the retry ladder.
 * `available` is the issues out so far, as the series sheet counts a source's chapters.
 */
export async function comicsUpdate(seriesId: string, unattended: boolean): Promise<{ outcome: 'ok' | 'off' | 'source_error'; available: number; asked: boolean }> {
  const cfg = await comicsConfig();
  if (!cfg.enabled) return { outcome: 'off', available: 0, asked: false };
  const followed = await one<{ refreshed_at: string | null }>('SELECT refreshed_at FROM comic_series WHERE series_id = $1', [seriesId]);
  let asked = false;
  let outcome: 'ok' | 'source_error' = 'ok';
  if (followed && !unattended) {
    const r = await refreshRun(seriesId, cfg).catch((e) => ({ issues: 0, note: `failed: ${(e as Error).message}` }));
    asked = true;
    if (/failed/.test(r.note)) outcome = 'source_error';
    await q(`UPDATE comic_issues SET next_try = now(), updated_at = now() WHERE series_id = $1 AND state = 'wanted'`, [seriesId]);
    kickComics();
  }
  const n = await one<{ n: number }>(`SELECT count(*)::int AS n FROM comic_issues WHERE series_id = $1 AND state <> 'upcoming'`, [seriesId]);
  return { outcome, available: n?.n ?? 0, asked };
}

let tickLog: Log | null = null;
let ticking = false;
let again = false;

async function runTick(): Promise<void> {
  if (!tickLog) return;
  ticking = true;
  try {
    do { again = false; await comicsTick(tickLog); } while (again && !runtime.stopping);
  } catch (e) {
    tickLog.warn(`comics: ${(e as Error).message}`);
  } finally {
    ticking = false;
  }
}

/**
 * Run a tick now -- after an add, a refresh, "Check now" -- rather than up to TICK_MS later. A tick already running is
 * asked to go round once more. Only in the process that runs the schedule; elsewhere the next scheduled tick sees it.
 */
export function kickComics(): void {
  if (!tickLog || runtime.stopping) return;
  if (ticking) { again = true; return; }
  void runTick();
}

export function scheduleComics(logger: Log): void {
  tickLog = logger;
  const run = () => {
    if (runtime.stopping) return;
    void runTick().finally(() => {
      if (!runtime.stopping) setTimeout(run, TICK_MS).unref();
    });
  };
  setTimeout(run, 4 * 60_000).unref();
}

// ---------------------------------------------------------------------------------------------------------------
// What the pages show

export async function runsOverview(onlySeries?: string) {
  return q(`SELECT c.series_id AS "seriesId", s.title, c.names, c.run_year AS "runYear", c.publisher, c.metron_id AS "metronId",
                   c.cv_id AS "cvId", c.want, c.refreshed_at AS "refreshedAt", c.refresh_note AS "refreshNote",
                   count(i.*) FILTER (WHERE i.state = 'held')::int AS held,
                   count(i.*) FILTER (WHERE i.state = 'wanted')::int AS wanted,
                   count(i.*) FILTER (WHERE i.state = 'pending')::int AS pending,
                   count(i.*) FILTER (WHERE i.state = 'missing')::int AS missing,
                   (min(i.store_date) FILTER (WHERE i.state = 'upcoming'))::text AS "nextDate",
                   (array_agg(i.number ORDER BY i.store_date) FILTER (WHERE i.state = 'upcoming'))[1] AS "nextNumber"
              FROM comic_series c JOIN lib_series s ON s.id = c.series_id AND ${visibleToAll('s')}
              LEFT JOIN comic_issues i ON i.series_id = c.series_id
             WHERE $1::text IS NULL OR c.series_id = $1
             GROUP BY c.series_id, s.title ORDER BY s.title`, [onlySeries ?? null]);
}

export async function runIssuesView(seriesId: string) {
  return q(`SELECT id, number, title, store_date::text AS "storeDate", state, attempts, last_try AS "lastTry", next_try AS "nextTry",
                   last_note AS "lastNote", cover_url AS "cover", book_id AS "bookId"
              FROM comic_issues WHERE series_id = $1 ORDER BY sort_number NULLS LAST, number`, [seriesId]);
}

/** The calendar: issues of followed runs out from `from` for `days` days, and the wanted ones still missing. */
export async function calendar(from: string, days: number) {
  const upcoming = await q(`SELECT i.id, i.series_id AS "seriesId", s.title, i.number, i.store_date::text AS "storeDate", i.state
                              FROM comic_issues i JOIN lib_series s ON s.id = i.series_id
                             WHERE i.store_date >= $1::date AND i.store_date < $1::date + $2::int
                             ORDER BY i.store_date, s.title, i.sort_number`, [from, days]);
  const wanted = await q(`SELECT i.id, i.series_id AS "seriesId", s.title, i.number, i.store_date::text AS "storeDate", i.state, i.attempts,
                                 i.next_try AS "nextTry", i.last_note AS "lastNote"
                            FROM comic_issues i JOIN lib_series s ON s.id = i.series_id
                           WHERE i.state IN ('wanted', 'pending') ORDER BY i.store_date DESC NULLS LAST, s.title LIMIT 200`);
  const recent = await q(`SELECT g.at, g.source, g.title, g.outcome, g.note, g.score, s.title AS series, i.number
                            FROM comic_grabs g LEFT JOIN comic_issues i ON i.id = g.issue_id LEFT JOIN lib_series s ON s.id = i.series_id
                           ORDER BY g.at DESC LIMIT 50`);
  return { upcoming, wanted, recent };
}
