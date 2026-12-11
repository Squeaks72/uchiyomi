// Libgen, searched through Shelfmark (its "libgen" release source reads Libgen's own catalogue, which carries the
// scene's comic files -- "Absolute Batman 016 (2026) (Digital) (Shan-Empire)" -- and keeps up with the mirrors).
//
// The download is NOT handed to Shelfmark: Shelfmark writes every Libgen file to its book drop, where another app
// (BookOrbit here) takes it first. Instead the release's own ads.php page, the mirror Shelfmark found it on, gives the
// keyed get.php link, and this server fetches that itself. libgen.li answers ads.php with an empty page unless the
// request carries a Referer, so it always does.
import { lanFetch, publicDownload, publicText } from '../http';
import type { Candidate, Fetched, ReleaseSource } from './types';
import type { ComicsConfig } from '../settings';

interface Release { source_id?: string; title?: string; format?: string; size?: string; info_url?: string; extra?: { md5?: string } }

const FORMATS = /^(cbz|cbr|cb7|zip|rar|pdf)$/i;

/** "44 MB" -> bytes; null when it does not say. */
export function sizeOf(s: string | undefined): number | null {
  const m = /([\d.]+)\s*(kb|mb|gb|b)\b/i.exec(s ?? '');
  if (!m) return null;
  const mult = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 }[m[2].toLowerCase() as 'b'];
  return Math.round(Number(m[1]) * mult);
}

/** The keyed get.php link on an ads.php page, absolute. Exported for its test. */
export function getLink(html: string, pageUrl: string): string | null {
  const m = /href\s*=\s*["']([^"']*get\.php\?[^"']*md5=[^"']*?&(?:amp;)?key=[^"']+)["']/i.exec(html)
    ?? /href\s*=\s*["']([^"']*get\.php\?[^"']*)["']/i.exec(html);
  if (!m) return null;
  try { return new URL(m[1].replace(/&amp;/g, '&'), pageUrl).toString(); } catch { return null; }
}

export function libgen(cfg: ComicsConfig): ReleaseSource {
  return {
    name: 'libgen',
    label: 'Libgen (via Shelfmark)',
    async search(text) {
      if (!cfg.shelfmarkUrl) return [];
      const headers: Record<string, string> = cfg.shelfmarkKey ? { Authorization: `Bearer ${cfg.shelfmarkKey}` } : {};
      const r = await lanFetch(`${cfg.shelfmarkUrl}/api/releases?source=libgen&query=${encodeURIComponent(text)}`, { headers, timeoutMs: 180_000 });
      if (r.status === 401 || r.status === 403) throw new Error('Shelfmark wants a login: set its API key (SHELFMARK_API_KEY) in Admin → Comics');
      if (!r.ok) throw new Error(`Shelfmark answered ${r.status}`);
      const body = await r.json() as { releases?: Release[]; error?: string };
      if (body.error) throw new Error(`Shelfmark: ${body.error}`);
      return (body.releases ?? [])
        .filter((x) => FORMATS.test(x.format ?? '') && x.info_url && x.title)
        .map((x) => ({
          source: 'libgen' as const,
          key: x.extra?.md5 ?? x.source_id ?? x.info_url!,
          title: `${x.title!.split('\\')[0].trim()}.${(x.format ?? 'cbz').toLowerCase()}`,
          size: sizeOf(x.size),
          ref: { info: x.info_url, md5: x.extra?.md5 ?? null },
        }));
    },
    async fetch(c, file): Promise<Fetched> {
      const info = String(c.ref.info);
      const origin = new URL(info).origin;
      const page = await publicText('libgen', info, { Referer: `${origin}/` });
      if (!page || page.status !== 200) throw new Error(`the Libgen page answered ${page?.status ?? 'nothing'}`);
      const link = getLink(page.text, page.url);
      if (!link) throw new Error('the Libgen page has no download link');
      const got = await publicDownload('libgen', link, file, { Referer: info });
      return { kind: 'file', file, name: got.name };
    },
  };
}
