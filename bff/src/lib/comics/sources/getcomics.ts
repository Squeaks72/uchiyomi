// GetComics (getcomics.org): a WordPress site that posts each new issue the day it is out, with a direct download.
//
// Search and the newest posts come from its WordPress REST API (/wp-json/wp/v2/posts) -- no page scraping, no
// Cloudflare challenge as of 2026-12. A post page carries coloured buttons: "DOWNLOAD NOW" (getcomics.org/dls/<token>,
// a redirect straight to the file on their file server) and mirrors (Pixeldrain through /dls/ as well, Datanodes,
// Terabox, Vikingfile). Only the /dls/ ones and Pixeldrain are fetched: the others need a browser.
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

/** The download links of a post page, best first. Exported for its test. */
export function downloadLinks(html: string): string[] {
  const links: { href: string; rank: number }[] = [];
  const re = /<a\b([^>]*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const attrs = m[1];
    const href = decodeEntities(/\bhref\s*=\s*"([^"]+)"/i.exec(attrs)?.[1] ?? '');
    const title = (/\btitle\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] ?? '').toUpperCase();
    if (!href) continue;
    let rank = -1;
    if (/^https:\/\/getcomics\.org\/dls\//.test(href)) rank = /DOWNLOAD NOW|MAIN SERVER/.test(title) ? 0 : /PIXELDRAIN/.test(title) ? 1 : 2;
    else if (/^https:\/\/pixeldrain\.com\/u\/[\w-]+/.test(href)) rank = 1;
    if (rank >= 0 && !links.some((l) => l.href === href)) links.push({ href, rank });
  }
  return links.sort((a, b) => a.rank - b.rank).map((l) => {
    const pd = /^https:\/\/pixeldrain\.com\/u\/([\w-]+)/.exec(l.href);
    return pd ? `https://pixeldrain.com/api/file/${pd[1]}?download` : l.href;
  });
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
    let last: unknown = null;
    for (const href of links) {
      try {
        const got = await publicDownload('getcomics', href, file, { Referer: String(c.ref.link) });
        return { kind: 'file', file, name: got.name };
      } catch (e) {
        last = e;
        await import('node:fs/promises').then((fs) => fs.rm(file, { force: true })).catch(() => {});
      }
    }
    throw last instanceof Error ? last : new Error('every download link failed');
  },
};
