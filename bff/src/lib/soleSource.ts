// Which series would stop updating if a source were turned off (2026-12-16).
//
// The owner: the source sheet's "Turn off ToonTop (EN)?" said "27 series use it. They stop getting new chapters from
// this source until you turn it back on" -- true of every one of them, and no help in deciding, since most of them also
// follow another source that keeps bringing their chapters. What matters is the few that have nothing else.
//
// A series "uses" a source the way the sources overview counts it (lib/sourcesOverview.ts `main` + `followed`): it is
// its main source, or it follows it (series_sources). Its other sources are the same ones the Replace run, the One by
// one step and the versions sheet work with: its main source and its followers (series_sources rows -- whose copies
// are the versions a chapter's sheet lists), each with the series' own id on it, so an update can read it. One of
// those keeps the series updating only when it is `usable` (lib/sourceStanding.ts): loaded, switched on (under Sources
// and in its extension's own switches), not cooling down or rate limited, not failing. A `cooling` source still counts
// as carrying a series for Replace (it clears itself in minutes), but here the admin is deciding whether to switch the
// last working one off, and "they'll keep updating" must be true now.
//
// One query, whatever the number of series: every series that uses the source, with each of its other sources' standing
// row (source_health + the extension switch), aggregated; standingOf then reads each row in memory.
import { q } from './db';
import { visibleToAll } from './visibility';
import { EXTENSION_OFF, standingOf, type StandingRow } from './sourceStanding';

export interface SoleSourceSeries { id: string; title: string; /** It is the series' main source (One by one can move it). */ main: boolean }
export interface TurnOffPreview {
  /** Series that use the source (main or follower): the sheet's "27 series use it". */
  uses: number;
  /** Of those, the ones with no other usable source: they stop updating. Title order. */
  sole: SoleSourceSeries[];
}

interface Row {
  id: string; title: string; main: boolean;
  alts: Array<{ source_id: string; disabled: boolean; blocked_until: string | null; stages: StandingRow['stages'] }> | null;
}

export async function turnOffPreview(sourceId: string, now = Date.now()): Promise<TurnOffPreview> {
  const rows = await q<Row>(
    `SELECT s.id, COALESCE(o.title, s.title) AS title, (s.source_id = $1) AS main,
            (SELECT jsonb_agg(jsonb_build_object(
                      'source_id', a.source_id,
                      'disabled', (COALESCE(sh.disabled, false) OR ${EXTENSION_OFF('a.source_id')}),
                      'blocked_until', sh.blocked_until,
                      'stages', sh.stages))
               FROM (SELECT s.source_id WHERE s.source_id IS NOT NULL AND s.source_id <> $1 AND COALESCE(s.source_series_id, '') <> ''
                     UNION
                     SELECT ss.source_id FROM series_sources ss
                      WHERE ss.series_id = s.id AND ss.source_id <> $1 AND COALESCE(ss.source_series_id, '') <> '') a
               LEFT JOIN source_health sh ON sh.source_id = a.source_id) AS alts
       FROM lib_series s LEFT JOIN series_overrides o ON o.series_id = s.id
      WHERE (s.source_id = $1 OR EXISTS (SELECT 1 FROM series_sources f WHERE f.series_id = s.id AND f.source_id = $1))
        AND ${visibleToAll('s')}`,
    [sourceId],
  );
  const sole = rows
    .filter((r) => !(r.alts ?? []).some((a) => standingOf(a.source_id, a, now) === 'usable'))
    .map((r) => ({ id: r.id, title: r.title, main: !!r.main }))
    .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true }) || a.id.localeCompare(b.id));
  return { uses: rows.length, sole };
}
