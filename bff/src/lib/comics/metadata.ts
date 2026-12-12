// Western comics (fork): where a followed run's issue list -- and each issue's store date -- comes from.
//
//   Metron (metron.cloud)          first: free account, an open database kept current from the publishers' own
//                                  solicitations, so issues months ahead carry their store dates. Basic auth,
//                                  about 30 calls a minute (gated to one every 2.1 s here).
//   ComicVine (comicvine.gamespot.com)   the fallback for older or smaller runs: a free API key, 200 calls an hour
//                                  per resource, store dates on announced issues.
//   none                           neither set up, or the run is on neither: the next number after the highest
//                                  issue held is wanted, and the feeds find it when it is posted.
// Both answer in their own shape; this file turns them into RunHit and IssueInfo.
import { publicJson } from './http';
import { normNumber } from './parse';
import { creditsOf, plainText } from './runSeries';
import type { ComicsConfig } from './settings';

export type Provider = 'metron' | 'comicvine';

export interface RunHit {
  provider: Provider;
  id: number;
  name: string;
  year: number | null;
  publisher: string | null;
  issues: number | null;
  cover: string | null;
  /** Metron names the ComicVine id of the same run. */
  cvId: number | null;
  /** Details only (runDetails): the provider's description as plain text, its page, its status and genres. */
  summary?: string | null;
  url?: string | null;
  status?: string | null;
  genres?: string[];
  /** The year the run ended, when it has. */
  yearEnd?: number | null;
}

export interface IssueInfo {
  number: string;
  title: string | null;
  storeDate: string | null;
  coverDate: string | null;
  cover: string | null;
  metronId: number | null;
  cvId: number | null;
}

const METRON = 'https://metron.cloud/api';
const CV = 'https://comicvine.gamespot.com/api';

const metronAuth = (c: ComicsConfig) =>
  c.metronUser && c.metronPass ? { Authorization: `Basic ${Buffer.from(`${c.metronUser}:${c.metronPass}`).toString('base64')}` } : null;

const year = (s: unknown): number | null => {
  const n = Number(String(s ?? '').slice(0, 4));
  return Number.isInteger(n) && n > 1900 ? n : null;
};

export function providersFor(c: ComicsConfig): Provider[] {
  const out: Provider[] = [];
  if (metronAuth(c)) out.push('metron');
  if (c.comicvineKey) out.push('comicvine');
  return out;
}

/** Runs called `name`, best guesses first (Metron's, then ComicVine's). */
export async function searchRuns(c: ComicsConfig, name: string): Promise<RunHit[]> {
  const hits: RunHit[] = [];
  const auth = metronAuth(c);
  if (auth) {
    const r = await publicJson<{ results?: any[] }>('metron', `${METRON}/series/?name=${encodeURIComponent(name)}`, auth);
    for (const s of r?.results ?? []) {
      hits.push({
        provider: 'metron', id: Number(s.id), name: String(s.series ?? s.name ?? '').replace(/\s*\(\d{4}\)\s*$/, ''),
        year: year(s.year_began), publisher: s.publisher?.name ?? null, issues: s.issue_count ?? null, cover: null, cvId: s.cv_id ?? null,
      });
    }
  }
  if (c.comicvineKey) {
    const r = await publicJson<{ results?: any[] }>('comicvine',
      `${CV}/volumes/?api_key=${encodeURIComponent(c.comicvineKey)}&format=json&limit=20&filter=name:${encodeURIComponent(name)}&field_list=id,name,start_year,publisher,count_of_issues,image`);
    for (const v of r?.results ?? []) {
      // The run Metron found too: Metron's hit stays (it has the store dates) and takes ComicVine's cover, which
      // Metron's series search does not carry -- Discover's card would otherwise be blank.
      const same = hits.find((h) => h.cvId === Number(v.id));
      if (same) { same.cover ??= v.image?.small_url ?? null; continue; }
      hits.push({
        provider: 'comicvine', id: Number(v.id), name: String(v.name ?? ''), year: year(v.start_year),
        publisher: v.publisher?.name ?? null, issues: v.count_of_issues ?? null, cover: v.image?.small_url ?? null, cvId: Number(v.id),
      });
    }
  }
  return hits;
}

/** One run's details, from the provider it was matched on. */
export async function runDetails(c: ComicsConfig, provider: Provider, id: number): Promise<RunHit | null> {
  if (provider === 'metron') {
    const auth = metronAuth(c);
    if (!auth) return null;
    const s = await publicJson<any>('metron', `${METRON}/series/${id}/`, auth);
    if (!s?.id) return null;
    return { provider, id, name: String(s.name ?? ''), year: year(s.year_began), yearEnd: year(s.year_end), publisher: s.publisher?.name ?? null,
      issues: s.issue_count ?? null, cover: null, cvId: s.cv_id ?? null, summary: plainText(s.desc),
      url: `https://metron.cloud/series/${encodeURIComponent(String(s.slug ?? id))}/`,
      status: typeof s.status === 'string' ? s.status : s.status?.name ?? null,
      genres: Array.isArray(s.genres) ? s.genres.map((g: any) => String(g?.name ?? '')).filter(Boolean) : [] };
  }
  if (!c.comicvineKey) return null;
  const r = await publicJson<{ results?: any }>('comicvine',
    `${CV}/volume/4050-${id}/?api_key=${encodeURIComponent(c.comicvineKey)}&format=json&field_list=id,name,start_year,publisher,count_of_issues,image,deck,description,site_detail_url`);
  const v = r?.results;
  if (!v?.id) return null;
  return { provider, id, name: String(v.name ?? ''), year: year(v.start_year), publisher: v.publisher?.name ?? null,
    issues: v.count_of_issues ?? null, cover: v.image?.medium_url ?? v.image?.small_url ?? null, cvId: id,
    summary: plainText(v.deck) ?? plainText(v.description), url: v.site_detail_url ?? null };
}

/** A ComicVine run's cover alone (one call), for a Metron run, whose own answers carry none. */
export async function cvCover(c: ComicsConfig, cvId: number): Promise<string | null> {
  if (!c.comicvineKey) return null;
  const r = await publicJson<{ results?: any }>('comicvine',
    `${CV}/volume/4050-${cvId}/?api_key=${encodeURIComponent(c.comicvineKey)}&format=json&field_list=image`);
  return r?.results?.image?.medium_url ?? r?.results?.image?.small_url ?? null;
}

/** Every issue of a run, in no particular order. Capped at 40 pages (4,000 issues on ComicVine, 1,000+ on Metron). */
export async function runIssues(c: ComicsConfig, provider: Provider, id: number): Promise<IssueInfo[]> {
  const out: IssueInfo[] = [];
  if (provider === 'metron') {
    const auth = metronAuth(c);
    if (!auth) return out;
    let url: string | null = `${METRON}/issue/?series_id=${id}`;
    for (let page = 0; url && page < 40; page++) {
      const r: { results?: any[]; next?: string | null } | null = await publicJson('metron', url, auth);
      if (!r) throw new Error('Metron did not answer');
      for (const i of r.results ?? []) {
        out.push({ number: normNumber(String(i.number ?? '')), title: Array.isArray(i.name) ? (i.name[0] ?? null) : null,
          storeDate: i.store_date ?? null, coverDate: i.cover_date ?? null, cover: i.image ?? null, metronId: i.id ?? null, cvId: i.cv_id ?? null });
      }
      url = r.next && r.next.startsWith(METRON) ? r.next : null;
    }
    return out;
  }
  if (!c.comicvineKey) return out;
  for (let offset = 0, page = 0; page < 40; page++, offset += 100) {
    const r = await publicJson<{ results?: any[]; number_of_total_results?: number }>('comicvine',
      `${CV}/issues/?api_key=${encodeURIComponent(c.comicvineKey)}&format=json&filter=volume:${id}&offset=${offset}&field_list=id,issue_number,name,store_date,cover_date,image`);
    if (!r) throw new Error('ComicVine did not answer');
    for (const i of r.results ?? []) {
      out.push({ number: normNumber(String(i.issue_number ?? '')), title: i.name ?? null, storeDate: i.store_date ?? null,
        coverDate: i.cover_date ?? null, cover: i.image?.small_url ?? null, metronId: null, cvId: i.id ?? null });
    }
    if ((r.results ?? []).length < 100 || offset + 100 >= (r.number_of_total_results ?? 0)) break;
  }
  return out;
}

/** Who made an issue, as the series' author line reads it: its writers, then its artists. Metron only (one call). */
export async function issueCredits(c: ComicsConfig, metronIssueId: number): Promise<{ writers: string[]; artists: string[] } | null> {
  const auth = metronAuth(c);
  if (!auth) return null;
  const d = await publicJson<any>('metron', `${METRON}/issue/${metronIssueId}/`, auth);
  if (!d?.id) return null;
  return creditsOf(d.credits);
}

/** Every issue Metron has on sale from `from` to `to` (YYYY-MM-DD, both kept), raw, up to 5 pages. */
export async function weekReleases(c: ComicsConfig, from: string, to: string): Promise<any[]> {
  const auth = metronAuth(c);
  if (!auth) return [];
  const out: any[] = [];
  let url: string | null = `${METRON}/issue/?store_date_range_after=${from}&store_date_range_before=${to}`;
  for (let page = 0; url && page < 5; page++) {
    const r: { results?: any[]; next?: string | null } | null = await publicJson('metron', url, auth);
    if (!r) throw new Error('Metron did not answer');
    out.push(...(r.results ?? []));
    url = r.next && r.next.startsWith(METRON) ? r.next : null;
  }
  return out;
}
