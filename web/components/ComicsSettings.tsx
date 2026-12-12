'use client';
// Admin → Settings → Connections → Comics (bff lib/comics): the switch for western comics, the metadata accounts
// (Metron, ComicVine) and the services issues are fetched through (Shelfmark for Libgen, Prowlarr + SABnzbd for
// Usenet), plus the order the sources are asked in. Every key is set here by the admin of THIS server -- nothing
// is built in -- and written, never shown again.
import { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { t as tr } from '@/lib/i18n';
import { useToast } from '@/components/Toast';
import { msgOf } from '@/components/ConfirmDialog';

type Source = 'getcomics' | 'usenet' | 'libgen' | 'archive';
interface View {
  enabled: boolean; metronUser: string; hasMetronPassword: boolean; hasComicvineKey: boolean;
  shelfmarkUrl: string; hasShelfmarkKey: boolean; prowlarrUrl: string; hasProwlarrKey: boolean; prowlarrIndexers: number[];
  sabUrl: string; hasSabKey: boolean; sabCategory: string; inboxDir: string; sabPathFrom: string; sabPathTo: string; sourceOrder: Source[]; sourcesOff: Source[]; ready: Record<Source, boolean>;
}
interface Check { ok: boolean | null; message: string }
interface Indexer { id: number; name: string; protocol: string; comics: boolean }
type Form = Partial<{
  metronUser: string; metronPassword: string; comicvineKey: string; shelfmarkUrl: string; shelfmarkKey: string;
  prowlarrUrl: string; prowlarrKey: string; sabUrl: string; sabKey: string; sabCategory: string; inboxDir: string; sabPathFrom: string; sabPathTo: string;
}>;

const KEY = ['admin-comics-settings'];
const INBOX_HINT = '/comics-inbox';
const SAB_FROM_HINT = '/data/usenet';
const SAB_TO_HINT = '/usenet';
const field = 'w-full rounded border border-ink-700 bg-transparent px-2 py-1.5 text-sm text-fog-100';
const SOURCE_LABEL: Record<Source, string> = { getcomics: 'GetComics', usenet: 'Usenet', libgen: 'Libgen', archive: 'Internet Archive' };

export function ComicsSettings() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data } = useQuery({ queryKey: KEY, queryFn: () => api<View>('/api/admin/comics/settings') });
  const [form, setForm] = useState<Form>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [checks, setChecks] = useState<Record<string, Check> | null>(null);
  const [indexers, setIndexers] = useState<Indexer[] | null>(null);
  if (!data) return null;
  const dirty = Object.values(form).some((v) => v !== undefined);
  const text = (k: 'metronUser' | 'shelfmarkUrl' | 'prowlarrUrl' | 'sabUrl' | 'sabCategory' | 'inboxDir' | 'sabPathFrom' | 'sabPathTo') => form[k] ?? data[k];
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  // Saved as soon as a field is left (v2026-12-12): with only the Save button at the foot of the panel, keys typed in
  // and then left for the Comics page were never sent, and the switch above saved on its own without them.
  const commit = () => { if (dirty && !busy) void save(); };
  const secretPh = (has: boolean) => (has ? tr('Saved. Type to replace it.') : '');

  const act = async (what: string, fn: () => Promise<void>, fail: string) => {
    setBusy(what);
    try { await fn(); } catch (e: any) {
      let msg = msgOf(e, fail);
      try { const b = JSON.parse(e?.body || '{}'); if (b.message) msg = b.message; } catch {}
      toast(msg, 'error');
    }
    setBusy(null);
  };
  const save = (extra: Record<string, unknown> = {}) => act('save', async () => {
    await api('/api/admin/comics/settings', { method: 'PUT', json: { ...form, ...extra } });
    setForm({});
    await qc.invalidateQueries({ queryKey: KEY });
  }, tr('Could not save'));
  const test = () => act('test', async () => {
    const r = await api<{ checks: Record<string, Check>; indexers: Indexer[] }>('/api/admin/comics/test', { method: 'POST', json: {} });
    setChecks(r.checks);
    setIndexers(r.indexers);
  }, tr('Could not test the connection'));
  const move = (s: Source, by: number) => {
    const order = [...data.sourceOrder];
    const at = order.indexOf(s);
    const to = at + by;
    if (to < 0 || to >= order.length) return;
    [order[at], order[to]] = [order[to], order[at]];
    void save({ sourceOrder: order });
  };
  const toggleSource = (s: Source, on: boolean) => save({ sourcesOff: on ? data.sourcesOff.filter((x) => x !== s) : [...data.sourcesOff, s] });
  const toggleIndexer = (id: number, on: boolean) =>
    save({ prowlarrIndexers: on ? [...new Set([...data.prowlarrIndexers, id])] : data.prowlarrIndexers.filter((x) => x !== id) });

  return (
    <div className="space-y-4 px-1 py-2" id="comics-settings">
      <p className="max-w-prose text-xs text-fog-500">
        {tr('Follow western comic runs issue by issue: Uchiyomi learns when each issue comes out, then looks for it on the sources below until it is in your library. Every key is set here for this server; nothing is built in.')}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm text-fog-200">
          <input type="checkbox" checked={data.enabled} disabled={!!busy} onChange={(e) => save({ enabled: e.target.checked })} />
          {tr('Follow comics')}
        </label>
        <Link href="/comics/" className="chip text-xs">{tr('Open Comics')}</Link>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-xs font-medium text-fog-300">{tr('Issue lists and release dates')}</legend>
        <p className="max-w-prose text-xs text-fog-500">
          {tr('Metron is asked first (a free account at metron.cloud), ComicVine second (a free API key from comicvine.gamespot.com/api). With neither, Uchiyomi just watches for the next issue number.')}
        </p>
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="text-xs text-fog-500">{tr('Metron username')}
            <input className={field} value={text('metronUser')} autoComplete="off" onChange={set('metronUser')} onBlur={commit} />
          </label>
          <label className="text-xs text-fog-500">{tr('Metron password')}
            <input className={field} type="password" autoComplete="new-password" value={form.metronPassword ?? ''} placeholder={secretPh(data.hasMetronPassword)} onChange={set('metronPassword')} onBlur={commit} />
          </label>
          <label className="text-xs text-fog-500">{tr('ComicVine API key')}
            <input className={field} type="password" autoComplete="new-password" value={form.comicvineKey ?? ''} placeholder={secretPh(data.hasComicvineKey)} onChange={set('comicvineKey')} onBlur={commit} />
          </label>
        </div>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-xs font-medium text-fog-300">{tr('Download services')}</legend>
        <p className="max-w-prose text-xs text-fog-500">
          {tr('GetComics and the Internet Archive need nothing. Libgen is searched through your Shelfmark (its Libgen search must be on). Usenet needs Prowlarr to search and SABnzbd to download; SABnzbd\'s finished folder must be mounted into Uchiyomi (map the path below if it differs).')}
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-xs text-fog-500">{tr('Shelfmark address')}
            <input className={field} value={text('shelfmarkUrl')} placeholder="http://shelfmark:8084" dir="ltr" onChange={set('shelfmarkUrl')} onBlur={commit} />
          </label>
          <label className="text-xs text-fog-500">{tr('Shelfmark API key (only if it asks for a login)')}
            <input className={field} type="password" autoComplete="new-password" value={form.shelfmarkKey ?? ''} placeholder={secretPh(data.hasShelfmarkKey)} onChange={set('shelfmarkKey')} onBlur={commit} />
          </label>
          <label className="text-xs text-fog-500">{tr('Prowlarr address')}
            <input className={field} value={text('prowlarrUrl')} placeholder="http://prowlarr:9696" dir="ltr" onChange={set('prowlarrUrl')} onBlur={commit} />
          </label>
          <label className="text-xs text-fog-500">{tr('Prowlarr API key')}
            <input className={field} type="password" autoComplete="new-password" value={form.prowlarrKey ?? ''} placeholder={secretPh(data.hasProwlarrKey)} onChange={set('prowlarrKey')} onBlur={commit} />
          </label>
          <label className="text-xs text-fog-500">{tr('SABnzbd address')}
            <input className={field} value={text('sabUrl')} placeholder="http://sabnzbd:8080" dir="ltr" onChange={set('sabUrl')} onBlur={commit} />
          </label>
          <label className="text-xs text-fog-500">{tr('SABnzbd API key')}
            <input className={field} type="password" autoComplete="new-password" value={form.sabKey ?? ''} placeholder={secretPh(data.hasSabKey)} onChange={set('sabKey')} onBlur={commit} />
          </label>
          <label className="text-xs text-fog-500">{tr('SABnzbd category')}
            <input className={field} value={text('sabCategory')} dir="ltr" onChange={set('sabCategory')} onBlur={commit} />
          </label>
          <label className="text-xs text-fog-500">{tr('SABnzbd\'s download folder, as SABnzbd names it')}
            <input className={field} value={text('sabPathFrom')} placeholder={SAB_FROM_HINT} dir="ltr" onChange={set('sabPathFrom')} onBlur={commit} />
          </label>
          <label className="text-xs text-fog-500">{tr('The same folder inside this container (leave empty when the path is the same)')}
            <input className={field} value={text('sabPathTo')} placeholder={SAB_TO_HINT} dir="ltr" onChange={set('sabPathTo')} onBlur={commit} />
          </label>
          <label className="text-xs text-fog-500">{tr('Drop folder (a path inside this container; comics put there are filed into the followed runs)')}
            <input className={field} value={text('inboxDir')} placeholder={INBOX_HINT} dir="ltr" onChange={set('inboxDir')} onBlur={commit} />
          </label>
        </div>
      </fieldset>

      <div className="flex flex-wrap items-center gap-2">
        <button className="chip text-xs disabled:opacity-50" disabled={!dirty || !!busy} onClick={() => save()}>{busy === 'save' ? tr('Saving…') : tr('Save')}</button>
        <button className="chip text-xs disabled:opacity-50" disabled={dirty || !!busy} onClick={test}>{busy === 'test' ? tr('Testing…') : tr('Test connection')}</button>
        {dirty && <span className="text-xs text-amber-300">{tr('Not saved yet')}</span>}
      </div>
      {checks && (
        <ul className="space-y-1 text-xs">
          {Object.entries(checks).map(([k, c]) => (
            <li key={k} className={c.ok === false ? 'text-amber-300' : c.ok ? 'text-emerald-300' : 'text-fog-500'}>
              <span className="text-fog-200">{k}</span>: {c.message}
            </li>
          ))}
        </ul>
      )}
      {indexers && indexers.some((x) => x.protocol === 'usenet') && (
        <fieldset className="space-y-1">
          <legend className="text-xs font-medium text-fog-300">{tr('Usenet indexers to search (none ticked = all of them)')}</legend>
          {indexers.filter((x) => x.protocol === 'usenet').map((x) => (
            <label key={x.id} className="flex items-center gap-2 text-xs text-fog-300">
              <input type="checkbox" checked={data.prowlarrIndexers.includes(x.id)} disabled={!!busy} onChange={(e) => toggleIndexer(x.id, e.target.checked)} />
              {x.name}{!x.comics && <span className="text-fog-500"> · {tr('no comics category')}</span>}
            </label>
          ))}
        </fieldset>
      )}

      <fieldset className="space-y-1">
        <legend className="text-xs font-medium text-fog-300">{tr('Sources, in the order they are asked')}</legend>
        <p className="max-w-prose text-xs text-fog-500">{tr('The first source with a match for a wanted issue wins. GetComics and the Internet Archive are also read for new posts every 15 minutes.')}</p>
        <ol className="space-y-1">
          {data.sourceOrder.map((s, i) => (
            <li key={s} className="flex flex-wrap items-center gap-2 text-sm text-fog-200">
              <input type="checkbox" aria-label={SOURCE_LABEL[s]} checked={!data.sourcesOff.includes(s)} disabled={!!busy} onChange={(e) => toggleSource(s, e.target.checked)} />
              <span className="min-w-32">{i + 1}. {SOURCE_LABEL[s]}</span>
              {!data.ready[s] && <span className="text-xs text-amber-300">{tr('not set up')}</span>}
              <button className="chip text-xs disabled:opacity-50" disabled={!!busy || i === 0} onClick={() => move(s, -1)} aria-label={tr('Move up')}>↑</button>
              <button className="chip text-xs disabled:opacity-50" disabled={!!busy || i === data.sourceOrder.length - 1} onClick={() => move(s, 1)} aria-label={tr('Move down')}>↓</button>
            </li>
          ))}
        </ol>
      </fieldset>
    </div>
  );
}
