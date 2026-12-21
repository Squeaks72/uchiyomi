'use client';
// Discover -> a source's own filters (fork, 2026-12-21; restored from the 10-28 SourceFilters that the 11-11 Discovery-hub sync
// dropped). A source's search controls as its extension declares them -- genre and tag include/exclude, status, sort, whatever
// else it lists -- then its results, page by page (bff GET /api/sources/filters, POST /api/sources/browse). A tri-state tag cycles
// include -> exclude -> off. With Show 18+ off the server leaves 18+ tags out of the list and judges every result
// (lib/sources/filterAdult.ts, lib/adultResults.ts), and the count it kept back is said here with the key that shows them.
//
// Kept in this file and app/discover/source/page.tsx so upstream's Discover page carries one link to it and nothing more.
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '@/lib/api';
import { t as tr } from '@/lib/i18n';
import { setAdultShown } from '@/lib/adult';
import { discoverSources, type Src } from '@/lib/sourceGroups';
import { useAuth } from '@/lib/auth';
import { SourceCard, type SourceItem } from '@/components/cards';
import { AddSeriesDialog, type AddSeed } from '@/components/AddSeriesDialog';
import { AdultToggle, useAdultShown } from '@/components/AdultToggle';
import { SourceIcon } from '@/components/SourcePicker';
import { IcChevronLeft } from '@/components/icons';

type Tri = 'IGNORE' | 'INCLUDE' | 'EXCLUDE';
export type Control =
  | { kind: 'checkbox'; pos: number; name: string; value: boolean }
  | { kind: 'tri'; pos: number; name: string; value: Tri }
  | { kind: 'text'; pos: number; name: string; value: string }
  | { kind: 'select'; pos: number; name: string; values: string[]; value: number; skip?: number[] }
  | { kind: 'sort'; pos: number; name: string; values: string[]; value: { index: number; ascending: boolean } }
  | { kind: 'group'; pos: number; name: string; filters: Control[] };
export interface Change { path: number[]; checkbox?: boolean; tri?: Tri; text?: string; select?: number; sort?: { index: number; ascending: boolean } }
interface BrowsePage { content: SourceItem[]; more?: boolean; hidden?: number }

/** The server's own sentence for a refusal or a source error, else `fallback`. */
function said(e: unknown, fallback: string): string {
  if (e instanceof ApiError) { try { const m = JSON.parse(e.body)?.message; if (typeof m === 'string' && m) return m; } catch { /* not JSON */ } }
  return fallback;
}

const GRID = 'grid grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-7 lg:gap-x-4 xl:grid-cols-8';
/** The most pages one browse asks for (the server's own cap). */
const MAX_PAGES = 50;
const keyOf = (path: number[]) => path.join('.');
const NEXT: Record<Tri, Tri> = { IGNORE: 'INCLUDE', INCLUDE: 'EXCLUDE', EXCLUDE: 'IGNORE' };
/** The groups worth showing open: the ones that say what a series is about. */
const ABOUT = /genre|tag|theme|content|format|categor|demograph|status/i;

/** Every control with its path, one level of groups deep. */
function flat(cs: Control[], parent: number[] = []): Array<{ path: number[]; c: Control }> {
  return cs.flatMap((c) => (c.kind === 'group' ? flat(c.filters, [...parent, c.pos]) : [{ path: [...parent, c.pos], c }]));
}

/** What the reader moved from the extension's own starting point; the rest is left as the extension has it. */
export function changedFrom(controls: Control[], values: Record<string, Change>): Change[] {
  const byPath = new Map(flat(controls).map((x) => [keyOf(x.path), x.c]));
  return Object.values(values).filter((ch) => {
    const c = byPath.get(keyOf(ch.path));
    if (!c) return false;
    if (c.kind === 'tri') return ch.tri !== undefined && ch.tri !== c.value;
    if (c.kind === 'checkbox') return ch.checkbox !== undefined && ch.checkbox !== c.value;
    if (c.kind === 'select') return ch.select !== undefined && ch.select !== c.value;
    if (c.kind === 'text') return ch.text !== undefined && ch.text.trim() !== c.value;
    if (c.kind === 'sort') return !!ch.sort && (ch.sort.index !== c.value.index || ch.sort.ascending !== c.value.ascending);
    return false;
  }).map((ch) => (ch.text !== undefined ? { ...ch, text: ch.text.trim() } : ch));
}

/** The sources that declare filters of their own, as Discover lists them (no backup extensions). */
export function useFilterSources() {
  const { data, isPending } = useQuery({
    queryKey: ['sources'],
    queryFn: () => api<{ content: Src[]; hiddenAdult?: number }>('/api/sources'),
    staleTime: 30_000,
  });
  const list = useMemo(() => discoverSources(data?.content ?? []).filter((s) => s.filterable && s.status !== 'disabled'), [data]);
  return { sources: list, isPending };
}

/**
 * Discover's way in: a chip under the source picker. With a source shown alone it opens that source's filters, else the
 * page picks the first source that has any. Absent when no source declares filters.
 */
export function SourceFiltersLink({ selected }: { selected: string | null }) {
  const { sources } = useFilterSources();
  if (!sources.length) return null;
  const pick = selected && sources.some((s) => s.id === selected) ? selected : null;
  const href = pick ? `/discover/source/?source=${encodeURIComponent(pick)}` : '/discover/source/';
  return (
    <div className="flex flex-wrap items-center gap-2" data-source-filters-link>
      <Link href={href} className="chip text-xs">
        {pick ? tr('Browse {name} by its filters', { name: sources.find((s) => s.id === pick)!.name }) : tr('Browse a source by its filters')}
      </Link>
    </div>
  );
}

export function SourceFilters({ initial, onSource }: { initial: string | null; onSource: (id: string) => void }) {
  const { isAdmin } = useAuth();
  const qc = useQueryClient();
  const adultOn = useAdultShown();
  const { sources, isPending } = useFilterSources();
  const [sourceId, setSourceId] = useState<string>(initial ?? '');
  // The address may name a source this page does not offer (gone, hidden by Show 18+, no filters): the first one that has any.
  useEffect(() => {
    if (isPending || !sources.length) return;
    if (!sources.some((s) => s.id === sourceId)) setSourceId(sources[0].id);
  }, [isPending, sources, sourceId]);
  useEffect(() => { if (sourceId) onSource(sourceId); }, [sourceId, onSource]);
  const source = sources.find((s) => s.id === sourceId) ?? null;

  const [values, setValues] = useState<Record<string, Change>>({});
  const [query, setQuery] = useState('');
  // Browsed at once with the extension's own defaults, so a source opens on what it lists first.
  const [submitted, setSubmitted] = useState<{ q: string; changes: Change[] }>({ q: '', changes: [] });
  useEffect(() => { setValues({}); setQuery(''); setSubmitted({ q: '', changes: [] }); }, [sourceId]);

  const spec = useQuery({
    queryKey: ['source-filters', sourceId, adultOn], enabled: !!source, staleTime: 10 * 60_000, retry: 1,
    queryFn: () => api<{ filters: Control[] }>(`/api/sources/filters?source=${encodeURIComponent(sourceId)}`),
  });
  const controls = useMemo(() => spec.data?.filters ?? [], [spec.data]);
  const changes = useMemo(() => changedFrom(controls, values), [controls, values]);
  const dirty = changes.length !== submitted.changes.length || JSON.stringify(changes) !== JSON.stringify(submitted.changes) || query.trim() !== submitted.q;

  const results = useInfiniteQuery({
    queryKey: ['source-browse', sourceId, submitted, adultOn],
    enabled: !!source && spec.isSuccess,
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) => api<BrowsePage>('/api/sources/browse', { method: 'POST', signal, json: { source: sourceId, q: submitted.q, page: pageParam, changes: submitted.changes } }),
    // A page Show 18+ emptied still pages on (`more`); an older server says nothing, so its content decides.
    getNextPageParam: (last, all) => ((last.more ?? last.content.length > 0) && all.length < MAX_PAGES ? all.length + 1 : undefined),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const [added, setAdded] = useState<Record<string, string | undefined>>({});
  const items = useMemo(() => {
    const seen = new Set<string>();
    return (results.data?.pages.flatMap((p) => p.content) ?? []).filter((it) => {
      const k = `${it.source}:${it.sourceId}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [results.data]);
  const hidden = (results.data?.pages ?? []).reduce((n, p) => n + (p.hidden ?? 0), 0);

  // The next page as the end of the grid comes near, as on Discover's wall; the button stays for keyboards.
  const sentinel = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = results;
  // Only after a page that showed something: a page Show 18+ emptied waits for Show more, so a strict filter over a source that
  // lists no genres does not page through fifty pages (each with its genre lookups) on its own.
  const lastShowed = (results.data?.pages.at(-1)?.content.length ?? 0) > 0;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasNextPage || !lastShowed) return;
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting && !isFetchingNextPage) void fetchNextPage(); }, { rootMargin: '800px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, items.length, lastShowed]);

  const [seed, setSeed] = useState<AddSeed | null>(null);
  const open = (it: SourceItem) => {
    if (it.inLibrary || `${it.source}:${it.sourceId}` in added) return;
    const library = it.librarySeriesId && it.libraryLangs?.length ? { seriesId: it.librarySeriesId, langs: it.libraryLangs } : undefined;
    setSeed({
      kind: 'result',
      provider: { source: it.source, name: source?.name ?? it.source, sourceId: it.sourceId, title: it.title, coverUrl: it.coverUrl, lang: it.lang, inLibrary: it.inLibrary },
      ...(library ? { library } : {}),
    });
  };
  const fromCard = useRef<string | null>(null);

  const change = (path: number[], patch: Partial<Change>) => setValues((v) => ({ ...v, [keyOf(path)]: { path, ...patch } }));
  const cur = (path: number[]) => values[keyOf(path)];

  const renderControl = (c: Control, path: number[]) => {
    const id = `sf-${keyOf(path)}`;
    switch (c.kind) {
      case 'tri': {
        const st = cur(path)?.tri ?? c.value;
        return (
          <button key={id} type="button" onClick={() => change(path, { tri: NEXT[st] })} aria-pressed={st !== 'IGNORE'}
            title={st === 'INCLUDE' ? tr('Included: tap to leave it out') : st === 'EXCLUDE' ? tr('Left out: tap to clear') : tr('Tap to include, again to leave out')}
            className={`chip text-xs ${st === 'INCLUDE' ? 'chip-active' : st === 'EXCLUDE' ? 'border-rose-500/60 text-rose-300 line-through decoration-rose-400/70' : ''}`}>
            {st === 'INCLUDE' ? '+ ' : st === 'EXCLUDE' ? '− ' : ''}{c.name}
          </button>
        );
      }
      case 'checkbox': {
        const on = cur(path)?.checkbox ?? c.value;
        return <button key={id} type="button" onClick={() => change(path, { checkbox: !on })} aria-pressed={on} className={`chip text-xs ${on ? 'chip-active' : ''}`}>{on ? '✓ ' : ''}{c.name}</button>;
      }
      case 'select': {
        const skip = new Set(c.skip ?? []);
        return (
          <label key={id} className="flex items-center gap-2 text-xs text-fog-300">{c.name}
            <select value={cur(path)?.select ?? c.value} onChange={(e) => change(path, { select: Number(e.target.value) })} className="field py-1 text-xs">
              {c.values.map((v, i) => (skip.has(i) ? null : <option key={i} value={i}>{v}</option>))}
            </select>
          </label>
        );
      }
      case 'text':
        return (
          <label key={id} className="flex items-center gap-2 text-xs text-fog-300">{c.name}
            <input value={cur(path)?.text ?? c.value} onChange={(e) => change(path, { text: e.target.value })} className="field w-40 py-1 text-xs" />
          </label>
        );
      case 'sort': {
        const s = cur(path)?.sort ?? c.value;
        return (
          <span key={id} className="flex items-center gap-2 text-xs text-fog-300">{c.name}
            <select value={s.index} onChange={(e) => change(path, { sort: { index: Number(e.target.value), ascending: s.ascending } })} aria-label={c.name} className="field py-1 text-xs">
              {c.values.map((v, i) => <option key={i} value={i}>{v}</option>)}
            </select>
            <button type="button" className="chip text-xs" onClick={() => change(path, { sort: { index: s.index, ascending: !s.ascending } })}>{s.ascending ? tr('Ascending') : tr('Descending')}</button>
          </span>
        );
      }
      default: return null;
    }
  };

  const groups = controls.filter((c): c is Extract<Control, { kind: 'group' }> => c.kind === 'group');
  const loose = controls.filter((c) => c.kind !== 'group');
  const setIn = (g: Extract<Control, { kind: 'group' }>) => changes.filter((ch) => ch.path.length === 2 && ch.path[0] === g.pos).length;
  const go = () => setSubmitted({ q: query.trim(), changes });
  const reset = () => { setValues({}); setQuery(''); setSubmitted({ q: '', changes: [] }); };

  if (!isPending && !sources.length) {
    return <p className="card p-6 text-center text-sm text-fog-300">{tr('None of your sources has filters of its own. Extensions that list genres, status or a sort order show up here.')}</p>;
  }

  return (
    <div className="space-y-4" data-source-filters>
      <div className="flex flex-wrap items-center gap-3">
        {source && <SourceIcon id={source.id} name={source.name} size={24} />}
        <label className="flex min-w-0 items-center gap-2 text-sm text-fog-300">
          <span className="sr-only">{tr('Source')}</span>
          <select value={sourceId} onChange={(e) => setSourceId(e.target.value)} aria-label={tr('Source')} className="field max-w-[70vw] py-2 text-sm">
            {sources.map((s) => <option key={s.id} value={s.id}>{s.name}{s.lang ? ` (${s.lang})` : ''}</option>)}
          </select>
        </label>
        <AdultToggle className="ms-auto shrink-0 text-xs" />
      </div>

      {spec.isPending && !!source && <div role="status" className="text-sm text-fog-400">{tr('Reading the source’s filters…')}</div>}
      {spec.isError && (
        <p className="text-sm text-amber-300">{said(spec.error, tr('This source could not say what it can filter by.'))}{' '}
          <button type="button" className="underline" onClick={() => spec.refetch()}>{tr('Try again')}</button></p>
      )}

      {spec.isSuccess && (
        <form onSubmit={(e) => { e.preventDefault(); go(); }} className="card space-y-3 p-4">
          {controls.length === 0 && <p className="text-xs text-fog-400">{tr('This source lists no filters right now; you can still browse it and search its titles.')}</p>}
          {loose.length > 0 && <div className="flex flex-wrap items-center gap-x-4 gap-y-2">{loose.map((c) => renderControl(c, [c.pos]))}</div>}
          {groups.map((g) => {
            const n = setIn(g);
            const tris = g.filters.some((c) => c.kind === 'tri');
            return (
              <details key={`${sourceId}:${g.pos}`} open={ABOUT.test(g.name) && g.filters.length <= 40} className="rounded-lg border border-ink-700/70 px-3 py-2">
                <summary className="cursor-pointer select-none text-sm text-fog-100">
                  {g.name}{n > 0 && <span className="ms-2 text-xs text-accent">{tr('{n} set', { n })}</span>}
                </summary>
                {tris && <p className="mt-1 text-[11px] text-fog-400">{tr('Tap once to include, twice to leave out, three times to clear.')}</p>}
                <div className="mt-2 flex flex-wrap items-center gap-1.5">{g.filters.map((c) => renderControl(c, [g.pos, c.pos]))}</div>
              </details>
            );
          })}
          <div className="flex flex-wrap items-center gap-2">
            <input value={query} onChange={(e) => setQuery(e.target.value)} enterKeyHint="search"
              placeholder={tr('Words in the title (optional)')} aria-label={tr('Words in the title (optional)')}
              className="field min-w-0 flex-1 py-2 text-sm" />
            <button type="submit" className="btn-accent px-5 py-2 text-sm" disabled={!dirty && !results.isError}>
              {changes.length === 1 ? tr('Browse with 1 filter') : changes.length ? tr('Browse with {n} filters', { n: changes.length }) : tr('Browse')}
            </button>
            {(changes.length > 0 || submitted.changes.length > 0 || !!submitted.q) && (
              <button type="button" className="btn-ghost px-4 py-2 text-sm" onClick={reset}>{tr('Reset')}</button>
            )}
          </div>
        </form>
      )}

      {spec.isSuccess && (results.isPending ? (
        <div role="status" className="py-8 text-center text-sm text-fog-400">{tr('Asking {name}…', { name: source?.name ?? '' })}</div>
      ) : results.isError ? (
        <p className="py-4 text-center text-sm text-amber-300">{said(results.error, tr('The source could not answer that.'))}{' '}
          <button type="button" className="underline" onClick={() => results.refetch()}>{tr('Try again')}</button></p>
      ) : (
        <>
          {items.length > 0 ? (
            <div className={GRID}>
              {items.map((it, i) => {
                const k = `${it.source}:${it.sourceId}`;
                const now = k in added ? { ...it, inLibrary: true, librarySeriesId: it.librarySeriesId ?? added[k] } : it;
                return <SourceCard key={k} item={now} onAdd={() => { fromCard.current = k; open(it); }} eager={i < 12} />;
              })}
            </div>
          ) : !hasNextPage && (
            <p className="py-8 text-center text-sm text-fog-400">
              {tr('Nothing on {name} matches those filters.', { name: source?.name ?? '' })}
              {/* Some extensions list nothing at all without a title to search (Read Comics Online). */}
              {!submitted.q && <span className="mt-1 block text-xs text-fog-500">{tr('Some sources list nothing without words in the title: try adding some.')}</span>}
            </p>
          )}
          {hidden > 0 && !adultOn && (
            <div className="card flex flex-wrap items-center justify-center gap-3 p-4 text-center" data-browse-hidden-adult>
              <p className="text-sm text-fog-300">
                {hidden === 1 ? tr('1 more result is hidden because Show 18+ is off.') : tr('{n} more results are hidden because Show 18+ is off.', { n: hidden })}
              </p>
              <button type="button" className="btn-key px-4 py-1.5 text-sm" onClick={() => setAdultShown(true)}>{tr('Show them')}</button>
            </div>
          )}
          {hasNextPage && (
            <div className="text-center">
              <button type="button" className="btn-ghost px-5 py-2 text-sm" disabled={isFetchingNextPage} onClick={() => fetchNextPage()}>
                {isFetchingNextPage ? tr('Loading…') : tr('Show more')}
              </button>
            </div>
          )}
          <div ref={sentinel} className="h-8" />
        </>
      ))}

      {seed && (
        <AddSeriesDialog
          seed={seed}
          sources={source ? [source.id] : []}
          mayFollow={isAdmin}
          onClose={() => { fromCard.current = null; setSeed(null); }}
          onAdded={(r) => {
            const k = fromCard.current;
            if (k) setAdded((prev) => ({ ...prev, [k]: r.seriesId }));
            qc.invalidateQueries({ queryKey: ['source-jobs'] });
          }}
        />
      )}
    </div>
  );
}

/** The page's header row: back to Discover's Sources tab. */
export function BackToDiscover() {
  return (
    <Link href="/discover/?tab=sources" className="inline-flex items-center gap-1 text-sm text-fog-300 hover:text-fog-50">
      <IcChevronLeft width={16} height={16} /> {tr('Discover')}
    </Link>
  );
}
