// Western comics (fork): Admin → Comics → "Test": does each configured service answer, with these keys? Every check
// says what it found in a sentence; a service not set up is skipped. Prowlarr's answer also lists its indexers, so
// the admin can pick the Usenet ones by name.
import { lanFetch, publicJson } from './http';
import type { ComicsConfig } from './settings';

export interface CheckResult { ok: boolean | null; message: string }

export async function checkServices(c: ComicsConfig): Promise<{ checks: Record<string, CheckResult>; indexers: Array<{ id: number; name: string; protocol: string; comics: boolean }> }> {
  const checks: Record<string, CheckResult> = {};
  let indexers: Array<{ id: number; name: string; protocol: string; comics: boolean }> = [];
  const run = async (k: string, f: () => Promise<CheckResult>) => {
    try { checks[k] = await f(); } catch (e) { checks[k] = { ok: false, message: (e as Error).message }; }
  };
  await Promise.all([
    run('metron', async () => {
      if (!c.metronUser || !c.metronPass) return { ok: null, message: 'Not set up.' };
      const r = await publicJson<{ count?: number }>('metron', 'https://metron.cloud/api/publisher/?name=marvel',
        { Authorization: `Basic ${Buffer.from(`${c.metronUser}:${c.metronPass}`).toString('base64')}` });
      return r ? { ok: true, message: 'Metron answered.' } : { ok: false, message: 'Metron refused the login (or did not answer).' };
    }),
    run('comicvine', async () => {
      if (!c.comicvineKey) return { ok: null, message: 'Not set up.' };
      const r = await publicJson<{ status_code?: number; error?: string }>('comicvine',
        `https://comicvine.gamespot.com/api/publishers/?api_key=${encodeURIComponent(c.comicvineKey)}&format=json&limit=1`);
      return r?.status_code === 1 ? { ok: true, message: 'ComicVine answered.' } : { ok: false, message: `ComicVine: ${r?.error ?? 'no answer'}.` };
    }),
    run('shelfmark', async () => {
      if (!c.shelfmarkUrl) return { ok: null, message: 'Not set up.' };
      const r = await lanFetch(`${c.shelfmarkUrl}/api/release-sources`, { headers: c.shelfmarkKey ? { Authorization: `Bearer ${c.shelfmarkKey}` } : {} });
      if (r.status === 401 || r.status === 403) return { ok: false, message: 'Shelfmark wants a login: fill in its API key.' };
      if (!r.ok) return { ok: false, message: `Shelfmark answered ${r.status}.` };
      const list = await r.json() as Array<{ name: string; enabled?: boolean }>;
      const lg = list.find((s) => s.name === 'libgen');
      return lg?.enabled ? { ok: true, message: 'Shelfmark answered; its Libgen search is on.' }
        : { ok: false, message: 'Shelfmark answered, but its Libgen search is off (Shelfmark → Settings → Libgen, and add Libgen mirrors).' };
    }),
    run('prowlarr', async () => {
      if (!c.prowlarrUrl || !c.prowlarrKey) return { ok: null, message: 'Not set up.' };
      const r = await lanFetch(`${c.prowlarrUrl}/api/v1/indexer`, { headers: { 'X-Api-Key': c.prowlarrKey } });
      if (!r.ok) return { ok: false, message: `Prowlarr answered ${r.status}.` };
      const list = await r.json() as any[];
      indexers = list.filter((x) => x.enable).map((x) => ({
        id: Number(x.id), name: String(x.name), protocol: String(x.protocol),
        comics: JSON.stringify(x.capabilities?.categories ?? []).includes('7030'),
      }));
      const nzb = indexers.filter((x) => x.protocol === 'usenet' && x.comics).length;
      return { ok: nzb > 0, message: nzb ? `Prowlarr answered: ${nzb} Usenet indexer${nzb === 1 ? '' : 's'} with a comics category.` : 'Prowlarr answered, but no Usenet indexer has a comics category.' };
    }),
    run('sabnzbd', async () => {
      if (!c.sabUrl || !c.sabKey) return { ok: null, message: 'Not set up.' };
      const r = await lanFetch(`${c.sabUrl}/api?mode=get_cats&output=json&apikey=${encodeURIComponent(c.sabKey)}`);
      if (!r.ok) return { ok: false, message: `SABnzbd answered ${r.status}.` };
      const body = await r.json() as { categories?: string[]; error?: string };
      if (body.error) return { ok: false, message: `SABnzbd: ${body.error}.` };
      return (body.categories ?? []).includes(c.sabCategory)
        ? { ok: true, message: `SABnzbd answered; category "${c.sabCategory}" exists.` }
        : { ok: false, message: `SABnzbd answered, but it has no "${c.sabCategory}" category.` };
    }),
  ]);
  return { checks, indexers };
}
