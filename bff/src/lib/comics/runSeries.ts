// Western comics (fork): a comic run read as a series and its issues as chapters -- the pure half of the Comics source
// (lib/comics/source.ts), kept free of the database and the network so its test needs neither.
import type { SourceChapter, SourceSeries } from '../sources/types';
import type { IssueInfo, Provider, RunHit } from './metadata';
import { releasedBy } from './schedule';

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

