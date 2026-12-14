// Fork (2026-12-14, audit leftover "hero/favourites N+1"): many series or chapters by id in ONE query each.
//
// The Home banner (/api/hero) resolved up to 40 chapters and 12 series, and the favourites rail every favourite, with one
// owned.book / owned.series call per id: one round trip and one gated view each. These answer the same thing in one go:
// the same gated sources (seriesSrc / booksSrc, so a batch never sees what one-by-one would not), the same DTOs, in the
// order asked (a repeated id repeats, as it did), and an id the viewer may not see (or that does not exist) is simply left out -- what the callers did with
// the 404 of the one-by-one call.
import { q } from './db';
import { Params, type ViewCtx } from './visibility';
import { byIdInternals as I } from './ownedCatalog';

const uniq = (ids: readonly string[]) => [...new Set(ids.filter((id) => typeof id === 'string' && id))];

/** The series among `ids` this viewer may open (owned.series), as their DTOs, in the order of `ids`. */
export async function seriesByIdsFor(ctx: ViewCtx, ids: readonly string[]): Promise<any[]> {
  const want = uniq(ids);
  if (!want.length) return [];
  const p = new Params();
  const src = I.seriesSrc(ctx, p);
  const rows = await q(`SELECT ${I.SERIES_COLS} FROM ${src} WHERE id = ANY(${p.add(want)}::text[])`, p.values as any[]);
  const by = new Map(rows.map((r: any) => [r.id as string, I.seriesDto(r)]));
  return ids.map((id) => by.get(id)).filter(Boolean);
}

/** The chapters among `ids` this viewer may open (owned.book), as their DTOs, in the order of `ids`. */
export async function booksByIdsFor(ctx: ViewCtx, ids: readonly string[]): Promise<any[]> {
  const want = uniq(ids);
  if (!want.length) return [];
  const p = new Params();
  const bsrc = I.booksSrc(ctx, p, 'b');
  const rows = await q(
    `SELECT b.*, ${I.SERIES_TITLE_SQL} AS series_title FROM ${bsrc} ${I.SERIES_TITLE_JOIN.replace('%col%', 'b.series_id')}
      WHERE b.id = ANY(${p.add(want)}::text[])`,
    p.values as any[],
  );
  const by = new Map(rows.map((r: any) => [r.id as string, I.bookDto(r)]));
  return ids.map((id) => by.get(id)).filter(Boolean);
}
