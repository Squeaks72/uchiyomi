'use client';
// Western comics (fork): one followed run's issues -- what is out, coming and looked for -- with the hand on each
// issue (search now, want, ignore) and on the run (what is wanted, refresh, stop following). Opened from the Comics
// page and from a comic's own series page (ComicRunBar). Admin routes: following and fetching is the server's work.
import { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { t as tr } from '@/lib/i18n';
import { relativeTime } from '@/lib/format';
import { useToast } from '@/components/Toast';
import { Modal, msgOf } from '@/components/ConfirmDialog';

export type Want = 'new' | 'all' | 'off';
export type State = 'upcoming' | 'wanted' | 'pending' | 'held' | 'missing' | 'ignored';
export interface Run {
  seriesId: string; title: string; runYear: number | null; publisher: string | null; metronId: number | null; cvId: number | null;
  want: Want; refreshedAt: string | null; refreshNote: string | null; held: number; wanted: number; pending: number; missing: number;
  nextDate: string | null; nextNumber: string | null;
}
export interface Issue { id: string; number: string; title: string | null; storeDate: string | null; state: State; attempts: number; lastTry: string | null; nextTry: string | null; lastNote: string | null; bookId: string | null }
export interface Hit { provider: 'metron' | 'comicvine'; id: number; name: string; year: number | null; publisher: string | null; issues: number | null }
export interface Found { source: string; key: string; title: string; size: number | null; ref: Record<string, unknown>; score: number; reason: string }
export interface Calendar {
  upcoming: Array<{ id: string; seriesId: string; title: string; number: string; storeDate: string; state: State }>;
  wanted: Array<{ id: string; seriesId: string; title: string; number: string; storeDate: string | null; state: State; attempts: number; nextTry: string | null; lastNote: string | null }>;
  recent: Array<{ at: string; source: string; title: string; outcome: string; note: string | null; series: string | null; number: string | null }>;
}

export const day = (d: string | null) => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : '');
const mb = (n: number | null) => (n ? `${Math.round(n / 1048576)} MB` : '');

export function stateLabel(s: State): string {
  switch (s) {
    case 'upcoming': return tr('Coming');
    case 'wanted': return tr('Looking');
    case 'pending': return tr('Downloading');
    case 'held': return tr('In library');
    case 'missing': return tr('Not wanted');
    case 'ignored': return tr('Ignored');
  }
}
export const stateTone: Record<State, string> = {
  upcoming: 'text-sky-300', wanted: 'text-amber-300', pending: 'text-violet-300', held: 'text-emerald-300', missing: 'text-fog-500', ignored: 'text-fog-500',
};

export function useFail() {
  const toast = useToast();
  return (e: any, fallback: string) => {
    let msg = msgOf(e, fallback);
    try { const b = JSON.parse(e?.body || '{}'); if (b.message) msg = b.message; } catch {}
    toast(msg, 'error');
  };
}

export function RunDialog({ run, onClose }: { run: Run; onClose: () => void }) {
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

export function SearchDialog({ runTitle, issue, onClose }: { runTitle: string; issue: Issue; onClose: () => void }) {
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

/**
 * The band above a comic's chapter list on its series page: how the run stands (in library, looked for, next issue and
 * its date) and the way into its issues. Nothing for a series that is not a followed run.
 */
export function ComicRunBar({ seriesId }: { seriesId: string }) {
  const [open, setOpen] = useState(false);
  const { data } = useQuery({
    queryKey: ['comics-run', seriesId],
    queryFn: () => api<{ run: Run | null; issues: Issue[] }>(`/api/admin/comics/runs/${encodeURIComponent(seriesId)}`),
    // Every minute only for a followed run: every manga page an admin left open asked again each minute for a run it has not.
    refetchInterval: (q) => (q.state.data?.run ? 60_000 : false),
  });
  const run = data?.run;
  if (!run) return null;
  const parts = [
    run.wanted ? (run.wanted === 1 ? tr('Looking for 1 issue') : tr('Looking for {n} issues', { n: run.wanted })) : null,
    run.pending ? (run.pending === 1 ? tr('1 issue downloading') : tr('{n} issues downloading', { n: run.pending })) : null,
    run.nextNumber ? tr('Next: #{n} on {date}', { n: run.nextNumber, date: day(run.nextDate) }) : null,
  ].filter(Boolean);
  return (
    <div data-comic-run className="mb-3 flex flex-wrap items-center gap-2 rounded border border-ink-800 px-3 py-2 text-xs text-fog-400">
      <span className="text-fog-200">{tr('Comic run')}</span>
      {parts.map((p) => <span key={p}>· {p}</span>)}
      <button type="button" className="chip ms-auto text-xs" onClick={() => setOpen(true)}>{tr('Issues and release dates')}</button>
      {open && <RunDialog run={run} onClose={() => setOpen(false)} />}
    </div>
  );
}
