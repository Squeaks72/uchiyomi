'use client';
// One by one (2026-12-14): move a source's series to other sources a series at a time, choosing each match.
//
// The owner: Replace did nothing for HentaiFox (EN) -- all 34 of its series list one chapter, and a match is judged by
// lining chapter numbers up, which needs three. A Replace run now moves the short series it is SURE of (bff
// lib/shortMatch.ts: same title, the only one of it on that source, as many chapters, authors that agree) and this step
// is for everything else, and for moving off a source that still works:
//   1. Where to look -- the sources to search, in order (the server suggests the replaced source's kind and language,
//      most used first), what comes along, and whether the old source stays as a backup;
//   2. each series in turn -- the entry as it is now beside the candidates the chosen sources gave for its title (cover,
//      title, author, chapter count, latest chapter, why it is or is not sure), a sure one picked already; Search by hand
//      with your own words; Move here, Add as extra source, Skip, or Delete from library (2026-12-16: confirmed with the
//      title, the chapters downloaded and their size; bff lib/deleteFromLibrary.ts sets the files aside and keeps it
//      undoable for two weeks in Health's Recent repairs). Undo puts the last move -- or delete -- back.
//   3. done -- what moved, what was deleted, what was skipped, and going through the skipped ones again.
// Nothing is lost by stopping: the chosen sources and the skipped series are kept on the account (settings.oneByOne),
// and a moved series is simply no longer on the source. Moves go through POST /api/admin/series/:id/attach-source (bff
// lib/manualAttach.ts), the series page's own checked write: the series keeps its id, so read progress, bookmarks, lists,
// ratings, tracking and downloaded files all stay with it.
import { useEffect, useId, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, img } from '@/lib/api';
import { revealed } from '@/lib/adult';
import { useAuth } from '@/lib/auth';
import { t as tr } from '@/lib/i18n';
import { bytes, numberText } from '@/lib/format';
import { sourceWithLang } from '@/lib/sourceLabel';
import {
  candidatesUrl, chaptersLine, doneCounts, doubtLine, moveTarget, nextSeries, preselect, savedFor, withSaved,
  type OneByOneAnswer, type OneByOneCandidate, type OneByOneQueue, type OneByOneSaved, type OneByOneSeries,
} from '@/lib/oneByOne';
import { Sheet, Img } from '@/components/ui';
import { SourceIcon } from '@/components/SourcePicker';
import { sourceCover } from '@/components/cards';
import { msgOf } from '@/components/ConfirmDialog';
import { undoWhyText, type UndoResult } from '@/lib/undo';
import { IcCheck, IcSearch, IcX } from '@/components/icons';

type Stage = 'setup' | 'series' | 'done';
/** What Delete from library's confirmation shows (GET /api/admin/series/:id/delete-from-library). */
interface DeleteFacts { id: string; title: string; files: number; bytes: number; outside: number }
interface LastMove {
  seriesId: string; title: string; to: string;
  /**
   * `follower`: added as an extra source, the series left where it was; Undo unfollows it. `deleted`: deleted from the
   * library; Undo is its run's (`runId`), which puts the series, its files and everything about it back.
   */
  kind: 'main' | 'follower' | 'deleted';
  runId?: string;
  /** The source the series came from, for Undo: attach it back, or (kept as a backup) make it main again. */
  from: { source: string; sourceSeriesId: string } | null;
  toSource: string;
}

/** A refusal's code, from a failed call's body. */
const errorCode = (e: unknown): string => {
  if (!(e instanceof ApiError)) return '';
  try { return String(JSON.parse(e.body || '{}').error ?? ''); } catch { return ''; }
};

export function OneByOne({ sourceId, name, onClose, onBack }: {
  sourceId: string;
  name: string;
  onClose: () => void;
  /** Back to the Replace dialog's question, when it was opened from there. */
  onBack?: () => void;
}) {
  const client = useQueryClient();
  const { user, setSettings } = useAuth();
  const queueKey = ['one-by-one', sourceId];
  const queue = useQuery({
    queryKey: queueKey,
    queryFn: () => api<OneByOneQueue>(revealed(`/api/admin/sources/${encodeURIComponent(sourceId)}/one-by-one`)),
    staleTime: 0,
  });
  const store = user?.settings?.oneByOne;
  const saved = savedFor(store, sourceId, queue.data);
  const save = (next: Partial<OneByOneSaved>) => {
    const all = withSaved(store, sourceId, { ...saved, ...next });
    setSettings({ oneByOne: all });
    void api('/api/settings', { method: 'PUT', json: { oneByOne: all } }).catch(() => {});
  };
  const [stage, setStage] = useState<Stage>('setup');
  // This visit's moves: off the queue at once, before the server's answer says so.
  const [moved, setMoved] = useState<string[]>([]);
  // Those of them deleted from the library rather than moved: their own count on the done screen.
  const [deleted, setDeleted] = useState<string[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [last, setLast] = useState<LastMove | null>(null);
  const series = queue.data?.series ?? [];
  const current = series.find((s) => s.id === currentId && !moved.includes(s.id)) ?? null;
  const left = series.filter((s) => !moved.includes(s.id)).length;

  const goNext = (after: string | null, skipped = saved.skipped) => {
    const n = nextSeries(series, { skipped, moved, after });
    setCurrentId(n?.id ?? null);
    setStage(n ? 'series' : 'done');
  };
  const start = () => goNext(null);
  const skip = (id: string) => {
    const skipped = saved.skipped.includes(id) ? saved.skipped : [...saved.skipped, id];
    save({ skipped });
    goNext(id, skipped);
  };
  const afterMove = (s: OneByOneSeries, to: { id: string; name: string }, kind: 'main' | 'follower', kept: boolean) => {
    const nowMoved = [...moved, s.id];
    setMoved(nowMoved);
    setLast({
      seriesId: s.id, title: s.title, to: to.name, toSource: to.id, kind,
      from: kind === 'main' && !kept && s.sourceSeriesId ? { source: sourceId, sourceSeriesId: s.sourceSeriesId } : null,
    });
    // A series skipped before and moved now is no longer skipped.
    if (saved.skipped.includes(s.id)) save({ skipped: saved.skipped.filter((x) => x !== s.id) });
    const n = nextSeries(series, { skipped: saved.skipped, moved: nowMoved, after: s.id });
    setCurrentId(n?.id ?? null);
    setStage(n ? 'series' : 'done');
  };
  const afterDelete = (s: OneByOneSeries, runId: string | null) => {
    const nowMoved = [...moved, s.id];
    setMoved(nowMoved);
    setDeleted((d) => (d.includes(s.id) ? d : [...d, s.id]));
    setLast(runId ? { seriesId: s.id, title: s.title, to: '', toSource: '', kind: 'deleted', runId, from: null } : null);
    if (saved.skipped.includes(s.id)) save({ skipped: saved.skipped.filter((x) => x !== s.id) });
    const n = nextSeries(series, { skipped: saved.skipped, moved: nowMoved, after: s.id });
    setCurrentId(n?.id ?? null);
    setStage(n ? 'series' : 'done');
  };
  const undo = async () => {
    if (!last) return;
    if (last.kind === 'deleted') {
      const r = await api<UndoResult>(`/api/admin/repair/runs/${encodeURIComponent(last.runId ?? '')}/undo`, { method: 'POST', json: {} });
      if (!r.undone) throw new Error(r.failed[0] ? `${tr('Could not put it back')}: ${undoWhyText(r.failed[0].why)}` : tr('Could not put it back'));
      setMoved((m) => m.filter((x) => x !== last.seriesId));
      setDeleted((d) => d.filter((x) => x !== last.seriesId));
      setCurrentId(last.seriesId);
      setStage('series');
      setLast(null);
      void client.invalidateQueries({ queryKey: queueKey });
      return;
    }
    const back = last.kind === 'follower'
      ? api(`/api/admin/series/${encodeURIComponent(last.seriesId)}/sources/${encodeURIComponent(last.toSource)}`, { method: 'DELETE' })
      : last.from
      ? api(`/api/admin/series/${encodeURIComponent(last.seriesId)}/attach-source`, { json: { source: last.from.source, sourceSeriesId: last.from.sourceSeriesId, as: 'main', old: 'drop', force: true } })
      : api(`/api/admin/series/${encodeURIComponent(last.seriesId)}/main-source`, { json: { sourceId, old: 'drop' } });
    await back;
    // Its listing again through the source it is back on: the switch's own refresh can find the series still busy with
    // the move's, and leave the old source's chapter rows missing until the next check.
    void api(`/api/admin/series/${encodeURIComponent(last.seriesId)}/check`, { json: {} }).catch(() => {});
    setMoved((m) => m.filter((x) => x !== last.seriesId));
    setCurrentId(last.seriesId);
    setStage('series');
    setLast(null);
    void client.invalidateQueries({ queryKey: queueKey });
  };

  const title = tr('Move {name}’s series one by one', { name });
  if (queue.isLoading || !queue.data) {
    return (
      <Sheet title={title} onClose={onClose} overBottomNav wrapTitle>
        {queue.isError
          ? <p role="alert" className="py-4 text-sm text-amber-300">{tr('Could not load this source’s series. Try again in a moment.')}</p>
          : <div role="status" aria-busy="true"><span className="sr-only">{tr('Loading…')}</span><div className="skeleton h-40 rounded-xl" /></div>}
      </Sheet>
    );
  }
  if (stage === 'setup') {
    return <Setup title={title} queue={queue.data} saved={saved} save={save} left={left} onClose={onClose} onBack={onBack} onStart={start} />;
  }
  if (stage === 'done' || !current) {
    const counts = doneCounts(series, { gone: moved, deleted, skipped: saved.skipped });
    return (
      <Sheet title={title} onClose={onClose} overBottomNav wrapTitle
        footer={
          <div className="flex flex-wrap items-center justify-end gap-2 pb-1">
            {saved.skipped.some((id) => series.some((s) => s.id === id && !moved.includes(id))) && (
              <button type="button" className="btn-key" data-onebyone-again
                onClick={() => { save({ skipped: [] }); const n = nextSeries(series, { skipped: [], moved, after: null }); setCurrentId(n?.id ?? null); setStage(n ? 'series' : 'done'); }}>
                {tr('Go through the skipped ones')}
              </button>
            )}
            <button type="button" className="btn-key btn-key-primary" onClick={onClose} data-onebyone-close>{tr('Close')}</button>
          </div>
        }>
        <div className="pb-3" data-onebyone-stage="done">
          <dl className="mt-1 grid grid-cols-4 gap-3">
            <Count n={counts.moved} label={tr('Moved')} tone="text-emerald-300" data="moved" />
            <Count n={counts.deleted} label={tr('Deleted')} tone={counts.deleted ? 'text-rose-300' : 'text-fog-50'} data="deleted" />
            <Count n={counts.skipped} label={tr('Skipped')} tone="text-fog-50" data="skipped" />
            <Count n={counts.left} label={tr('Left to do')} tone={counts.left ? 'text-amber-300' : 'text-fog-50'} data="left" />
          </dl>
          {last && <UndoLine last={last} onUndo={undo} />}
          <p className="mt-3 text-[13px] leading-snug text-fog-300">
            {left ? tr('The skipped series stay on {name}. Come back any time: this picks up where you stopped.', { name }) : tr('Every series has moved off {name}.', { name })}
          </p>
        </div>
      </Sheet>
    );
  }
  return (
    <SeriesStep key={current.id} title={title} queue={queue.data} s={current} saved={saved} save={save}
      position={series.filter((x) => !moved.includes(x.id)).indexOf(current) + 1} total={left} movedCount={moved.length}
      last={last} onUndo={undo} onClose={onClose} onSources={() => setStage('setup')}
      onSkip={() => skip(current.id)} onMoved={afterMove} onDeleted={afterDelete}
      prefetch={nextSeries(series, { skipped: saved.skipped, moved: [...moved, current.id], after: current.id })} />
  );
}

/** Step 1: where to look, in order; what comes along; the old source kept or not. */
function Setup({ title, queue, saved, save, left, onClose, onBack, onStart }: {
  title: string; queue: OneByOneQueue; saved: OneByOneSaved; save: (next: Partial<OneByOneSaved>) => void; left: number;
  onClose: () => void; onBack?: () => void; onStart: () => void;
}) {
  const ids = useId();
  const [adding, setAdding] = useState(false);
  const byId = useMemo(() => new Map(queue.targets.map((t) => [t.id, t])), [queue.targets]);
  const order = saved.targets.filter((id) => byId.has(id));
  const others = queue.targets.filter((t) => !order.includes(t.id));
  const skippedHere = saved.skipped.filter((id) => queue.series.some((s) => s.id === id)).length;
  const resume = skippedHere > 0;
  const from = queue.source;
  return (
    <Sheet title={title} onClose={onClose} overBottomNav wrapTitle
      subtitle={<span>{left === 1 ? tr('1 series on {name}', { name: from.name }) : tr('{n} series on {name}', { n: numberText(left), name: from.name })}</span>}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2 pb-1">
          {!order.length && <p role="status" className="me-auto min-w-0 flex-1 basis-48 text-xs text-amber-300/90">{tr('Choose at least one source to look on.')}</p>}
          <button type="button" className="btn-key" onClick={onBack ?? onClose} data-onebyone-back>{onBack ? tr('Back') : tr('Cancel')}</button>
          <button type="button" className="btn-key btn-key-primary" onClick={onStart} disabled={!order.length || left === 0} data-onebyone-start>
            {resume ? tr('Resume') : tr('Start')}
          </button>
        </div>
      }>
      <div className="space-y-4 pb-3" data-onebyone-stage="setup">
        <section>
          <h3 className="text-[13px] font-semibold text-fog-100">{tr('Where to look, in this order')}</h3>
          <p className="mt-0.5 text-xs leading-relaxed text-fog-500">{tr('Each series is searched on these sources by its title. A match found on a source higher up comes first.')}</p>
          {order.length > 0 && (
            <ol className="mt-2 divide-y divide-ink-800/70 rounded-xl border border-ink-700/60 bg-ink-900/40" data-onebyone-order>
              {order.map((id, i) => {
                const t = byId.get(id)!;
                return (
                  <li key={id} className="flex items-center gap-2 px-2.5 py-1.5" data-onebyone-target={id}>
                    <span aria-hidden className="w-4 shrink-0 text-center text-xs tabular-nums text-fog-500">{numberText(i + 1)}</span>
                    <SourceIcon id={t.id} name={t.name} size={20} />
                    <span className="min-w-0 flex-1 truncate text-[13px] text-fog-100">{sourceWithLang(t.name, t.lang)}</span>
                    <button type="button" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-fog-400 hover:bg-ink-800 disabled:opacity-30" disabled={i === 0}
                      aria-label={tr('Move {name} up', { name: t.name })} onClick={() => save({ targets: moveTarget(order, id, -1) })}>↑</button>
                    <button type="button" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-fog-400 hover:bg-ink-800 disabled:opacity-30" disabled={i === order.length - 1}
                      aria-label={tr('Move {name} down', { name: t.name })} onClick={() => save({ targets: moveTarget(order, id, 1) })}>↓</button>
                    <button type="button" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-fog-400 hover:bg-ink-800" aria-label={tr('Remove {name}', { name: t.name })}
                      onClick={() => save({ targets: order.filter((x) => x !== id) })}><IcX aria-hidden width={14} height={14} /></button>
                  </li>
                );
              })}
            </ol>
          )}
          <button type="button" onClick={() => setAdding((v) => !v)} aria-expanded={adding} disabled={!others.length}
            className="mt-2 text-xs text-accent disabled:text-fog-600" data-onebyone-add>
            {adding ? tr('Done adding') : tr('Add a source')}
          </button>
          {adding && (
            <ul className="mt-1.5 max-h-56 overflow-y-auto rounded-xl border border-ink-700/60 bg-ink-900/40 p-1" data-lenis-prevent>
              {others.map((t) => (
                <li key={t.id}>
                  <button type="button" onClick={() => save({ targets: [...order, t.id] })}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start text-xs text-fog-200 hover:bg-ink-800/60">
                    <SourceIcon id={t.id} name={t.name} size={16} />
                    <span className="min-w-0 flex-1 truncate">{sourceWithLang(t.name, t.lang)}</span>
                    {t.uses > 0 && <span className="shrink-0 tabular-nums text-fog-500">{tr('{n} series', { n: numberText(t.uses) })}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="rounded-xl border border-ink-700/60 bg-ink-900/40 p-3">
          <h3 className="text-[13px] font-semibold text-fog-100">{tr('What comes along')}</h3>
          <p className="mt-1 text-xs leading-relaxed text-fog-400">
            {tr('Everything. A series keeps its place in your library when its source changes: read progress, bookmarks, lists, ratings, tracking and downloaded chapters all stay with it. Only where new chapters come from changes.')}
          </p>
          <label htmlFor={`${ids}-keep`} className="mt-2.5 flex items-start gap-2.5 text-[13px] text-fog-200">
            <input id={`${ids}-keep`} type="checkbox" checked={saved.keepOld} onChange={(e) => save({ keepOld: e.target.checked })}
              className="mt-0.5 h-4 w-4 shrink-0 pointer-coarse:size-5 accent-[rgb(var(--accent))]" data-onebyone-keep />
            <span>{tr('Keep {name} as a backup source', { name: from.name })}</span>
          </label>
        </section>
        {resume && (
          <p className="text-xs leading-relaxed text-fog-400" data-onebyone-resume>
            {skippedHere === 1 ? tr('1 series skipped last time comes at the end.') : tr('{n} series skipped last time come at the end.', { n: numberText(skippedHere) })}
          </p>
        )}
      </div>
    </Sheet>
  );
}

/** Step 2: one series, its candidates, and the choice. */
function SeriesStep({ title, queue, s, saved, save, position, total, movedCount, last, onUndo, onClose, onSources, onSkip, onMoved, onDeleted, prefetch }: {
  title: string; queue: OneByOneQueue; s: OneByOneSeries; saved: OneByOneSaved; save: (next: Partial<OneByOneSaved>) => void;
  position: number; total: number; movedCount: number; last: LastMove | null; onUndo: () => Promise<void>;
  onClose: () => void; onSources: () => void; onSkip: () => void; onMoved: (s: OneByOneSeries, to: { id: string; name: string }, kind: 'main' | 'follower', kept: boolean) => void;
  onDeleted: (s: OneByOneSeries, runId: string | null) => void;
  prefetch: OneByOneSeries | null;
}) {
  const client = useQueryClient();
  const ids = useId();
  const targets = saved.targets.filter((id) => queue.targets.some((t) => t.id === id));
  const [typed, setTyped] = useState('');
  const [term, setTerm] = useState('');
  const answer = useQuery({
    queryKey: ['one-by-one-candidates', s.id, targets.join(','), term],
    queryFn: () => api<OneByOneAnswer>(revealed(candidatesUrl(s.id, targets, term))),
    staleTime: 5 * 60_000,
    retry: false,
  });
  // The next series' candidates are asked for while this one is read, so Skip or Move lands on a ready list.
  useEffect(() => {
    if (!prefetch || !answer.data) return;
    void client.prefetchQuery({
      queryKey: ['one-by-one-candidates', prefetch.id, targets.join(','), ''],
      queryFn: () => api<OneByOneAnswer>(revealed(candidatesUrl(prefetch.id, targets))),
      staleTime: 5 * 60_000,
    });
  }, [prefetch?.id, !!answer.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const candidates = answer.data?.candidates ?? [];
  const [pick, setPick] = useState<OneByOneCandidate | null>(null);
  const [touched, setTouched] = useState(false);
  const chosen = touched ? pick : pick ?? preselect(candidates);
  const [busy, setBusy] = useState<'main' | 'follower' | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [differs, setDiffers] = useState<'main' | 'follower' | null>(null);
  const quiet = answer.data?.asked.filter((a) => !a.answered) ?? [];
  const from = queue.source;
  const [deleting, setDeleting] = useState(false);

  const act = async (as: 'main' | 'follower', force = false) => {
    if (!chosen) return;
    setBusy(as); setRefusal(null); setDiffers(null);
    try {
      await api(`/api/admin/series/${encodeURIComponent(s.id)}/attach-source`, {
        json: {
          source: chosen.sourceId, sourceSeriesId: chosen.sourceSeriesId, as,
          ...(as === 'main' ? { old: saved.keepOld ? 'keep' : 'drop' } : {}), ...(force ? { force: true } : {}),
        },
      });
      onMoved(s, { id: chosen.sourceId, name: chosen.sourceName }, as, saved.keepOld);
    } catch (e) {
      setRefusal(msgOf(e, tr('Could not attach that source')));
      if (errorCode(e) === 'title_differs') setDiffers(as);
      setBusy(null);
    }
  };

  // The confirmation takes the sheet's place: a Modal would open under it (a Sheet paints over a Modal).
  if (deleting) return <DeleteConfirm s={s} onClose={onClose} onCancel={() => setDeleting(false)} onDeleted={(runId) => onDeleted(s, runId)} />;

  return (
    <Sheet title={title} onClose={onClose} overBottomNav wrapTitle
      footer={
        <div className="space-y-2 pb-1">
          {refusal && <p role="alert" className="text-xs leading-relaxed text-amber-300" data-onebyone-refusal>{refusal}</p>}
          {differs && (
            <button type="button" onClick={() => act(differs, true)} disabled={!!busy} className="btn-key w-full" data-onebyone-anyway>
              {tr('Move anyway')}
            </button>
          )}
          <label htmlFor={`${ids}-keep`} className="flex items-center gap-2 text-xs text-fog-400">
            <input id={`${ids}-keep`} type="checkbox" checked={saved.keepOld} onChange={(e) => save({ keepOld: e.target.checked })}
              className="pointer-coarse:size-5 pointer-coarse:shrink-0 accent-[rgb(var(--accent))]" />
            {tr('Keep {name} as a backup source', { name: from.name })}
          </label>
          <div className="flex justify-end">
            <button type="button" onClick={() => setDeleting(true)} disabled={!!busy}
              className="text-xs font-semibold text-rose-300 hover:text-rose-200 disabled:opacity-50" data-onebyone-delete>
              {tr('Delete from library')}
            </button>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={onSkip} disabled={!!busy} className="btn-key h-auto min-h-8 flex-1 py-1.5 leading-tight" data-onebyone-skip>{tr('Skip')}</button>
            <button type="button" onClick={() => act('follower')} disabled={!chosen || !!busy} className="btn-key h-auto min-h-8 flex-1 py-1.5 leading-tight" data-onebyone-follow>
              {busy === 'follower' ? tr('Working…') : tr('Add as extra source')}
            </button>
            <button type="button" onClick={() => act('main')} disabled={!chosen || !!busy} className="btn-key btn-key-primary h-auto min-h-8 flex-1 py-1.5 leading-tight" data-onebyone-move>
              {busy === 'main' ? tr('Working…') : tr('Move here')}
            </button>
          </div>
        </div>
      }>
      <div className="pb-3" data-onebyone-stage="series" data-onebyone-series={s.id}>
        <div className="flex items-center justify-between gap-2 text-[12px] tabular-nums text-fog-400">
          <span data-onebyone-position>{tr('{n} of {total}', { n: numberText(position), total: numberText(total) })}{movedCount ? ` · ${tr('{n} done', { n: numberText(movedCount) })}` : ''}</span>
          <button type="button" onClick={onSources} className="text-accent">{tr('Sources')}</button>
        </div>
        <div className="mt-1.5 h-1 overflow-hidden rounded-[3px] bg-ink-700" role="progressbar" aria-valuemin={0} aria-valuemax={total || 1} aria-valuenow={position - 1}>
          <div className="h-full origin-[var(--start)] bg-accent" style={{ transform: `scaleX(${total ? (position - 1) / total : 0})` }} />
        </div>
        {last && <UndoLine last={last} onUndo={onUndo} />}

        {/* The entry as it is now. */}
        <p className="mt-3 text-xs font-semibold text-fog-400">{tr('Now on {name}', { name: from.name })}</p>
        <div className="mt-1.5 flex gap-3 rounded-xl border border-ink-700 bg-ink-900/50 p-2.5" data-onebyone-current>
          <Img src={img.seriesThumb(s.id)} alt="" className="h-24 w-16 shrink-0 rounded" />
          <div className="min-w-0 flex-1">
            <p className="line-clamp-3 text-sm leading-snug text-fog-50" dir="auto">{s.title}</p>
            {/* The library may not know who made it; the server then asked its source's page (bff lib/oneByOne.ts). */}
            {(s.author ?? answer.data?.series.author) && (
              <p className="mt-0.5 truncate text-xs text-fog-400" dir="auto">{tr('by {author}', { author: (s.author ?? answer.data?.series.author)! })}</p>
            )}
            <p className="mt-0.5 text-xs text-fog-400">{chaptersLine(s.chapters, s.latest)}</p>
            {s.files > 0 && <p className="text-xs text-fog-500">{s.files === 1 ? tr('1 chapter downloaded') : tr('{n} chapters downloaded', { n: numberText(s.files) })}</p>}
          </div>
        </div>

        {/* Search by hand: the candidates again, for your own words. */}
        <form className="mt-3 flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); setTerm(typed.trim()); setPick(null); setTouched(false); }}>
          <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-ink-700 bg-ink-900/60 px-3 py-1.5 focus-within:border-accent">
            <IcSearch aria-hidden width={15} height={15} className="shrink-0 text-fog-500" />
            <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={tr('Search by hand…')} aria-label={tr('Search by hand…')}
              autoCapitalize="none" autoComplete="off" enterKeyHint="search" data-onebyone-term
              className="w-full min-w-0 bg-transparent text-sm text-fog-50 outline-hidden placeholder:text-fog-500" />
          </div>
          {term ? (
            <button type="button" className="btn-key" onClick={() => { setTerm(''); setTyped(''); setPick(null); setTouched(false); }}>{tr('By its title')}</button>
          ) : (
            <button type="submit" className="btn-key" disabled={typed.trim().length < 2} data-onebyone-search>{tr('Search')}</button>
          )}
        </form>

        <p className="mt-3 text-xs font-semibold text-fog-400">
          {term ? tr('Found for “{q}”', { q: term }) : tr('Found by its title')}
        </p>
        {answer.isFetching && !answer.data ? (
          <div role="status" aria-busy="true" className="mt-1.5 space-y-2">
            <span className="sr-only">{tr('Searching…')}</span>
            <p className="text-xs text-fog-500">{targets.length === 1 ? tr('Searching 1 source…') : tr('Searching {n} sources…', { n: numberText(targets.length) })}</p>
            {[0, 1].map((i) => <div key={i} className="skeleton h-24 rounded-xl" />)}
          </div>
        ) : answer.isError ? (
          <p role="alert" className="mt-1.5 text-sm text-amber-300">{tr('Search failed — try again.')}</p>
        ) : candidates.length === 0 ? (
          <p role="status" className="mt-1.5 text-[13px] leading-snug text-fog-400" data-onebyone-none>
            {tr('Nothing with this title on the sources you chose. Search by hand, add a source, or skip it.')}
          </p>
        ) : (
          <ul className="mt-1.5 space-y-2" data-onebyone-candidates>
            {candidates.map((c) => {
              const on = !!chosen && chosen.sourceId === c.sourceId && chosen.sourceSeriesId === c.sourceSeriesId;
              return (
                <li key={`${c.sourceId}:${c.sourceSeriesId}`}>
                  <button type="button" aria-pressed={on} disabled={!!busy}
                    onClick={() => { setPick(c); setTouched(true); setRefusal(null); setDiffers(null); }}
                    className={`flex w-full gap-3 rounded-xl border p-2.5 text-start ${on ? 'border-accent bg-accent-soft ring-1 ring-accent' : 'border-ink-700 bg-ink-900/40 hover:border-ink-600'}`}
                    data-onebyone-candidate={c.sourceId} data-sure={c.sure || undefined}>
                    <span className="relative shrink-0">
                      <Img src={sourceCover(c.sourceId, c.coverUrl)} alt="" fallbackSrc={c.coverUrl} className="h-24 w-16 rounded" />
                      {on && <span className="absolute end-1 top-1 grid size-5 place-items-center rounded-full bg-accent text-black"><IcCheck aria-hidden width={12} height={12} /></span>}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 text-xs text-fog-400">
                        <SourceIcon id={c.sourceId} name={c.sourceName} size={16} />
                        <span className="truncate">{c.sourceName}</span>
                      </span>
                      <span className="mt-0.5 line-clamp-3 block text-[13px] leading-snug text-fog-100" dir="auto">{c.title}</span>
                      {c.author && <span className="mt-0.5 block truncate text-xs text-fog-400" dir="auto">{tr('by {author}', { author: c.author })}</span>}
                      <span className="mt-0.5 block text-xs text-fog-400">{chaptersLine(c.chapters, c.latest)}</span>
                      <span className={`mt-1 inline-block rounded-[4px] px-1.5 text-xs font-semibold leading-5 ${c.sure ? 'bg-emerald-500/15 text-emerald-300' : 'bg-ink-800 text-fog-400'}`}>
                        {doubtLine(c)}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {quiet.length > 0 && (
          <p className="mt-2 text-xs text-fog-500">{tr('No answer from {names}', { names: quiet.map((q) => q.name).join(', ') })}</p>
        )}
      </div>
    </Sheet>
  );
}

/**
 * Delete from library's confirmation (bff lib/deleteFromLibrary.ts): the series' title, how many chapters are downloaded
 * and their size on disk; Delete or Cancel. The delete can be undone for two weeks, from the notice after it or from
 * Health's Recent repairs.
 */
function DeleteConfirm({ s, onClose, onCancel, onDeleted }: {
  s: OneByOneSeries; onClose: () => void; onCancel: () => void; onDeleted: (runId: string | null) => void;
}) {
  const url = `/api/admin/series/${encodeURIComponent(s.id)}/delete-from-library`;
  const facts = useQuery({ queryKey: ['delete-from-library', s.id], queryFn: () => api<DeleteFacts>(revealed(url)), staleTime: 0, retry: false });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const f = facts.data;
  const remove = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api<{ ok: boolean; undo?: { runId?: string } }>(url, { method: 'POST', json: {} });
      onDeleted(typeof r.undo?.runId === 'string' ? r.undo.runId : null);
    } catch (e) {
      setErr(msgOf(e, tr('Could not delete it')));
      setBusy(false);
    }
  };
  return (
    <Sheet title={tr('Delete from library?')} onClose={onClose} overBottomNav wrapTitle
      footer={
        <div className="space-y-2 pb-1">
          {err && <p role="alert" className="text-xs leading-relaxed text-amber-300" data-onebyone-delete-error>{err}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={onCancel} disabled={busy} className="btn-key h-auto min-h-8 flex-1 py-1.5" data-onebyone-delete-cancel>{tr('Cancel')}</button>
            <button type="button" onClick={remove} disabled={busy || !f}
              className="h-auto min-h-8 flex-1 rounded-lg bg-rose-500/90 py-1.5 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-40" data-onebyone-delete-confirm>
              {busy ? tr('Working…') : tr('Delete')}
            </button>
          </div>
        </div>
      }>
      <div className="pb-3 text-sm leading-relaxed text-fog-300" data-onebyone-stage="delete">
        <div className="flex gap-3 rounded-xl border border-ink-700 bg-ink-900/50 p-2.5">
          <Img src={img.seriesThumb(s.id)} alt="" className="h-24 w-16 shrink-0 rounded" />
          <div className="min-w-0 flex-1">
            <p className="line-clamp-3 text-sm font-semibold leading-snug text-fog-50" dir="auto" data-onebyone-delete-title>{f?.title ?? s.title}</p>
            {facts.isError ? (
              <p role="alert" className="mt-1 text-xs text-amber-300">{msgOf(facts.error, tr('Could not read what is downloaded'))}</p>
            ) : !f ? (
              <p role="status" className="mt-1 text-xs text-fog-500">{tr('Loading…')}</p>
            ) : (
              <p className="mt-1 text-xs text-fog-300" data-onebyone-delete-size>
                {f.files === 0 ? tr('No chapters downloaded')
                  : f.files === 1 ? tr('1 chapter downloaded · {size} on disk', { size: bytes(f.bytes) })
                  : tr('{n} chapters downloaded · {size} on disk', { n: numberText(f.files), size: bytes(f.bytes) })}
              </p>
            )}
          </div>
        </div>
        <p className="mt-3 text-[13px]">
          {tr('The series leaves the library with its downloaded files, read progress, history and categories. Its tracker links in Uchiyomi go too; your lists on AniList, MyAnimeList and other trackers stay as they are.')}
        </p>
        <p className="mt-2 text-[13px] text-fog-400">
          {tr('You can undo this for 14 days, here or in Health → Recent repairs.')}
        </p>
      </div>
    </Sheet>
  );
}

function UndoLine({ last, onUndo }: { last: LastMove; onUndo: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="mt-2 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs text-emerald-200" data-onebyone-undo>
      <span className="min-w-0 flex-1 truncate">
        {err ?? (last.kind === 'deleted'
          ? tr('Deleted “{title}” from the library', { title: last.title })
          : last.kind === 'follower'
          ? tr('“{title}” now also follows {name}', { title: last.title, name: last.to })
          : tr('Moved “{title}” to {name}', { title: last.title, name: last.to }))}
      </span>
      <button type="button" className="shrink-0 font-semibold text-accent disabled:opacity-50" disabled={busy}
        onClick={() => { setBusy(true); setErr(null); onUndo().catch((e) => { setErr(e instanceof ApiError || !e?.message ? msgOf(e, tr('Could not undo that move')) : String(e.message)); setBusy(false); }); }}>
        {busy ? tr('Working…') : tr('Undo')}
      </button>
    </div>
  );
}

function Count({ n, label, tone, data }: { n: number; label: string; tone: string; data: string }) {
  return (
    <div className="flex min-w-0 flex-col-reverse" data-onebyone-count={data}>
      <dt className="mt-0.5 text-xs leading-tight text-fog-500">{label}</dt>
      <dd className={`font-display text-2xl font-semibold tabular-nums ${tone}`}>{numberText(n)}</dd>
    </div>
  );
}
