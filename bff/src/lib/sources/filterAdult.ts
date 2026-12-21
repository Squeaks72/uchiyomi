// A source's own search filters with Show 18+ off (2026-12-21, Discover -> a source's filters). Strict like every other source
// listing (lib/adultResults.ts): a tag, checkbox or select option whose name means 18+ is not offered, and a browse that names one
// anyway is not sent to the source. The results are judged one by one as well (tameResults); this keeps the controls honest, so a
// "Hentai" chip that could only ever answer "hidden" is not on screen at all.
//
// Positions are never renumbered: a control keeps its `pos`, and a select keeps its option indexes, with the 18+ ones listed in
// `skip`, because the engine addresses every control and option by its place in the extension's own list.
import type { FilterChange, SourceFilter } from './types';

type Adult = (name: string) => boolean;

/** The controls as a viewer with Show 18+ off is shown them. A group left with nothing in it goes too. */
export function tameFilters(list: SourceFilter[], adult: Adult): SourceFilter[] {
  const out: SourceFilter[] = [];
  for (const f of list) {
    if (f.kind === 'group') {
      if (adult(f.name)) continue;
      const inner = tameFilters(f.filters, adult);
      if (inner.length) out.push({ ...f, filters: inner });
    } else if (f.kind === 'tri' || f.kind === 'checkbox') {
      if (!adult(f.name)) out.push(f);
    } else if (f.kind === 'select') {
      const skip = f.values.flatMap((v, i) => (adult(v) && i !== f.value ? [i] : []));
      out.push(skip.length ? { ...f, skip } : f);
    } else out.push(f);
  }
  return out;
}

/** Where a change points in the full list, or null. */
function at(list: SourceFilter[], path: number[]): SourceFilter | null {
  const top = list.find((f) => f.pos === path[0]);
  if (!top || path.length === 1) return top ?? null;
  return top.kind === 'group' ? top.filters.find((f) => f.pos === path[1]) ?? null : null;
}

/**
 * The changes a viewer with Show 18+ off may send: one that turns an 18+ tag or checkbox ON, or picks an 18+ option, is dropped
 * (excluding one is kept: that only narrows the results). A change naming no control is dropped too.
 */
export function tameChanges(list: SourceFilter[], changes: FilterChange[], adult: Adult): FilterChange[] {
  return changes.filter((c) => {
    const f = at(list, c.path);
    if (!f) return false;
    const parent = c.path.length === 2 ? at(list, [c.path[0]]) : null;
    const named = adult(f.name) || (!!parent && adult(parent.name));
    if (f.kind === 'tri') return !named || c.tri !== 'INCLUDE';
    if (f.kind === 'checkbox') return !named || c.checkbox !== true;
    if (f.kind === 'select') return typeof c.select !== 'number' || !adult(f.values[c.select] ?? '');
    return true;
  });
}

/** A source's own content-rating control, by its name (MangaDot "Content Rating", MangaDex "Content rating"). */
const RATING_CONTROL = /content[\s_-]*rating/i;
const SAFE = /^\s*safe\s*$/i;

/**
 * Whether a browse asks the source itself for safe titles only (2026-12-21): its content-rating control, as the extension's
 * defaults and these changes leave it, has "Safe" on and every other rating off. A group of tags or checkboxes (MangaDot's
 * tri-states, MangaDex's checkboxes) counts when Safe is included and nothing else is; a select counts when "Safe" is picked.
 * Only an explicit Safe: "Suggestive", nothing chosen, or Safe beside anything else is not. With Show 18+ off the results of
 * such a browse are shown without the per-title genre lookup (lib/adultResults.ts judgeResult `safeFilter`).
 */
export function safeRatingOnly(list: SourceFilter[], changes: FilterChange[]): boolean {
  const changed = (path: number[]) => changes.find((c) => c.path.length === path.length && c.path.every((p, i) => p === path[i]));
  for (const f of list) {
    if (!RATING_CONTROL.test(f.name)) continue;
    if (f.kind === 'select') {
      const c = changed([f.pos]);
      const v = typeof c?.select === 'number' ? c.select : f.value;
      if (SAFE.test(f.values[v] ?? '')) return true;
    } else if (f.kind === 'group') {
      const on = f.filters.filter((x) => {
        const c = changed([f.pos, x.pos]);
        if (x.kind === 'tri') return (c?.tri ?? x.value) === 'INCLUDE';
        if (x.kind === 'checkbox') return (typeof c?.checkbox === 'boolean' ? c.checkbox : x.value) === true;
        return false;
      });
      if (on.length === 1 && SAFE.test(on[0].name)) return true;
    }
  }
  return false;
}
