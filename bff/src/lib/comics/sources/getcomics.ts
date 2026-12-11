// GetComics (getcomics.org): a WordPress site that posts each new issue the day it is out, with a direct download.
//
// Search and the newest posts come from its WordPress REST API (/wp-json/wp/v2/posts) -- no page scraping, no
// Cloudflare challenge as of 2026-12. A post page carries coloured buttons: "DOWNLOAD NOW" (getcomics.org/dls/<token>,
// a redirect to the file on their file server, fs*.comicfiles.ru) and mirrors (Pixeldrain through /dls/ as well, Mega,
// Datanodes, Terabox, Vikingfile). Since 2026-12-11 comicfiles.ru answers a Cloudflare browser check, so the main
// button usually fails and Pixeldrain (whose /api/file/<id> serves the file itself) is what lands; the main button is
// still tried first in case the check goes away. Mega and the rest need a browser and are not fetched.
// Category ids: 2 = DC, 3 = Marvel, 212 = other comics; blog/news/sponsored posts are not releases.
import { decodeEntities, publicDownload, publicJson, publicText } from '../http';
import type { Candidate, Fetched, ReleaseSource } from './types';

const BASE = 'https://getcomics.org';
const NOT_RELEASES = new Set([1, 3033, 4512]);

interface Post { id: number; link: string; date: string; title: { rendered: string }; categories?: number[] }

function toCandidate(p: Post): Candidate | null {
  if ((p.categories ?? []).some((c) => NOT_RELEASES.has(c))) return null;
  const title = decodeEntities(p.title?.rendered ?? '').trim();
  if (!title || !/^https:\/\/getcomics\.org\//.test(p.link)) return null;
  return { source: 'getcomics', key: String(p.id), title, size: null, ref: { link: p.link, date: p.date } };
}

const FIELDS = '_fields=id,link,date,title,categories';

export interface DownloadLink { href: string; mirror: 'main' | 'pixeldrain' | 'other' }

/** The download links of a post page, best first. Exported for its test. */
export function downloadLinks(html: string): DownloadLink[] {
  const links: (DownloadLink & { rank: number })[] = [];
  const re = /<a\b([^>]*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const attrs = m[1];
    const href = decodeEntities(/\bhref\s*=\s*"([^"]+)"/i.exec(attrs)?.[1] ?? '');
    const title = (/\btitle\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] ?? '').toUpperCase();
    if (!href || links.some((l) => l.href === href)) continue;
    if (/^https:\/\/getcomics\.org\/dls\//.test(href)) {
      const mirror = /DOWNLOAD NOW|MAIN SERVER/.test(title) ? 'main' : /PIXELDRAIN/.test(title) ? 'pixeldrain' : 'other';
      links.push({ href, mirror, rank: mirror === 'main' ? 0 : mirror === 'pixeldrain' ? 1 : 2 });
    } else if (pixeldrainFile(href)) links.push({ href: pixeldrainFile(href)!, mirror: 'pixeldrain', rank: 1 });
  }
  return links.sort((a, b) => a.rank - b.rank).map(({ href, mirror }) => ({ href, mirror }));
}

/** Pixeldrain's direct file URL for one of its pages (pixeldrain.com/u/<id>), else null. Exported for its test. */
export function pixeldrainFile(url: string): string | null {
  const id = /^https:\/\/pixeldrain\.com\/(?:u|api\/file)\/([\w-]+)/.exec(url)?.[1];
  return id ? `https://pixeldrain.com/api/file/${id}?download` : null;
}

export const getcomics: ReleaseSource = {
  name: 'getcomics',
  label: 'GetComics',
  async search(text) {
    const posts = await publicJson<Post[]>('getcomics', `${BASE}/wp-json/wp/v2/posts?search=${encodeURIComponent(text)}&per_page=30&${FIELDS}`);
    return (posts ?? []).map(toCandidate).filter((c): c is Candidate => !!c);
  },
  async latest() {
    const posts = await publicJson<Post[]>('getcomics', `${BASE}/wp-json/wp/v2/posts?per_page=60&${FIELDS}`);
    return (posts ?? []).map(toCandidate).filter((c): c is Candidate => !!c);
  },
  async fetch(c, file): Promise<Fetched> {
    const page = await publicText('getcomics', String(c.ref.link));
    if (!page || page.status !== 200) throw new Error(`the post page answered ${page?.status ?? 'nothing'}`);
    const links = downloadLinks(page.text);
    if (!links.length) throw new Error('the post has no download link this server can use');
    const failed: string[] = [];
    for (const link of links) {
      try {
        let href = link.href;
        // A mirror button goes through getcomics.org/dls/ to the mirror's web page. Pixeldrain's API serves the file
        // itself; the other mirrors (Mega, ...) need a browser, so they are only followed to see where they lead.
        if (link.mirror !== 'main' && !pixeldrainFile(href)) {
          const hop = await publicText('getcomics', href, { Referer: String(c.ref.link) });
          const direct = hop && pixeldrainFile(hop.url);
          if (!direct) throw new Error(`it leads to ${hop ? new URL(hop.url).host : 'nowhere'}, which needs a browser`);
          href = direct;
        }
        const got = await publicDownload('getcomics', href, file, { Referer: String(c.ref.link) });
        return { kind: 'file', file, name: got.name };
      } catch (e) {
        failed.push(`${link.mirror}: ${e instanceof Error ? e.message : String(e)}`);
        await import('node:fs/promises').then((fs) => fs.rm(file, { force: true })).catch(() => {});
      }
    }
    throw new Error(`every download link failed (${failed.join('; ')})`);
  },
};
