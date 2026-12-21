// "More like this": what the tables know about a seed (lib/moreLikeThisCore.ts ranks).
import { q } from './db';
import { heldRecs, heldEntry } from './anilistRelated';
import { libraryIndex } from './discoverIdentity';
import { browsableIds, type ViewCtx } from './visibility';
import type { Signals } from './moreLikeThisCore';

export * from './moreLikeThisCore';

/**
 * What the tables already know about the seed for this viewer (never asks AniList): its held recommendations, the held
 * series recommending it back or recommended by a connected tracker's cache, other copies of its AniList entry, and what
 * the viewer has started. Every part fails soft to empty.
 */
export async function signalsFor(seriesId: string, ctx: ViewCtx): Promise<Signals> {
  const soft = <T>(p: Promise<T>, d: T) => p.catch(() => d);
  const al = (await soft(q<{ al: string }>(
    `SELECT external_id AS al FROM series_trackers WHERE series_id = $1 AND provider = 'anilist'
        AND (linked_by IS NOT NULL OR checked_at IS NOT NULL) LIMIT 1`, [seriesId]), []))[0]?.al ?? null;
  const [recs, back, tracker, same, started] = await Promise.all([
    soft(heldRecs(seriesId, ctx), [] as string[]),
    al ? soft(q<{ id: string }>(
      `SELECT DISTINCT t.series_id AS id FROM anilist_related a
         JOIN series_trackers t ON t.external_id = a.anilist_id AND t.provider = 'anilist'
                               AND (t.linked_by IS NOT NULL OR t.checked_at IS NOT NULL)
        WHERE jsonb_typeof(a.recs) = 'array' AND a.recs @> jsonb_build_array(jsonb_build_object('id', $1::int))`, [Number(al)]), [])
      : Promise.resolve([] as Array<{ id: string }>),
    al ? soft(trackerHeld(al, ctx), [] as string[]) : Promise.resolve([] as string[]),
    al ? soft(q<{ id: string }>(
      `SELECT series_id AS id FROM series_trackers WHERE provider = 'anilist' AND external_id = $1 AND series_id <> $2`, [al, seriesId]), [])
      : Promise.resolve([] as Array<{ id: string }>),
    ctx.userId ? soft(q<{ id: string }>('SELECT DISTINCT series_id AS id FROM read_progress WHERE user_id = $1', [ctx.userId]), [])
      : Promise.resolve([] as Array<{ id: string }>),
  ]);
  const lifted = [...back.map((r) => r.id), ...tracker];
  const shown = await soft(browsableIds(lifted, ctx), new Set<string>());
  return {
    recs,
    lifted: new Set(lifted.filter((id) => shown.has(id))),
    same: new Set(same.map((r) => r.id)),
    started: new Set(started.map((r) => r.id)),
  };
}

/** The held series a connected tracker's cached recommendations name after this AniList entry (lib/trackerRecs.ts). */
async function trackerHeld(anilistId: string, ctx: ViewCtx): Promise<string[]> {
  const rows = await q<{ recs: unknown }>(
    `SELECT recs FROM tracker_rec_cache WHERE provider = 'anilist' AND seed_id = $1`, [anilistId]);
  const items = rows.flatMap((r) => (Array.isArray(r.recs) ? r.recs : [])) as Array<{ id?: unknown; title?: unknown; altTitles?: unknown }>;
  if (!items.length) return [];
  const idx = await libraryIndex(ctx);
  const out: string[] = [];
  for (const it of items) {
    const id = Number(it.id);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    const titles = [it.title, ...(Array.isArray(it.altTitles) ? it.altTitles : [])].filter((t): t is string => typeof t === 'string');
    for (const h of heldEntry(idx, { id, titles })) if (!out.includes(h.id)) out.push(h.id);
  }
  return out;
}
