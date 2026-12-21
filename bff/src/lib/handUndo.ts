/**
 * Undo for what an admin presses on ONE Health card (2026-12-14, fork): Merge, Delete chapters and Keep one of each.
 *
 * WHY
 *   Fix everything's runs and approved proposals became undoable the same day (lib/repairJournal.ts), but the same merges
 *   and deletes pressed by hand on a single Health card still went straight through: a merge could not be split again and
 *   a deleted chapter file was unlinked. The owner asked for those to be undoable the same way, for the same two weeks.
 *
 * HOW
 *   Each such action is journaled exactly as a run's change is -- the same journal rows (repair_journal), the same
 *   .uchiyomi-undo/<bucket>/ for the files it would have deleted, the same undo (undoEntry) -- under a small run of its own:
 *   a repair_runs row of kind `hand:<action>`, origin `manual`, written once the action journaled something. That row is
 *   what Health's Recent repairs lists, with Undo this run, and the route answers its id so the notice after the action
 *   can offer Undo at once. Nothing journaled (a delete that skipped every chapter), no row.
 *   A card's "Merge all", "Fix all" and Keep one of each everywhere send one `group` id for all their calls, so they are
 *   one run in the history and one Undo, not twenty.
 *
 * ⚠️ A group id comes from the client. It is only ever used for a row that does not exist yet or for a `hand:` row
 *   started in the last GROUP_MINUTES: an id naming a Fix everything run, a repair, or an old action gets a fresh id, so
 *   a client cannot add changes to a run it did not start, or fold today's action into last week's.
 */
import { randomUUID } from 'node:crypto';
import { q, one } from './db';
import { clearRunDigest, type RunTarget } from './repairRuns';
import { undoCounts, type JournalCtx } from './repairJournal';

export type HandAction = 'merge' | 'delete' | 'keep_once' | 'delete-series' | 'ignore_version' | 'switch';
export const HAND_ACTIONS: readonly HandAction[] = ['merge', 'delete', 'keep_once', 'delete-series', 'ignore_version', 'switch'];
/**
 * The repair_runs kinds these runs are kept under: `hand:merge`, `hand:delete`, `hand:keep_once`, and since 2026-12-16
 * `hand:delete-series` (One by one's Delete from library, lib/deleteFromLibrary.ts), and `hand:ignore_version` (Ignore this
 * version, lib/versionBlocks.ts), and since 2026-12-21 `hand:switch` (the Sources sheet's Make main, routes/admin.ts main-source).
 */
export const HAND_PREFIX = 'hand:';
export const isHandKind = (kind: string | null | undefined): boolean => !!kind && kind.startsWith(HAND_PREFIX);
/** How long after its first action a group id still adds to the same run. */
export const GROUP_MINUTES = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Where an action pressed on Health journals its change: the group's run when it may, else a run of its own. */
export async function handJournal(group?: string | null): Promise<JournalCtx> {
  if (group && UUID.test(group)) {
    const id = group.toLowerCase();
    const r = await one<{ kind: string; fresh: boolean }>(
      `SELECT kind, started_at > now() - ($2 || ' minutes')::interval AS fresh FROM repair_runs WHERE id = $1::uuid`,
      [id, String(GROUP_MINUTES)]).catch(() => null);
    // No run yet: a group's first call journals nothing until it settles, so the id is free -- unless journal rows already
    // carry it (some other run's whose record is gone), which a hand action must not join.
    if (!r) {
      const taken = (await one<{ n: number }>('SELECT count(*)::int AS n FROM repair_journal WHERE run_id = $1::uuid', [id]).catch(() => null))?.n ?? 1;
      if (!taken) return { runId: id };
    }
    if (r && isHandKind(r.kind) && r.fresh) return { runId: id };
  }
  return { runId: randomUUID() };
}

/** What an action that can be undone answers beside its own result: the run to undo it by, and its counts. */
export interface HandUndo { runId: string; done: number; undone: number; total: number }

/**
 * Keep the action's run once it journaled something (Recent repairs lists it), and answer how to undo it; null when it
 * changed nothing undoable. A group's later actions add to the row: its target names the series while it is one, and
 * nothing once it is several (the history then reads the count).
 */
export async function settleHand(ctx: JournalCtx, o: {
  action: HandAction; userId: string | null; seriesId?: string | null; startedAt: number;
  /** The series' title, when its row is gone by now (a series deleted from the library). */
  label?: string;
}): Promise<HandUndo | null> {
  const runId = ctx.runId;
  if (!runId) return null;
  const counts = (await undoCounts([runId]).catch(() => new Map())).get(runId);
  if (!counts?.total) return null;
  const label = o.label ?? (o.seriesId
    ? (await one<{ title: string }>('SELECT title FROM lib_series WHERE id = $1', [o.seriesId]).catch(() => null))?.title
    : undefined);
  const target: RunTarget = o.seriesId ? { seriesId: o.seriesId, ...(label ? { label } : {}) } : {};
  const series = (await one<{ n: number }>(
    `SELECT count(DISTINCT x)::int AS n FROM repair_journal, unnest(series_ids) AS x WHERE run_id = $1::uuid`, [runId]).catch(() => null))?.n ?? 0;
  const result = { hand: { action: o.action, changes: counts.total, series } };
  await q(
    `INSERT INTO repair_runs (id, started_at, finished_at, origin, kind, target, by_user, status, ms, result)
     VALUES ($1::uuid, to_timestamp($2 / 1000.0), now(), 'manual', $3, $4::jsonb,
             (SELECT u.id FROM users u WHERE u.id::text = $5), 'done', $6, $7::jsonb)
     ON CONFLICT (id) DO UPDATE SET
       finished_at = now(),
       ms = GREATEST(0, (extract(epoch FROM now() - repair_runs.started_at) * 1000)::int),
       target = CASE WHEN repair_runs.target->>'seriesId' IS NOT DISTINCT FROM EXCLUDED.target->>'seriesId'
                     THEN EXCLUDED.target ELSE '{}'::jsonb END,
       result = EXCLUDED.result
     WHERE repair_runs.kind = EXCLUDED.kind`,
    [runId, o.startedAt, `${HAND_PREFIX}${o.action}`, JSON.stringify(target), o.userId ?? '', Math.max(0, Date.now() - o.startedAt), JSON.stringify(result)],
  ).catch((e) => console.warn(`[hand-undo] could not keep the run of a ${o.action}: ${(e as Error)?.message || e}`));
  clearRunDigest();
  return { runId, done: counts.done, undone: counts.undone, total: counts.total };
}
