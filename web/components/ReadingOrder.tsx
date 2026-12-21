'use client';
// Reading orders (fork, review 2026-12-21 #14): a list's chapters or issues in the order to read them, across series.
// A comics event imported from a .cbl (Civil War: forty issues over a dozen runs), or a manga list picked here ("chapters
// 1-40 of A, then 12-20 of B"). Shown on the list's page above its covers; the server says which entries this reader may
// open and has read (bff lib/readingOrder.ts), and Continue opens the first one they have not finished.
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, img } from '@/lib/api';
import { t as tr } from '@/lib/i18n';
import { Modal } from '@/components/ConfirmDialog';
import { useToast } from '@/components/Toast';
import { readerHref } from '@/lib/healthLinks';
import { fetchAllBooks } from '@/lib/seriesBooks';
import { FIELD_CLS } from '@/components/ui';
import { IcChevronLeft, IcChevronRight, IcTrash } from '@/components/icons';
import type { Page, Series } from '@/lib/types';

export interface OrderEntry {
  position: number;
  seriesName: string;
  number: string;
  volume: string | null;
  year: number | null;
  seriesId: string | null;
  seriesTitle: string | null;
  bookId: string | null;
  bookTitle: string | null;
  read: boolean;
  page: number | null;
}
export interface OrderView { entries: OrderEntry[]; total: number; held: number; read: number; next: OrderEntry | null }

/** How many rows show before "Show all": a 400-issue event is a long page. */
const SHOWN = 40;

export const orderKey = (id: string) => ['collection-order', id];
/** A list's order, one query for the section and its page. */
export function useReadingOrder(listId: string, enabled = true) {
  return useQuery({ queryKey: orderKey(listId), queryFn: () => api<OrderView>(`/api/collections/${listId}/order`), enabled: !!listId && enabled });
}

/** "Civil War #3" -- the library's title when it holds the run, else the list's own words. */
export function entryLabel(e: Pick<OrderEntry, 'seriesTitle' | 'seriesName' | 'number'>): string {
  return `${e.seriesTitle || e.seriesName} #${e.number}`;
}

/** A chapter's own name, or null when it is only its number again ("#3", "Chapter 3", "Issue 3"). Pure. */
export function namedTitle(t: string | null): string | null {
  const s = (t ?? '').trim();
  if (!s || /^(?:#|ch(?:apter|\.)?|issue|no\.?)?\s*#?\s*\d+(?:\.\d+)?$/i.test(s)) return null;
  return s;
}

/**
 * The rows to show folded: from a little before Continue's entry, so a reader halfway through a long order lands where they
 * are, SHOWN of them. Pure, for the test.
 */
export function foldedRange(entries: readonly Pick<OrderEntry, 'bookId' | 'read'>[], shown = SHOWN): [number, number] {
  if (entries.length <= shown) return [0, entries.length];
  const next = entries.findIndex((e) => e.bookId && !e.read);
  const start = Math.max(0, Math.min(entries.length - shown, (next < 0 ? 0 : next) - 3));
  return [start, start + shown];
}

export function ReadingOrder({ listId, listName, canEdit }: { listId: string; listName: string; canEdit: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const { data } = useReadingOrder(listId);
  const entries = useMemo(() => data?.entries ?? [], [data]);
  const [from, to] = all || editing ? [0, entries.length] : foldedRange(entries);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: orderKey(listId) });
    qc.invalidateQueries({ queryKey: ['collection', listId] });
    qc.invalidateQueries({ queryKey: ['collections'] });
  };

  if (!data) return null;
  if (!data.total) {
    // An empty order says nothing on someone else's list; the owner gets the one key that starts one.
    if (!canEdit) return null;
    return (
      <section className="px-4 pt-4 lg:px-0" data-reading-order-empty>
        <button type="button" onClick={() => setAdding(true)} className="chip text-xs" data-order-add>{tr('Add chapters in reading order…')}</button>
        {adding && <AddChapters listId={listId} onClose={() => setAdding(false)} onDone={refresh} />}
      </section>
    );
  }

  const missing = data.total - data.held;
  const next = data.next;
  const act = async (fn: () => Promise<unknown>, fail = tr('Could not do that')) => {
    setBusy(true);
    try { await fn(); refresh(); } catch { toast(fail, 'error'); }
    setBusy(false);
  };
  const remove = (e: OrderEntry) => act(() => api(`/api/collections/${listId}/order/remove`, { json: { positions: [e.position] } }));
  const move = (i: number, dir: -1 | 1) => {
    const ids = entries.map((e) => e.position);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    return act(() => api(`/api/collections/${listId}/order`, { method: 'PUT', json: { positions: ids } }), tr('Could not change the order'));
  };
  const matchAgain = () => act(async () => {
    const r = await api<{ held: number; total: number }>(`/api/collections/${listId}/order/match`, { method: 'POST' });
    toast(tr('{held} of {total} are in your library', { held: r.held, total: r.total }), 'success');
  });
  const exportCbl = () => act(async () => {
    const text = await api<string>(`/api/collections/${listId}/order.cbl`);
    const url = URL.createObjectURL(new Blob([typeof text === 'string' ? text : String(text)], { type: 'application/xml' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${listName.replace(/[\\/:*?"<>|]+/g, '').trim() || 'reading-list'}.cbl`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, tr('Could not export the list'));

  return (
    <section className="px-4 pt-4 lg:px-0" data-reading-order aria-labelledby="reading-order-title">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="reading-order-title" className="text-xs font-semibold uppercase tracking-wider text-fog-500">{tr('Reading order')}</h2>
        <span className="text-xs text-fog-500" data-order-counts>
          {tr('{read} of {total} read', { read: data.read, total: data.total })}
          {missing > 0 && <> · {missing === 1 ? tr('1 not in your library') : tr('{n} not in your library', { n: missing })}</>}
        </span>
        <div className="ms-auto flex flex-wrap items-center gap-2">
          {canEdit && <button type="button" onClick={() => setAdding(true)} disabled={busy} className="chip text-xs" data-order-add>{tr('Add chapters…')}</button>}
          {canEdit && missing > 0 && <button type="button" onClick={() => void matchAgain()} disabled={busy} className="chip text-xs" data-order-match>{tr('Look again')}</button>}
          <button type="button" onClick={() => void exportCbl()} disabled={busy} className="chip text-xs" data-order-export>{tr('Export .cbl')}</button>
          {canEdit && <button type="button" onClick={() => setEditing((v) => !v)} aria-pressed={editing} className={`chip text-xs ${editing ? 'chip-active' : ''}`}>{editing ? tr('Done') : tr('Edit order')}</button>}
        </div>
      </div>
      {next && !editing && (
        <Link href={readerHref(next.bookId!)} className="btn-accent mt-3 inline-flex max-w-full px-4 py-2.5 text-sm" data-order-continue>
          <span className="truncate">{data.read || next.page ? tr('Continue · {title}', { title: entryLabel(next) }) : tr('Start · {title}', { title: entryLabel(next) })}</span>
        </Link>
      )}
      {!next && data.held > 0 && data.read >= data.held && (
        <p className="mt-2 text-sm text-fog-300">{missing ? tr('You have read everything here that is in your library.') : tr('You have read this whole reading order.')}</p>
      )}
      {from > 0 && <button type="button" onClick={() => setAll(true)} className="mt-3 text-xs text-fog-500 underline-offset-2 hover:underline">{tr('Show the {n} before', { n: from })}</button>}
      <ol className="mt-2 divide-y divide-ink-800 overflow-hidden rounded-2xl border border-ink-800" data-order-rows>
        {entries.slice(from, to).map((e, k) => {
          const i = from + k;
          const label = entryLabel(e);
          const body = (
            <>
              <span className="w-8 shrink-0 text-end text-xs tabular-nums text-fog-500">{i + 1}</span>
              {e.bookId
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={img.bookThumb(e.bookId)} alt="" loading="lazy" className="h-12 w-8 shrink-0 rounded object-cover" />
                : <span aria-hidden className="h-12 w-8 shrink-0 rounded border border-dashed border-ink-700" />}
              <span className="min-w-0 flex-1">
                <span dir="auto" className={`block truncate text-sm ${e.bookId ? 'text-fog-100' : 'text-fog-500'}`}>{label}</span>
                <span className="block truncate text-xs text-fog-500">
                  {e.bookId ? (namedTitle(e.bookTitle) ?? (e.year ? String(e.year) : '')) : tr('Not in your library')}
                </span>
              </span>
              {e.read
                ? <span className="shrink-0 text-xs text-emerald-300" aria-label={tr('Read')}>✓</span>
                : e.page ? <span className="shrink-0 text-xs text-accent">{tr('p. {n}', { n: e.page })}</span> : null}
            </>
          );
          return (
            <li key={e.position} className={`flex items-center gap-3 px-3 py-2 ${e.read && !editing ? 'opacity-60' : ''}`} data-order-row={e.position}>
              {e.bookId && !editing
                ? <Link href={readerHref(e.bookId)} className="flex min-w-0 flex-1 items-center gap-3 hover:text-fog-50">{body}</Link>
                : <div className="flex min-w-0 flex-1 items-center gap-3">{body}</div>}
              {editing && (
                <span className="flex shrink-0 items-center gap-1">
                  <button type="button" onClick={() => void move(i, -1)} disabled={busy || i === 0} aria-label={tr('Move earlier')} className="btn-key w-8 px-0 disabled:invisible"><IcChevronLeft width={14} height={14} className="rotate-90" /></button>
                  <button type="button" onClick={() => void move(i, 1)} disabled={busy || i === entries.length - 1} aria-label={tr('Move later')} className="btn-key w-8 px-0 disabled:invisible"><IcChevronRight width={14} height={14} className="rotate-90" /></button>
                  <button type="button" onClick={() => void remove(e)} disabled={busy} aria-label={tr('Remove {title}', { title: label })} className="btn-key btn-key-danger w-8 px-0"><IcTrash width={14} height={14} /></button>
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {to < entries.length && (
        <button type="button" onClick={() => setAll(true)} className="mt-2 text-xs text-fog-500 underline-offset-2 hover:underline" data-order-all>
          {tr('Show all {n}', { n: entries.length })}
        </button>
      )}
      {adding && <AddChapters listId={listId} onClose={() => setAdding(false)} onDone={refresh} />}
    </section>
  );
}

/** Pick a series, then a range of its chapters, and add them to the end of the order. */
function AddChapters({ listId, onClose, onDone }: { listId: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<Series | null>(null);
  const [lo, setLo] = useState('');
  const [hi, setHi] = useState('');
  const [busy, setBusy] = useState(false);
  const { data: found } = useQuery({
    queryKey: ['order-add-search', query],
    queryFn: () => api<Page<Series>>('/api/series/search', { json: { query, size: 8, collapseEditions: false } }),
    enabled: query.trim().length >= 2 && !picked,
  });
  const { data: books } = useQuery({ queryKey: ['order-add-books', picked?.id], queryFn: () => fetchAllBooks(picked!.id), enabled: !!picked });
  const chapters = useMemo(() => (books?.content ?? []).map((b) => ({ id: b.id, n: Number(b.metadata?.numberSort ?? NaN) })).filter((b) => Number.isFinite(b.n)), [books]);
  const first = chapters[0]?.n, last = chapters[chapters.length - 1]?.n;
  const a = lo === '' ? first : Number(lo), z = hi === '' ? last : Number(hi);
  const chosen = chapters.filter((c) => a != null && z != null && c.n >= Math.min(a, z) && c.n <= Math.max(a, z));
  // One copy per number: a chapter held from two scanlators is one step of the order.
  const once = [...new Map(chosen.map((c) => [c.n, c])).values()];

  const add = async () => {
    if (!once.length) return;
    setBusy(true);
    try {
      const r = await api<{ added: number }>(`/api/collections/${listId}/order`, { json: { bookIds: once.map((c) => c.id) } });
      toast(r.added === 1 ? tr('Added 1 chapter') : tr('Added {n} chapters', { n: r.added }), 'success');
      onDone();
      onClose();
    } catch { toast(tr('Could not do that'), 'error'); setBusy(false); }
  };

  return (
    <Modal title={tr('Add chapters in reading order')} onClose={onClose}>
      {!picked ? (
        <>
          <label htmlFor="order-add-q" className="mb-1 block text-xs text-fog-500">{tr('Series')}</label>
          <input id="order-add-q" value={query} onChange={(e) => setQuery(e.target.value)} className={FIELD_CLS} placeholder={tr('Search your library')} autoComplete="off" />
          <ul className="mt-2 space-y-1">
            {(found?.content ?? []).map((s) => (
              <li key={s.id}>
                <button type="button" onClick={() => { setPicked(s); setLo(''); setHi(''); }} className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-start hover:bg-ink-800">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={img.seriesThumb(s.id)} alt="" className="h-10 w-7 shrink-0 rounded object-cover" />
                  <span dir="auto" className="min-w-0 flex-1 truncate text-sm text-fog-100">{s.metadata?.title || s.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <p className="text-sm text-fog-100"><span dir="auto">{picked.metadata?.title || picked.name}</span>
            <button type="button" onClick={() => setPicked(null)} className="ms-2 text-xs text-fog-500 underline">{tr('Change')}</button></p>
          {!books ? <p role="status" className="mt-3 text-xs text-fog-500">{tr('Loading…')}</p> : !chapters.length ? (
            <p className="mt-3 text-xs text-fog-500">{tr('This series has no chapters yet.')}</p>
          ) : (
            <div className="mt-3 flex items-end gap-3">
              <label className="flex-1 text-xs text-fog-500">{tr('From chapter')}
                <input inputMode="decimal" value={lo} placeholder={String(first)} onChange={(e) => setLo(e.target.value)} className={`${FIELD_CLS} mt-1`} />
              </label>
              <label className="flex-1 text-xs text-fog-500">{tr('To chapter')}
                <input inputMode="decimal" value={hi} placeholder={String(last)} onChange={(e) => setHi(e.target.value)} className={`${FIELD_CLS} mt-1`} />
              </label>
            </div>
          )}
          <button type="button" onClick={() => void add()} disabled={busy || !once.length} className="btn-accent mt-4 w-full py-2.5 text-sm disabled:opacity-50" data-order-add-go>
            {once.length === 1 ? tr('Add 1 chapter') : tr('Add {n} chapters', { n: once.length })}
          </button>
        </>
      )}
    </Modal>
  );
}
