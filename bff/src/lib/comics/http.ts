// Western comics (fork): how the comic sources reach the outside.
//
// The public sites (GetComics, the Internet Archive, Libgen's download pages, Metron, ComicVine) go through
// lib/safeFetch's public-only fetches, each site behind its own gate so a busy tick never hammers one. The services
// the admin points this server at on the LAN (Shelfmark, Prowlarr, SABnzbd) are private by design and use fetch, as
// the BookOrbit and FlareSolverr integrations do.
import { fetchPublic, fetchFollowingPublic, saveCapped, MAX_HTML_BYTES } from '../safeFetch';
import { withGate } from '../gate';

/** Sites that refuse a bare client answer a browser's name (libgen.li serves nginx's welcome page to curl). */
export const BROWSER_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
/** The largest comic archive fetched: an oversized omnibus, not a stray video. */
export const MAX_COMIC_BYTES = 2 * 1024 * 1024 * 1024;

const GAPS: Record<string, number> = { getcomics: 1500, archive: 1000, libgen: 1500, metron: 2100, comicvine: 1100 };

export async function publicText(site: string, url: string, headers: Record<string, string> = {}, maxBytes = MAX_HTML_BYTES * 4): Promise<{ status: number; text: string; url: string } | null> {
  return withGate(`comics:${site}`, async () => {
    const r = await fetchPublic(url, { headers: { 'User-Agent': BROWSER_UA, ...headers }, timeoutMs: 30_000, maxBytes });
    return r ? { status: r.status, text: r.body.toString('utf8'), url: r.url } : null;
  }, { concurrency: 1, minGapMs: GAPS[site] ?? 1000 });
}

export async function publicJson<T>(site: string, url: string, headers: Record<string, string> = {}): Promise<T | null> {
  const r = await publicText(site, url, { Accept: 'application/json', ...headers });
  if (!r || r.status !== 200) return null;
  try { return JSON.parse(r.text) as T; } catch { return null; }
}

/** Stream a public file to `file` (created new), following redirects hop by hop. The final URL and the response's file name. */
export async function publicDownload(site: string, url: string, file: string, headers: Record<string, string> = {}): Promise<{ bytes: number; url: string; name: string | null }> {
  return withGate(`comics:${site}:dl`, async () => {
    const r = await fetchFollowingPublic(url, { headers: { 'User-Agent': BROWSER_UA, ...headers }, signal: AbortSignal.timeout(30 * 60_000) });
    if (r.status !== 200) { await r.body?.cancel().catch(() => {}); throw new Error(`${site} answered ${r.status}`); }
    const type = r.headers.get('content-type') || '';
    if (/text\/html/i.test(type)) { await r.body?.cancel().catch(() => {}); throw new Error(`${site} sent a web page, not a file`); }
    const bytes = await saveCapped(r, file, MAX_COMIC_BYTES);
    return { bytes, url: r.url || url, name: fileNameOf(r.headers.get('content-disposition'), r.url || url) };
  }, { concurrency: 2, minGapMs: GAPS[site] ?? 1000 });
}

/** The file name a download says it is: Content-Disposition first, else the URL's last part. */
export function fileNameOf(disposition: string | null, url: string): string | null {
  if (disposition) {
    const star = /filename\*\s*=\s*[^']*''([^;]+)/i.exec(disposition);
    if (star) { try { return decodeURIComponent(star[1].trim().replace(/^"|"$/g, '')); } catch { /* fall through */ } }
    const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(disposition);
    if (plain) return plain[1].trim();
  }
  try {
    const last = decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
    return /\.\w{2,4}$/.test(last) ? last : null;
  } catch { return null; }
}

/** A LAN service the admin configured: plain fetch with a timeout. */
export async function lanFetch(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
  const { timeoutMs, ...rest } = init;
  return fetch(url, { ...rest, signal: AbortSignal.timeout(timeoutMs ?? 30_000) });
}

/** Decode the HTML entities a WordPress title or an attribute carries. */
export function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&apos;|&#039;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
}
