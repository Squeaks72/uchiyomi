// The Internet Archive (archive.org): its "comics_inbox" collection gets scene releases uploaded as items, each with
// the CBZ (or CBR) beside a PDF and a JP2 zip the Archive derives. Search is the advancedsearch API; the newest
// uploads, sorted by addeddate, are its feed. The file is fetched from /download/<identifier>/<name>.
import { publicDownload, publicJson } from '../http';
import type { Candidate, Fetched, ReleaseSource } from './types';

const BASE = 'https://archive.org';

interface Doc { identifier: string; title?: string | string[] }
interface SearchAnswer { response?: { docs?: Doc[] } }
interface ItemFile { name: string; size?: string; format?: string }

const titleOf = (d: Doc) => (Array.isArray(d.title) ? d.title[0] : d.title) || d.identifier;
const toCandidate = (d: Doc): Candidate => ({ source: 'archive', key: d.identifier, title: titleOf(d), size: null, ref: { id: d.identifier } });

/** Words of a search, quoted for the Archive's Lucene query. */
function words(text: string): string {
  return text.split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean).map((w) => `title:(${w})`).join(' AND ');
}

/** The comic file of an item, best kind first; the derived JP2 zip never. Exported for its test. */
export function pickFile(files: ItemFile[]): ItemFile | null {
  const rank = (f: ItemFile) => {
    const n = f.name.toLowerCase();
    if (/_jp2\.zip$|_djvu|_chocr|_hocr|_page_numbers|\.torrent$|_meta\.|_files\.xml$/.test(n)) return -1;
    if (n.endsWith('.cbz')) return 4;
    if (n.endsWith('.cbr')) return 3;
    if (n.endsWith('.cb7')) return 2;
    if (n.endsWith('.pdf')) return 1;
    return -1;
  };
  const best = files.map((f) => ({ f, r: rank(f) })).filter((x) => x.r > 0).sort((a, b) => b.r - a.r || Number(b.f.size ?? 0) - Number(a.f.size ?? 0));
  return best[0]?.f ?? null;
}

export const archive: ReleaseSource = {
  name: 'archive',
  label: 'Internet Archive',
  async search(text) {
    const w = words(text);
    if (!w) return [];
    const qy = `collection:(comics_inbox OR comics) AND mediatype:texts AND ${w}`;
    const a = await publicJson<SearchAnswer>('archive', `${BASE}/advancedsearch.php?q=${encodeURIComponent(qy)}&fl[]=identifier&fl[]=title&rows=40&output=json`);
    return (a?.response?.docs ?? []).map(toCandidate);
  },
  async latest() {
    const qy = 'collection:comics_inbox AND mediatype:texts';
    const a = await publicJson<SearchAnswer>('archive', `${BASE}/advancedsearch.php?q=${encodeURIComponent(qy)}&fl[]=identifier&fl[]=title&sort[]=addeddate+desc&rows=100&output=json`);
    return (a?.response?.docs ?? []).map(toCandidate);
  },
  async fetch(c, file): Promise<Fetched> {
    const id = String(c.ref.id);
    const meta = await publicJson<{ files?: ItemFile[] }>('archive', `${BASE}/metadata/${encodeURIComponent(id)}`);
    const f = pickFile(meta?.files ?? []);
    if (!f) throw new Error('the item has no comic file');
    await publicDownload('archive', `${BASE}/download/${encodeURIComponent(id)}/${f.name.split('/').map(encodeURIComponent).join('/')}`, file);
    return { kind: 'file', file, name: f.name.split('/').pop() ?? f.name };
  },
};
