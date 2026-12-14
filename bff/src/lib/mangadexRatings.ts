// MangaDex's own rating of each title, for results that reach us through the MangaDex EXTENSION (2026-12-14).
//
// With Show 18+ off, every source result is judged on its own (lib/adultResults.ts). The MangaDex extension declares
// itself NSFW, and the engine's Newest and Popular lists carry only a title, a link and a cover -- no genres, no rating --
// so every card was "unknown, from a self-declared NSFW source" and the whole list was hidden: Discover showed the
// MangaDex (EN) extension's Newest as empty while the built-in MangaDex adapter (which carries `contentRating`) worked.
//
// MangaDex rates every title, and the extension's results link to it (https://mangadex.org/title/<uuid>), so the rating
// is one batched lookup away (list rows carry only the extension's path, /manga/<uuid>, until a title is opened): up to 100 ids a request, through the MangaDex adapters' shared limiter (sources/mangadex.ts
// mdGet), every rating asked for (the default filter would silently leave out an erotica title, which must come back
// as erotica, not as unknown). A rating does not change, so each answer is kept for a day. A failed lookup changes
// nothing: the results stay unrated and are judged as before.
import { mdGet } from './sources/mangadex';

const API = (process.env.MANGADEX_API_URL || 'https://api.mangadex.org').replace(/\/+$/, '');
const ALL_RATINGS = ['safe', 'suggestive', 'erotica', 'pornographic'] as const;
type Rating = typeof ALL_RATINGS[number];
const RATING_SET = new Set<string>(ALL_RATINGS);
const TTL = 24 * 60 * 60_000;
const cache = new Map<string, { at: number; rating: Rating }>();

const TITLE_URL = /^https?:\/\/(?:www\.)?mangadex\.org\/(?:title|manga)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[/?#]|$)/i;

/** The MangaDex id a result links to, or null for any other site. */
export function mangadexIdOf(url: string | null | undefined): string | null {
  const m = typeof url === 'string' ? TITLE_URL.exec(url.trim()) : null;
  return m ? m[1].toLowerCase() : null;
}

const UUID_PATH = /^\/(?:manga|title)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i;

/**
 * The MangaDex id a result stands for: its link to mangadex.org, or -- from a source named MangaDex, whose list rows carry no
 * link (the engine fills `realUrl` only once a title is opened) -- the extension's own path, `/manga/<uuid>`.
 */
export function mangadexIdOfResult(item: { url?: string | null; path?: string | null }, src?: { name?: string } | null): string | null {
  const byUrl = mangadexIdOf(item.url);
  if (byUrl) return byUrl;
  if (!src?.name || !/^mangadex\b/i.test(src.name.trim())) return null;
  const m = typeof item.path === 'string' ? UUID_PATH.exec(item.path.trim()) : null;
  return m ? m[1].toLowerCase() : null;
}

/** Test hook: forget every cached rating. */
export function _resetMangadexRatings(): void { cache.clear(); }

/**
 * The results with MangaDex's rating filled in where the result links to a MangaDex title and carries no rating of its
 * own. Everything else is returned untouched, and so is everything when MangaDex cannot be asked.
 */
export async function withMangadexRatings<T extends { url?: string; path?: string; contentRating?: string | null }>(
  items: T[], src?: { name?: string } | null,
): Promise<T[]> {
  const ids = new Map<T, string>();
  for (const it of items) {
    if (it.contentRating) continue;
    const id = mangadexIdOfResult(it, src);
    if (id) ids.set(it, id);
  }
  if (!ids.size) return items;
  const now = Date.now();
  const missing = [...new Set(ids.values())].filter((id) => { const c = cache.get(id); return !c || now - c.at >= TTL; });
  try {
    for (let i = 0; i < missing.length; i += 100) {
      const chunk = missing.slice(i, i + 100);
      const qs = chunk.map((id) => `ids[]=${encodeURIComponent(id)}`).join('&');
      const j = await mdGet(`${API}/manga?${qs}&limit=100&${ALL_RATINGS.map((r) => `contentRating[]=${r}`).join('&')}`);
      for (const m of j?.data || []) {
        const r = m?.attributes?.contentRating;
        if (typeof m?.id === 'string' && typeof r === 'string' && RATING_SET.has(r)) cache.set(m.id.toLowerCase(), { at: now, rating: r as Rating });
      }
    }
  } catch { /* unrated, judged as before */ }
  return items.map((it) => {
    const id = ids.get(it);
    const r = id ? cache.get(id)?.rating : undefined;
    return r ? ({ ...it, contentRating: r } as T) : it;
  });
}
