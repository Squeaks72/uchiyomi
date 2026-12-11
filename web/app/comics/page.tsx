'use client';
// Comics (fork, 2026-12-11; bff lib/comics): the western comic runs this server follows issue by issue -- the calendar
// of what is out and coming, the issues still looked for, what was fetched lately -- and following a new run.
// An admin's page: following and fetching is the server's work. Settings live in Admin → Settings → Connections.
import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { t as tr } from '@/lib/i18n';
import { relativeTime } from '@/lib/format';
import { useAuth } from '@/lib/auth';
import { useToast } from '@/components/Toast';
import { Modal, msgOf } from '@/components/ConfirmDialog';
import { BackLink, Breadcrumb } from '@/components/BackLink';

type Want = 'new' | 'all' | 'off';
type State = 'upcoming' | 'wanted' | 'pending' | 'held' | 'missing' | 'ignored';
interface Run {
  seriesId: string; title: string; runYear: number | null; publisher: string | null; metronId: number | null; cvId: number | null;
  want: Want; refreshedAt: string | null; refreshNote: string | null; held: number; wanted: number; pending: number; missing: number;
  nextDate: string | null; nextNumber: string | null;
}
interface Issue { id: string; number: string; title: string | null; storeDate: string | null; state: State; attempts: number; lastTry: string | null; nextTry: string | null; lastNote: string | null; bookId: string | null }
interface Hit { provider: 'metron' | 'comicvine'; id: number; name: string; year: number | null; publisher: string | null; issues: number | null }
interface Found { source: string; key: string; title: string; size: number | null; ref: Record<string, unknown>; score: number; reason: string }
interface Calendar {
  upcoming: Array<{ id: string; seriesId: string; title: string; number: string; storeDate: string; state: State }>;
  wanted: Array<{ id: string; seriesId: string; title: string; number: string; storeDate: string | null; state: State; attempts: number; nextTry: string | null; lastNote: string | null }>;
  recent: Array<{ at: string; source: string; title: string; outcome: string; note: string | null; series: string | null; number: string | null }>;
}

/** Example values in the follow form: a run's name and the year it began, not words to translate. */
const NAME_HINT = 'Batman';
const YEAR_HINT = '2025';
const field = 'w-full rounded border border-ink-700 bg-transparent px-2 py-1.5 text-sm text-fog-100';
const day = (d: string | null) => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : '');
const mb = (n: number | null) => (n ? `${Math.round(n / 1048576)} MB` : '');

function stateLabel(s: State): string {
  switch (s) {
    case 'upcoming': return tr('Coming');
    case 'wanted': return tr('Looking');
    case 'pending': return tr('Downloading');
    case 'held': return tr('In library');
    case 'missing': return tr('Not wanted');
    case 'ignored': return tr('Ignored');
  }
}
const stateTone: Record<State, string> = {
  upcoming: 'text-sky-300', wanted: 'text-amber-300', pending: 'text-violet-300', held: 'text-emerald-300', missing: 'text-fog-500', ignored: 'text-fog-500',
};

function useFail() {
  const toast = useToast();
  return (e: any, fallback: string) => {
    let msg = msgOf(e, fallback);
    try { const b = JSON.parse(e?.body || '{}'); if (b.message) msg = b.message; } catch {}
    toast(msg, 'error');
  };
}

export default function ComicsPage() {
  return <Suspense fallback={null}><ComicsInner /></Suspense>;
}

function ComicsInner() {
  const { isAdmin, status } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const fail = useFail();
  const settings = useQuery({ queryKey: ['admin-comics-settings'], queryFn: () => api<{ enabled: boolean }>('/api/admin/comics/settings'), enabled: isAdmin });
  const runs = useQuery({ queryKey: ['comics-runs'], queryFn: () => api<{ runs: Run[] }>('/api/admin/comics/runs'), enabled: isAdmin, refetchInterval: 60_000 });
  const cal = useQuery({ queryKey: ['comics-calendar'], queryFn: () => api<Calendar>('/api/admin/comics/calendar'), enabled: isAdmin, refetchInterval: 60_000 });
  const [open, setOpen] = useState<Run | null>(null);
  const [following, setFollowing] = useState(false);
  if (status !== 'loading' && !isAdmin) return <p className="p-6 text-sm text-fog-400">{tr('Only an admin can manage comics.')}</p>;

  const refreshAll = () => { void qc.invalidateQueries({ queryKey: ['comics-runs'] }); void qc.invalidateQueries({ queryKey: ['comics-calendar'] }); };
  const runNow = async () => {
    try { await api('/api/admin/comics/run', { method: 'POST', json: {} }); toast(tr('Checking now. New finds show up here in a few minutes.'), 'info'); }
    catch (e) { fail(e, tr('Could not start the check')); }
  };
  const inbox = async () => {
    try {
      const r = await api<{ filed: number; left: string[] }>('/api/admin/comics/inbox', { method: 'POST', json: {} });
      toast(tr('Filed {n} from the drop folder; {m} left there (no followed issue matched).', { n: r.filed, m: r.left.length }), 'success');
      refreshAll();
    } catch (e) { fail(e, tr('Could not read the drop folder')); }
  };

  const byDay = new Map<string, Calendar['upcoming']>();
  for (const u of cal.data?.upcoming ?? []) byDay.set(String(u.storeDate).slice(0, 10), [...(byDay.get(String(u.storeDate).slice(0, 10)) ?? []), u]);

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 pb-24 lg:px-0">
      <Breadcrumb trail={[{ label: tr('Home'), href: '/' }]} current={tr('Comics')} />
      <div className="flex flex-wrap items-center gap-3 pt-4 lg:pt-0">
        <BackLink fallback="/" phoneOnly />
        <h1 className="flex-1 text-2xl font-semibold text-fog-100">{tr('Comics')}</h1>
        <button className="chip text-xs" onClick={() => setFollowing(true)}>{tr('Follow a run')}</button>
        <button className="chip text-xs" onClick={runNow}>{tr('Check now')}</button>
        <button className="chip text-xs" onClick={inbox}>{tr('File the drop folder')}</button>
        <Link className="chip text-xs" href="/admin/?tab=Server&section=comics-sources">{tr('Settings')}</Link>
      </div>
      {settings.data && !settings.data.enabled && (
        <p className="rounded border border-amber-500/40 p-3 text-sm text-amber-200">
          {tr('Comics are switched off: nothing is looked for until you switch them on in Settings.')}
        </p>
      )}

      <section className="space-y-2">
        <h2 className="text-lg font-medium text-fog-100">{tr('Followed runs')}</h2>
        {!runs.data?.runs.length && <p className="text-sm text-fog-400">{tr('No runs followed yet.')}</p>}
        <ul className="divide-y divide-ink-800 rounded border border-ink-800">
          {(runs.data?.runs ?? []).map((r) => (
            <li key={r.seriesId}>
              <button className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-start hover:bg-ink-800/50" onClick={() => setOpen(r)}>
                <span className="min-w-0 flex-1 truncate text-sm text-fog-100">{r.title}</span>
                <span className="text-xs text-emerald-300">{tr('{n} in library', { n: r.held })}</span>
                {!!(r.wanted + r.pending) && <span className="text-xs text-amber-300">{tr('{n} looking', { n: r.wanted + r.pending })}</span>}
                {r.nextDate && <span className="text-xs text-sky-300">{tr('#{n} on {date}', { n: r.nextNumber ?? '?', date: day(r.nextDate) })}</span>}
                {r.want === 'off' && <span className="text-xs text-fog-500">{tr('tracking only')}</span>}
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-medium text-fog-100">{tr('Calendar')}</h2>
        {!byDay.size && <p className="text-sm text-fog-400">{tr('No release dates yet. They come from Metron or ComicVine (Settings).')}</p>}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[...byDay.entries()].map(([d, list]) => (
            <div key={d} className="rounded border border-ink-800 p-3">
              <p className="mb-1 text-xs font-medium text-fog-300">{day(d)}</p>
              <ul className="space-y-0.5 text-sm">
                {list.map((u) => (
                  <li key={u.id} className="flex gap-2">
                    <Link className="min-w-0 flex-1 truncate text-fog-100 hover:underline" href={`/series/?id=${encodeURIComponent(u.seriesId)}`}>{u.title} #{u.number}</Link>
                    <span className={`text-xs ${stateTone[u.state]}`}>{stateLabel(u.state)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-medium text-fog-100">{tr('Still looking')}</h2>
        {!cal.data?.wanted.length && <p className="text-sm text-fog-400">{tr('Nothing is missing.')}</p>}
        <ul className="space-y-1 text-sm">
          {(cal.data?.wanted ?? []).map((w) => (
            <li key={w.id} className="flex flex-wrap gap-x-3">
              <span className="text-fog-100">{w.title} #{w.number}</span>
              <span className={`text-xs ${stateTone[w.state]}`}>{stateLabel(w.state)}</span>
              <span className="text-xs text-fog-500">
                {w.state === 'pending' ? (w.lastNote ?? '') : tr('searched {n}×, next {when}', { n: w.attempts, when: w.nextTry ? relativeTime(w.nextTry) : tr('soon') })}
              </span>
              {w.state === 'wanted' && w.lastNote && <span className="w-full truncate text-xs text-fog-500">{w.lastNote}</span>}
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-medium text-fog-100">{tr('Lately')}</h2>
        <ul className="space-y-1 text-xs text-fog-400">
          {(cal.data?.recent ?? []).map((g, i) => (
            <li key={i}>
              <span className="text-fog-500">{relativeTime(g.at)}</span> · <span className="text-fog-200">{g.series ? `${g.series} #${g.number}` : g.title}</span> · {g.source} · {g.outcome}{g.note ? ` — ${g.note}` : ''}
            </li>
          ))}
        </ul>
      </section>

      {following && <FollowDialog onClose={() => setFollowing(false)} onDone={() => { setFollowing(false); refreshAll(); }} />}
      {open && <RunDialog run={open} onClose={() => { setOpen(null); refreshAll(); }} />}
    </div>
  );
}

function FollowDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const fail = useFail();
  const toast = useToast();
  const [name, setName] = useState('');
  const [year, setYear] = useState('');
  const [want, setWant] = useState<Want>('new');
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const lookup = async () => {
    setBusy(true);
    try { setHits((await api<{ results: Hit[] }>(`/api/admin/comics/lookup?name=${encodeURIComponent(name)}`)).results); }
    catch (e) { fail(e, tr('Could not look it up')); }
    setBusy(false);
  };
  const follow = async (h: Hit | null) => {
    setBusy(true);
    try {
      await api('/api/admin/comics/runs', { method: 'POST', json: {
        title: h?.name ?? name.trim(), year: h?.year ?? (Number(year) || null), publisher: h?.publisher ?? null,
        provider: h?.provider ?? null, providerId: h?.id ?? null, want,
      } });
      toast(tr('Following {title}', { title: h?.name ?? name }), 'success');
      onDone();
    } catch (e) { fail(e, tr('Could not follow it')); }
    setBusy(false);
  };
  return (
    <Modal title={tr('Follow a run')} onClose={onClose} wide>
      <div className="space-y-3">
        <div className="grid gap-2 sm:grid-cols-[1fr_7rem]">
          <label className="text-xs text-fog-500">{tr('Name')}<input className={field} value={name} onChange={(e) => setName(e.target.value)} placeholder={NAME_HINT} /></label>
          <label className="text-xs text-fog-500">{tr('Year it began')}<input className={field} value={year} inputMode="numeric" onChange={(e) => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder={YEAR_HINT} /></label>
        </div>
        <label className="block text-xs text-fog-500">{tr('What to fetch')}
          <select className={field} value={want} onChange={(e) => setWant(e.target.value as Want)}>
            <option value="new">{tr('New issues from now on')}</option>
            <option value="all">{tr('Every issue, back issues too')}</option>
            <option value="off">{tr('Nothing: just track release dates')}</option>
          </select>
        </label>
        <div className="flex flex-wrap gap-2">
          <button className="chip text-xs disabled:opacity-50" disabled={busy || !name.trim()} onClick={lookup}>{tr('Look it up')}</button>
          <button className="chip text-xs disabled:opacity-50" disabled={busy || !name.trim()} onClick={() => follow(null)}>{tr('Follow without an issue list')}</button>
        </div>
        {hits && !hits.length && <p className="text-xs text-fog-400">{tr('Nothing found on Metron or ComicVine (are they set up?).')}</p>}
        <ul className="max-h-80 space-y-1 overflow-y-auto" data-lenis-prevent>
          {(hits ?? []).map((h) => (
            <li key={`${h.provider}:${h.id}`} className="flex items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate text-fog-100">{h.name}{h.year ? ` (${h.year})` : ''}</span>
              <span className="text-xs text-fog-500">{[h.publisher, h.issues != null ? (h.issues === 1 ? tr('1 issue') : tr('{n} issues', { n: h.issues })) : null, h.provider === 'metron' ? 'Metron' : 'ComicVine'].filter(Boolean).join(' · ')}</span>
              <button className="chip text-xs disabled:opacity-50" disabled={busy} onClick={() => follow(h)}>{tr('Follow')}</button>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}

function RunDialog({ run, onClose }: { run: Run; onClose: () => void }) {
  const fail = useFail();
  const toast = useToast();
  const qc = useQueryClient();
  const key = ['comics-run', run.seriesId];
  const { data } = useQuery({ queryKey: key, queryFn: () => api<{ run: Run | null; issues: Issue[] }>(`/api/admin/comics/runs/${encodeURIComponent(run.seriesId)}`), refetchInterval: 30_000 });
  const [searching, setSearching] = useState<Issue | null>(null);
  const [showAll, setShowAll] = useState(false);
  const reload = () => qc.invalidateQueries({ queryKey: key });
  const act = async (fn: () => Promise<unknown>, fallback: string) => { try { await fn(); await reload(); } catch (e) { fail(e, fallback); } };
  const issues = data?.issues ?? [];
  const shown = showAll ? issues : issues.filter((i) => i.state !== 'held' && i.state !== 'missing').concat(issues.filter((i) => i.state === 'held').slice(-5));
  const r = data?.run ?? run;
  return (
    <Modal title={r.title} onClose={onClose} xwide>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-fog-400">
          <Link className="chip" href={`/series/?id=${encodeURIComponent(r.seriesId)}`}>{tr('Open series')}</Link>
          <select className="rounded border border-ink-700 bg-transparent px-2 py-1 text-xs text-fog-100" value={r.want}
            onChange={(e) => act(() => api(`/api/admin/comics/runs/${encodeURIComponent(r.seriesId)}`, { method: 'PATCH', json: { want: e.target.value } }), tr('Could not save'))}>
            <option value="new">{tr('New issues from now on')}</option>
            <option value="all">{tr('Every issue, back issues too')}</option>
            <option value="off">{tr('Nothing: just track release dates')}</option>
          </select>
          <button className="chip" onClick={() => act(() => api(`/api/admin/comics/runs/${encodeURIComponent(r.seriesId)}/refresh`, { method: 'POST', json: {} }), tr('Could not refresh'))}>{tr('Refresh the issue list')}</button>
          <button className="chip" onClick={() => act(async () => {
            await api(`/api/admin/comics/runs/${encodeURIComponent(r.seriesId)}`, { method: 'DELETE' });
            toast(tr('No longer following {title}. Its files stay.', { title: r.title }), 'success');
            onClose();
          }, tr('Could not stop following'))}>{tr('Stop following')}</button>
          <span>{r.refreshNote ?? ''}{r.refreshedAt ? ` · ${relativeTime(r.refreshedAt)}` : ''}</span>
        </div>
        <ul className="max-h-[60vh] divide-y divide-ink-800 overflow-y-auto rounded border border-ink-800" data-lenis-prevent>
          {shown.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 text-sm">
              <span className="w-14 text-fog-100">#{i.number}</span>
              <span className="min-w-0 flex-1 truncate text-fog-300">{i.title ?? ''}</span>
              <span className="text-xs text-fog-500">{day(i.storeDate)}</span>
              <span className={`w-24 text-xs ${stateTone[i.state]}`}>{stateLabel(i.state)}</span>
              {i.state !== 'held' && (
                <span className="flex gap-1">
                  <button className="chip text-xs" onClick={() => setSearching(i)}>{tr('Search')}</button>
                  {i.state !== 'wanted' && i.state !== 'pending' && <button className="chip text-xs" onClick={() => act(() => api(`/api/admin/comics/issues/${i.id}/state`, { method: 'PUT', json: { action: 'want' } }), tr('Could not save'))}>{tr('Want')}</button>}
                  {i.state === 'wanted' && <button className="chip text-xs" onClick={() => act(() => api(`/api/admin/comics/issues/${i.id}/state`, { method: 'PUT', json: { action: 'ignore' } }), tr('Could not save'))}>{tr('Ignore')}</button>}
                </span>
              )}
              {i.lastNote && i.state !== 'held' && <span className="w-full truncate text-xs text-fog-500">{i.lastNote}</span>}
            </li>
          ))}
        </ul>
        {issues.length > shown.length && <button className="chip text-xs" onClick={() => setShowAll(true)}>{issues.length === 1 ? tr('Show all 1 issue') : tr('Show all {n} issues', { n: issues.length })}</button>}
      </div>
      {searching && <SearchDialog runTitle={r.title} issue={searching} onClose={() => { setSearching(null); void reload(); }} />}
    </Modal>
  );
}

function SearchDialog({ runTitle, issue, onClose }: { runTitle: string; issue: Issue; onClose: () => void }) {
  const fail = useFail();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const { data, isFetching } = useQuery({
    queryKey: ['comics-search', issue.id],
    queryFn: () => api<{ results: Found[]; errors: Record<string, string> }>(`/api/admin/comics/issues/${issue.id}/search`, { method: 'POST', json: {} }),
    staleTime: 60_000,
  });
  const grab = async (f: Found) => {
    setBusy(f.key);
    try {
      const r = await api<{ result: 'held' | 'pending' }>(`/api/admin/comics/issues/${issue.id}/grab`, { method: 'POST', json: { source: f.source, key: f.key, title: f.title, size: f.size, ref: f.ref, score: f.score } });
      toast(r.result === 'held' ? tr('In your library') : tr('Sent to SABnzbd'), 'success');
      onClose();
    } catch (e) { fail(e, tr('Could not fetch it')); }
    setBusy(null);
  };
  return (
    <Modal title={tr('{title} #{n}', { title: runTitle, n: issue.number })} onClose={onClose} xwide>
      {isFetching && <p className="text-sm text-fog-400">{tr('Asking every source… this can take a minute.')}</p>}
      {data && Object.entries(data.errors).map(([s, m]) => <p key={s} className="text-xs text-amber-300">{s}: {m}</p>)}
      {data && !data.results.length && <p className="text-sm text-fog-400">{tr('No source has it yet.')}</p>}
      <ul className="max-h-[60vh] space-y-1 overflow-y-auto" data-lenis-prevent>
        {(data?.results ?? []).map((f) => (
          <li key={`${f.source}:${f.key}`} className={`flex flex-wrap items-center gap-2 text-sm ${f.score ? '' : 'opacity-60'}`}>
            <span className="w-20 text-xs text-fog-500">{f.source}</span>
            <span className="min-w-0 flex-1 break-all text-fog-100">{f.title}</span>
            <span className="text-xs text-fog-500">{mb(f.size)}</span>
            <span className={`text-xs ${f.score ? 'text-emerald-300' : 'text-fog-500'}`}>{f.score ? tr('match ({reason})', { reason: f.reason }) : f.reason}</span>
            <button className="chip text-xs disabled:opacity-50" disabled={!!busy} onClick={() => grab(f)}>{busy === f.key ? tr('Fetching…') : tr('Fetch')}</button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
