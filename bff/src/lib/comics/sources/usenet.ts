// Usenet: Prowlarr searches the indexers (books 7000: comics are 7030, but indexers file some issues under ebooks
// 7020, and the scorer drops what is not the issue), SABnzbd downloads the NZB into its comics category,
// and this server picks the finished file up from SABnzbd's completed folder. That folder must be mounted into this
// container; when it is mounted somewhere else than the path SABnzbd reports, Admin -> Comics maps one onto the other
// (sabPathFrom -> sabPathTo, mapPath below).
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { lanFetch } from '../http';
import type { Candidate, Fetched, Polled, ReleaseSource } from './types';
import type { ComicsConfig } from '../settings';

interface ProwlarrHit { guid?: string; title?: string; size?: number; downloadUrl?: string; protocol?: string; indexer?: string; categories?: { id: number }[] }

const ARCHIVE = /\.(cbz|cbr|cb7|zip|rar|pdf)$/i;

/** The comic file in a finished job's folder: the largest archive, searched two levels down. */
export async function findComicFile(dir: string): Promise<string | null> {
  let best: { path: string; size: number } | null = null;
  const walk = async (d: string, depth: number) => {
    let entries: import('node:fs').Dirent[];
    try { entries = await fs.readdir(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = join(d, e.name);
      if (e.isDirectory() && depth < 2) await walk(p, depth + 1);
      else if (e.isFile() && ARCHIVE.test(e.name)) {
        const st = await fs.stat(p).catch(() => null);
        if (st && (!best || st.size > best.size)) best = { path: p, size: st.size };
      }
    }
  };
  if ((await fs.stat(dir).catch(() => null))?.isFile()) return ARCHIVE.test(dir) ? dir : null;
  await walk(dir, 0);
  return (best as { path: string } | null)?.path ?? null;
}

/** SABnzbd's path for a finished job, as this container sees it. */
export function mapPath(p: string, from: string | null, to: string | null): string {
  if (!from || !to) return p;
  if (p === from) return to;
  return p.startsWith(`${from}/`) ? `${to}${p.slice(from.length)}` : p;
}

export function usenet(cfg: ComicsConfig): ReleaseSource {
  const sab = (params: Record<string, string>) => {
    const u = new URL(`${cfg.sabUrl}/api`);
    for (const [k, v] of Object.entries({ ...params, apikey: cfg.sabKey ?? '', output: 'json' })) u.searchParams.set(k, v);
    return lanFetch(u.toString(), { timeoutMs: 30_000 }).then(async (r) => {
      if (!r.ok) throw new Error(`SABnzbd answered ${r.status}`);
      return r.json() as Promise<Record<string, any>>;
    });
  };
  return {
    name: 'usenet',
    label: 'Usenet (Prowlarr + SABnzbd)',
    async search(text) {
      if (!cfg.prowlarrUrl || !cfg.prowlarrKey) return [];
      const u = new URL(`${cfg.prowlarrUrl}/api/v1/search`);
      u.searchParams.set('query', text);
      u.searchParams.set('type', 'search');
      u.searchParams.append('categories', '7000');
      for (const id of cfg.prowlarrIndexers) u.searchParams.append('indexerIds', String(id));
      const r = await lanFetch(u.toString(), { headers: { 'X-Api-Key': cfg.prowlarrKey }, timeoutMs: 120_000 });
      if (!r.ok) throw new Error(`Prowlarr answered ${r.status}`);
      const hits = await r.json() as ProwlarrHit[];
      return hits
        .filter((h) => h.protocol === 'usenet' && h.downloadUrl && h.title)
        .map((h): Candidate => ({
          source: 'usenet', key: h.guid ?? h.downloadUrl!, title: h.title!, size: h.size ?? null,
          ref: { url: h.downloadUrl, indexer: h.indexer ?? null },
        }));
    },
    async fetch(c): Promise<Fetched> {
      if (!cfg.sabUrl || !cfg.sabKey) throw new Error('SABnzbd is not set up');
      const a = await sab({ mode: 'addurl', name: String(c.ref.url), nzbname: c.title, cat: cfg.sabCategory });
      const nzo = Array.isArray(a.nzo_ids) ? a.nzo_ids[0] : null;
      if (!a.status || !nzo) throw new Error(`SABnzbd refused it${a.error ? `: ${a.error}` : ''}`);
      return { kind: 'pending', pending: { nzo }, note: `sent to SABnzbd (${c.ref.indexer ?? 'Usenet'})` };
    },
    async poll(pending): Promise<Polled> {
      const nzo = String(pending.nzo);
      const h = await sab({ mode: 'history', nzo_ids: nzo, limit: '5' });
      const slot = (h.history?.slots ?? []).find((s: any) => s.nzo_id === nzo);
      if (!slot) {
        const qd = await sab({ mode: 'queue', nzo_ids: nzo });
        const inQueue = (qd.queue?.slots ?? []).find((s: any) => s.nzo_id === nzo);
        return inQueue ? { state: 'waiting', note: `SABnzbd: ${inQueue.status} ${inQueue.percentage ?? ''}%`.trim() } : { state: 'failed', note: 'SABnzbd no longer knows this download' };
      }
      if (slot.status === 'Failed') return { state: 'failed', note: `SABnzbd: ${slot.fail_message || 'failed'}` };
      if (slot.status !== 'Completed') return { state: 'waiting', note: `SABnzbd: ${slot.status}` };
      const storage = mapPath(String(slot.storage || ''), cfg.sabPathFrom, cfg.sabPathTo);
      const file = storage ? await findComicFile(storage) : null;
      if (!file) return { state: 'failed', note: `SABnzbd finished, but no comic file is at ${storage || 'its folder'} (is SABnzbd's folder mounted here, and its path mapped in Admin → Comics?)` };
      return { state: 'done', file, name: file.split('/').pop() ?? null, cleanup: storage };
    },
  };
}
