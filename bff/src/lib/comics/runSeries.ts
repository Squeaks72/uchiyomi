// Western comics (fork): a comic run read as a series and its issues as chapters -- the pure half of the Comics source
// (lib/comics/source.ts), kept free of the database and the network so its test needs neither.
import type { SourceChapter, SourceSeries } from '../sources/types';
import type { IssueInfo, Provider, RunHit } from './metadata';
import { releasedBy } from './schedule';
import { normSeries } from './parse';

export const COMICS_SOURCE = 'comics';

/** `metron:123` / `cv:456` -> provider and id, or null. Exported for its test. */
export function parseRunId(id: string): { provider: Provider; id: number } | null {
  const m = /^(metron|cv):(\d{1,12})$/.exec(String(id).trim());
  return m ? { provider: m[1] === 'cv' ? 'comicvine' : 'metron', id: Number(m[2]) } : null;
}

export const runIdOf = (p: Provider, id: number): string => `${p === 'comicvine' ? 'cv' : 'metron'}:${id}`;

/** A run as the rest of the app sees a series. The year is part of the title: Batman (2016) is not Batman (2025). */
export function toSourceSeries(r: RunHit): SourceSeries {
  const title = r.year ? `${r.name} (${r.year})` : r.name;
  const facts = [r.publisher, r.issues ? `${r.issues} issues` : null, r.year ? (r.yearEnd && r.yearEnd !== r.year ? `${r.year}–${r.yearEnd}` : String(r.year)) : null]
    .filter(Boolean).join(' · ');
  return {
    sourceId: runIdOf(r.provider, r.id), source: COMICS_SOURCE, title,
    summary: r.summary ? `${r.summary}${facts ? `\n\n${facts}` : ''}` : facts || undefined,
    author: r.publisher ?? undefined,
    coverUrl: r.cover ?? undefined,
    url: r.url ?? undefined,
    status: r.status ?? (r.yearEnd ? 'Completed' : undefined),
    genres: r.genres?.length ? r.genres : undefined,
    readingDirection: 'LEFT_TO_RIGHT',
  };
}

/** The issues out by `now`, as chapters: an announced issue is not a chapter anyone can have yet. Exported for its test. */
export function releasedChapters(provider: Provider, issues: IssueInfo[], now = new Date()): SourceChapter[] {
  const out: SourceChapter[] = [];
  for (const i of issues) {
    const n = parseFloat(i.number);
    if (!Number.isFinite(n)) continue;
    const date = i.storeDate ?? i.coverDate;
    if (!date || !releasedBy(String(date), now)) continue;
    const id = provider === 'comicvine' ? i.cvId : i.metronId;
    if (!id) continue;
    out.push({
      sourceId: runIdOf(provider, id), number: n, title: i.title ?? undefined, lang: 'en',
      publishedAt: `${String(date).slice(0, 10)}T05:00:00Z`,
    });
  }
  return out.sort((a, b) => a.number - b.number);
}

/** HTML (ComicVine's description) or Markdown-ish text (Metron's desc) as plain prose. */
export function plainText(raw: unknown): string | null {
  const t = String(raw ?? '')
    .replace(/<(br|\/p|\/h\d|\/li)\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();
  return t ? t.slice(0, 4000) : null;
}


/** A collected edition's name: the run's name and the format Metron (and ComicVine) append. */
const COLLECTED = /^(.*?)\s+(tpb|hc|omnibus|compendium|deluxe edition|absolute edition|trade paperback|hardcover)$/i;

/**
 * Publishers of US comics, whose run is the one wanted when ComicVine also lists the same name from a reprint house
 * abroad (Urban Comics, Panini, ECC, Crew...). Lower-cased; any publisher a Metron hit names counts too.
 */
const US_PUBLISHERS = new Set(['dc comics', 'marvel', 'image', 'dark horse comics', 'idw publishing', 'boom! studios', 'dynamite entertainment',
  'oni press', 'valiant', 'archie comics', 'titan comics', 'ahoy comics', 'aftershock comics', 'vault comics', 'mad cave studios', 'skybound',
  'mad cave', 'awa studios', 'scout comics', 'zenescope entertainment', 'aspen mlt', 'black mask studios', 'fantagraphics', 'drawn & quarterly']);

/**
 * One card per run in a search (2026-12-12, Tim: "Absolute Martian Manhunter" came back seven times). ComicVine lists
 * the same run again for its own collected edition and for every translation (French, Spanish, Czech), all under the
 * same name; Metron lists the trade and the hardcover as runs of their own. So:
 *   - a ComicVine run named as a Metron run, a year apart at most, is that run again -- Metron's stays (store dates);
 *   - among ComicVine's own, one per name and year: a US publisher's (or one Metron names) before a reprint house's;
 *   - a collected edition (TPB, HC, Omnibus...) is left out while its run is in the answer, unless the search asked
 *     for that format ("... TPB" keeps the trades, not the hardcovers). Its issues are the run's, which are followed one by one.
 * The order is kept. Exported for its test.
 */
export function tidyRuns(hits: RunHit[], query: string): RunHit[] {
  const key = (h: RunHit) => normSeries(h.name);
  const near = (a: number | null, b: number | null) => a === null || b === null || Math.abs(a - b) <= 1;
  const metron = hits.filter((h) => h.provider === 'metron');
  const known = new Set([...US_PUBLISHERS, ...metron.map((h) => (h.publisher ?? '').toLowerCase()).filter(Boolean)]);
  const us = (h: RunHit) => known.has((h.publisher ?? '').toLowerCase());
  const kept: RunHit[] = [];
  // ComicVine's runs ranked US-first per name, so the reprint houses lose any tie below; Metron's order untouched.
  const cv = hits.filter((h) => h.provider !== 'metron').sort((a, b) => Number(us(b)) - Number(us(a)));
  for (const h of [...metron, ...cv]) {
    if (h.provider !== 'metron' && kept.some((k) => key(k) === key(h) && near(k.year, h.year))) continue;
    kept.push(h);
  }
  const asked = COLLECTED.exec(query.trim())?.[2]?.toLowerCase() ?? null;
  const shown = kept.filter((h) => {
    const m = COLLECTED.exec(h.name);
    if (!m || m[2].toLowerCase() === asked) return true;
    const base = normSeries(m[1]);
    return !kept.some((k) => k !== h && normSeries(k.name) === base && near(k.year, h.year));
  });
  return hits.filter((h) => shown.includes(h));
}

/** Metron's credits list -> writers and interior artists (covers, editors and executives left out). Exported for its test. */
export function creditsOf(credits: unknown): { writers: string[]; artists: string[] } {
  const writers: string[] = [];
  const artists: string[] = [];
  for (const cr of Array.isArray(credits) ? credits : []) {
    const name = String(cr?.creator ?? '').trim();
    const roles = (Array.isArray(cr?.role) ? cr.role : []).map((r: any) => String(r?.name ?? '').toLowerCase());
    if (!name) continue;
    if (roles.some((r: string) => r === 'writer' || r === 'story' || r === 'plot' || r === 'script') && !writers.includes(name)) writers.push(name);
    if (roles.some((r: string) => r === 'artist' || r === 'penciller' || r === 'inker' || r === 'illustrator') && !artists.includes(name) && !writers.includes(name)) artists.push(name);
  }
  return { writers, artists };
}

/**
 * One week of Metron's releases (`/issue/?store_date_range_...`) -> the runs they belong to, once each, newest number
 * kept for the card ("#7 out 2026-12-09"), in Metron's order. Trades and other collected editions are left out:
 * Discover's "latest" is for following runs. Exported for its test.
 */
export function weekRuns(issues: unknown[]): RunHit[] {
  const out = new Map<number, RunHit & { top: number }>();
  for (const i of issues as any[]) {
    const sid = Number(i?.series?.id);
    const name = String(i?.series?.name ?? '').trim();
    if (!Number.isFinite(sid) || !name || COLLECTED.test(name)) continue;
    const num = String(i?.number ?? '').trim();
    const n = parseFloat(num);
    const seen = out.get(sid);
    if (seen && !(Number.isFinite(n) && n > seen.top)) continue;
    const year = Number(i?.series?.year_began) || null;
    const when = typeof i?.store_date === 'string' ? i.store_date : null;
    out.set(sid, {
      provider: 'metron', id: sid, name, year, publisher: null, issues: null, cover: i?.image ?? seen?.cover ?? null, cvId: null,
      summary: [num ? `#${num}` : null, when ? `out ${when}` : null].filter(Boolean).join(' ') || null,
      top: Number.isFinite(n) ? n : seen?.top ?? -Infinity,
    });
  }
  return [...out.values()].map(({ top: _top, ...h }) => h);
}
