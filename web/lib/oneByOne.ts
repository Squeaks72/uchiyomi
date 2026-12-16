// One by one (2026-12-14): the Replace dialog's step that moves a source's series a series at a time, a person choosing
// each match (components/OneByOne.tsx; server: bff lib/oneByOne.ts, lib/shortMatch.ts). The words, the order and the
// resume state live here, pure, so a test can hold them.
import { t as tr } from './i18n';
import { numberText } from './format';

export interface OneByOneSeries {
  id: string;
  title: string;
  author: string | null;
  sourceSeriesId: string | null;
  chapters: number;
  latest: number | null;
  files: number;
}
export interface OneByOneTarget { id: string; name: string; lang: string | null; adult: boolean; uses: number; suggested: boolean }
export interface OneByOneQueue {
  source: { id: string; name: string; lang: string | null; adult: boolean };
  series: OneByOneSeries[];
  targets: OneByOneTarget[];
}
export type ShortTitle = 'same' | 'name' | 'similar';
export type ShortDoubt = 'title' | 'several' | 'chapters' | 'author' | 'generic' | 'long' | 'language';
export interface OneByOneCandidate {
  sourceId: string;
  sourceName: string;
  sourceSeriesId: string;
  title: string;
  coverUrl?: string;
  url?: string;
  author?: string;
  chapters: number | null;
  latest: number | null;
  match: ShortTitle | null;
  sure: boolean;
  doubt?: ShortDoubt;
}
export interface OneByOneAnswer {
  series: { id: string; title: string; author: string | null; altTitles: string[]; numbers: number[]; sourceId: string | null; sourceSeriesId: string | null };
  candidates: OneByOneCandidate[];
  asked: Array<{ sourceId: string; name: string; answered: boolean; results: number }>;
}

/**
 * What is kept between visits, per replaced source, on the account (PUT /api/settings `oneByOne`): the sources chosen,
 * in order, the series skipped, and whether the old source stays as a backup. A moved series needs no record: it is
 * no longer on the source, so the queue the server answers no longer holds it.
 */
export interface OneByOneSaved { targets: string[]; skipped: string[]; keepOld: boolean }
export type OneByOneStore = Record<string, OneByOneSaved>;

/** The saved state for a source, or a fresh one: the server's suggested sources, nothing skipped, the old source dropped. */
export function savedFor(store: unknown, sourceId: string, queue: Pick<OneByOneQueue, 'targets'> | null | undefined): OneByOneSaved {
  const raw = store && typeof store === 'object' ? (store as Record<string, unknown>)[sourceId] : null;
  const known = new Set((queue?.targets ?? []).map((t) => t.id));
  const ok = (xs: unknown): string[] => (Array.isArray(xs) ? xs.filter((x): x is string => typeof x === 'string') : []);
  if (raw && typeof raw === 'object') {
    const r = raw as Partial<OneByOneSaved>;
    // A source uninstalled since is dropped from the order; nothing chosen is left only when nothing was.
    const targets = ok(r.targets).filter((id) => !queue || known.has(id));
    return { targets, skipped: ok(r.skipped), keepOld: r.keepOld === true };
  }
  return { targets: (queue?.targets ?? []).filter((t) => t.suggested).map((t) => t.id), skipped: [], keepOld: false };
}

/** The store with one source's state replaced, every other source's left as it was. */
export function withSaved(store: unknown, sourceId: string, next: OneByOneSaved): OneByOneStore {
  const base = store && typeof store === 'object' && !Array.isArray(store) ? { ...(store as OneByOneStore) } : {};
  base[sourceId] = next;
  return base;
}

/** A source moved one place up (-1) or down (+1) in the order; the order as it was at either end. */
export function moveTarget(order: readonly string[], id: string, by: -1 | 1): string[] {
  const i = order.indexOf(id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= order.length) return [...order];
  const out = [...order];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/**
 * The series to show: the first still on the source that is not skipped and not moved this visit, after `after` when
 * given (Skip goes forward); going round the skipped ones once nothing else is left is the person's choice (Go through
 * skipped), never automatic. Null when there is none.
 */
export function nextSeries(series: readonly OneByOneSeries[], o: { skipped: readonly string[]; moved: readonly string[]; after?: string | null }): OneByOneSeries | null {
  const out = new Set([...o.skipped, ...o.moved]);
  const open = series.filter((s) => !out.has(s.id));
  if (!o.after) return open[0] ?? null;
  const at = series.findIndex((s) => s.id === o.after);
  return open.find((s) => series.indexOf(s) > at) ?? open[0] ?? null;
}

/**
 * The done screen's counts for this visit. `gone` is every series off the queue this visit (moved or deleted), `deleted`
 * the ones of those deleted from the library: moved counts the rest, so a delete is never counted as a move. A delete
 * undone is back on the queue, out of both lists, so it counts as neither. Skipped and left count only series still on
 * the source.
 */
export function doneCounts(series: readonly OneByOneSeries[], o: { gone: readonly string[]; deleted: readonly string[]; skipped: readonly string[] }): {
  moved: number; deleted: number; skipped: number; left: number;
} {
  const gone = new Set(o.gone);
  const deleted = new Set(o.deleted.filter((id) => gone.has(id)));
  const here = series.filter((s) => !gone.has(s.id));
  return {
    moved: [...gone].filter((id) => !deleted.has(id)).length,
    deleted: deleted.size,
    skipped: here.filter((s) => o.skipped.includes(s.id)).length,
    left: here.length,
  };
}

/** "12 chapters · latest 12", "1 chapter", "No chapters listed". */
export function chaptersLine(chapters: number | null, latest: number | null): string {
  if (chapters == null) return tr('Chapters not known');
  if (chapters === 0) return tr('No chapters listed');
  const n = chapters === 1 ? tr('1 chapter') : tr('{n} chapters', { n: numberText(chapters) });
  return latest != null && chapters > 1 ? `${n} · ${tr('latest {n}', { n: numberText(latest) })}` : n;
}

/** Why a candidate is not sure, in a few words; the tag a sure one wears is "Sure match". */
export function doubtLine(c: Pick<OneByOneCandidate, 'sure' | 'doubt' | 'match'>): string {
  if (c.sure) return tr('Sure match');
  switch (c.doubt) {
    case 'several': return tr('Same title, but more than one on this source');
    case 'chapters': return tr('Chapter count differs');
    case 'author': return c.match === 'name' ? tr('Same name, author not confirmed') : tr('Different author');
    case 'generic': return tr('Same title, too common to be sure');
    case 'long': return tr('Same title');
    case 'language': return tr('Same title on a source in every language: check its language');
  }
  return c.match === 'same' ? tr('Same title') : c.match === 'name' ? tr('Same name') : c.match === 'similar' ? tr('Similar title') : tr('Different title');
}

/** The candidate preselected when a series opens: the first sure one, else none (a person picks). */
export const preselect = (cs: readonly OneByOneCandidate[]): OneByOneCandidate | null => cs.find((c) => c.sure) ?? null;

/** The candidates query's URL. */
export const candidatesUrl = (seriesId: string, targets: readonly string[], term?: string) =>
  `/api/admin/series/${encodeURIComponent(seriesId)}/one-by-one?sources=${encodeURIComponent(targets.join(','))}${term?.trim() ? `&q=${encodeURIComponent(term.trim())}` : ''}`;
