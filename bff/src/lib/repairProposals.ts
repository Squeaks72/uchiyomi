/**
 * Repair proposals (2026-12-08, fork): what the unattended nightly Fix everything would have done that nothing undoes,
 * kept for an admin's one-tap approval instead of done.
 *
 * WHY
 *   The owner approved: "the unattended nightly should propose its irreversible actions for one-tap approval instead of
 *   running them." The nightly in Fix everything mode (Admin → Settings, `nightly_mode='autofix'`) ran at ~04:00 with
 *   nobody watching and merged series, deleted chapter files and renumbered chapters -- the three things its own dialog
 *   says "can't be undone" (web/components/FixEverythingDialog.tsx). Now the nightly does everything that can be undone as
 *   before, and leaves each irreversible step here as a row an admin approves or dismisses on Health's "Last night" strip.
 *   A Fix everything a person starts ("Fix it for me") still acts at once: the person who pressed Start is the approval.
 *
 * 2026-12-14 (lib/repairJournal.ts): safe automatic fixing. The nightly also proposes Replace's main-source switches
 * (`switch_source`, from a Replace run in review mode), and Admin -> Settings `nightly_proposals` (on by default) can let it
 * do all of it instead. Whatever a run or an approval does is now journaled and undoable for UNDO_DAYS ("Undo this run",
 * a proposal's Undo) -- deleted files are set aside, merges and renumbers snapshotted -- so "irreversible" below means
 * "asked first at night", no longer "lost for good". What was undone is not proposed again for a while (propose).
 *
 * THE CLASSIFICATION (every action Fix everything and the repair can take; ACTION_CLASS and REPAIR_STEP_CLASS below)
 *   Irreversible -- deletes files or rows nothing restores; PROPOSED by the nightly, done at once by a manual run:
 *     merged       libraryAdmin.ts mergeSeries: the absorbed series row is merged away (its books move, its row is
 *                  tombstoned), and each chapter both copies had is kept once -- the other file deleted (extraCopies.ts).
 *     renumbered   numbering.ts settleNumbering/applyRenumber: renames chapter files and rewrites lib_books numbers;
 *                  the old numbering is not kept anywhere to go back to.
 *     deletedTwice libraryAdmin.ts deleteChapterFiles: the later copy of a chapter saved twice, files and rows.
 *     deletedOdd   libraryAdmin.ts deleteChapterFiles: chapters with an impossible number, files and rows.
 *   Reversible -- nothing is lost, or the state before can be put back (re-download, switch back, re-install, re-enable):
 *     scanned (library scan + page counts), tested (a source Test: reads only), unblocked (a cooldown cleared after a
 *     passing Test), solverReset (the solver's sessions and week-old cooldowns), engineConnected (the engine's solver
 *     setting), replaced (Replace: the main source switched to a follower, the old one turned off -- switch back and turn
 *     on again), retired (`retireSource` how:'off' only, never 'remove': switched off, its follows dropped -- turn on and
 *     follow again), linked (language editions linked -- editions.ts unlinkEdition undoes it), fetched / refetched /
 *     failuresCleared (chapters downloaded, failure rows reset), shortFixed / groupsUpgraded (a chapter file written over
 *     by a measurably longer or preferred-group copy of the SAME chapter, the row and its reading progress kept: a
 *     re-download, never a removal -- the repair's own "provable" rule, repair.ts), shortConfirmed (a stamp), named
 *     (borrowed chapter names), directions (reading direction), installed (an extension installed as a backup's trial --
 *     uninstall puts it back), uninstalled (only a package THIS run installed and that carried nothing, removed right
 *     after its searches: it puts back the state before the run, and the package can be installed again).
 *   Completion of an earlier decision -- kept automatic:
 *     resumedRenumber: a renumber a person (or a manual run) already confirmed, journaled, that a restart cut half-way.
 *     Finishing it is the only safe state; leaving it half-applied is what would lose chapters.
 *   The repair's own steps (repair.ts REPAIR_STEPS) are all reversible by that file's rule -- "it never removes a file,
 *   never writes a tombstone, never merges two series and never renumbers a chapter" (pinned by repair.int.test.ts) --
 *   and its end-of-night empty-folder sweep only `rmdir`s folders that hold nothing.
 *   Not Fix everything's and not here: the half-hourly backup-extension upkeep (backupExtensions.ts backupUpkeep), which
 *   removes a backup extension nothing has needed for days -- re-installable, and its own job.
 *
 * A PROPOSAL'S LIFE
 *   pending → approved (claimed by the approve, atomically) → applied | failed | stale; or pending → dismissed; or
 *   pending → stale after PROPOSAL_DAYS with no decision (expireProposals), so they never pile up -- the next nightly
 *   proposes again what still applies. One pending row per kind + targets (`target_key`, a unique partial index): a nightly
 *   that finds the same thing again keeps the row it has. A dismissed one is not proposed again for DISMISS_QUIET_DAYS.
 *   Applying re-validates first (autofix.ts applyProposal): when the situation moved -- a series gone, already fixed, the
 *   plan no longer the same -- the row turns `stale` and nothing is done, rather than something different.
 */
import { q, one } from './db';

export type Reversibility = 'reversible' | 'irreversible' | 'completion';
export type ProposalKind = 'merge' | 'renumber' | 'delete_twice' | 'delete_odd' | 'switch_source';
export type ProposalStatus = 'pending' | 'approved' | 'dismissed' | 'applied' | 'failed' | 'stale';
export const PROPOSAL_KINDS: readonly ProposalKind[] = ['merge', 'renumber', 'delete_twice', 'delete_odd', 'switch_source'];
/** The undo journal's kind of the same change (lib/repairJournal.ts): what was undone lately is not proposed again. */
export const JOURNALED_AS: Record<ProposalKind, 'merge' | 'renumber' | 'delete' | 'switch'> = {
  merge: 'merge', renumber: 'renumber', delete_twice: 'delete', delete_odd: 'delete', switch_source: 'switch',
};
export const PROPOSAL_STATUSES: readonly ProposalStatus[] = ['pending', 'approved', 'dismissed', 'applied', 'failed', 'stale'];

/**
 * Every kind of thing Fix everything does (lib/autofix.ts DoneKind), by whether it can be undone -- see the header for
 * why each is where it is. A DoneKind added to autofix.ts without a line here fails to compile (`satisfies`), and
 * repairProposals.int.test.ts holds the irreversible ones to the kinds the nightly proposes.
 */
export const ACTION_CLASS = {
  scanned: 'reversible',
  tested: 'reversible',
  unblocked: 'reversible',
  solverReset: 'reversible',
  engineConnected: 'reversible',
  resumedRenumber: 'completion',
  replaced: 'reversible',
  retired: 'reversible',
  linked: 'reversible',
  merged: 'irreversible',
  renumbered: 'irreversible',
  fetched: 'reversible',
  refetched: 'reversible',
  failuresCleared: 'reversible',
  shortFixed: 'reversible',
  shortConfirmed: 'reversible',
  groupsUpgraded: 'reversible',
  named: 'reversible',
  directions: 'reversible',
  installed: 'reversible',
  uninstalled: 'reversible',
  deletedTwice: 'irreversible',
  deletedOdd: 'irreversible',
} as const satisfies Record<import('./autofix').DoneKind, Reversibility>;

/** The repair's steps (repair.ts REPAIR_STEPS): every one reversible, by that file's own rule. */
export const REPAIR_STEP_CLASS = {
  solver: 'reversible', count: 'reversible', failures: 'reversible', short: 'reversible', gaps: 'reversible',
  groups: 'reversible', names: 'reversible', directions: 'reversible', details: 'reversible',
} as const satisfies Record<import('./repair').RepairStep, Reversibility>;

/**
 * What the nightly proposes instead of doing: the irreversible done kinds -- undoable since 2026-12-14 when a run does
 * them (lib/repairJournal.ts), still asked first -- and, since 2026-12-14 (the owner: "deletes, merges, file removals,
 * source switches"), Replace's main-source switches, which the nightly runs as a review and proposes one by one.
 */
export const PROPOSED_AS = {
  merged: 'merge', renumbered: 'renumber', deletedTwice: 'delete_twice', deletedOdd: 'delete_odd', replaced: 'switch_source',
} as const satisfies
  Partial<Record<keyof typeof ACTION_CLASS, ProposalKind>>;

/** How long a proposal waits for a decision before it turns `stale` (the next nightly proposes it again if it still applies). */
export const PROPOSAL_DAYS = 14;
/** How long a dismissed proposal is not proposed again. */
export const DISMISS_QUIET_DAYS = 30;

/** The series/chapters a proposal is about. A switch: `seriesId`, its main source now (`from`) and the one proposed (`into`). */
export interface ProposalTargets { seriesId?: string; from?: string; into?: string; bookIds?: string[] }

export interface ProposalRow {
  id: string;
  run_id: string | null;
  check_id: string;
  kind: ProposalKind;
  targets: ProposalTargets;
  target_key: string;
  summary: string;
  details: Record<string, unknown>;
  created_at: Date;
  status: ProposalStatus;
  decided_by: string | null;
  decided_at: Date | null;
  result: Record<string, unknown> | null;
}

/** The dedupe key: kind-independent, stable JSON of the targets (keys and id lists sorted). */
export function targetKey(t: ProposalTargets): string {
  const norm: Record<string, unknown> = {};
  for (const k of Object.keys(t).sort()) {
    const v = (t as Record<string, unknown>)[k];
    if (v === undefined) continue;
    norm[k] = Array.isArray(v) ? [...v].map(String).sort() : v;
  }
  return JSON.stringify(norm);
}

export interface NewProposal {
  runId: string | null;
  check: string;
  kind: ProposalKind;
  targets: ProposalTargets;
  summary: string;
  details?: Record<string, unknown>;
}

/**
 * Record a proposal. The pending one with the same kind + targets is kept (its summary and details brought up to date,
 * its age not reset, so PROPOSAL_DAYS still runs out); one dismissed within DISMISS_QUIET_DAYS is not proposed again.
 * The row's id and whether it is new; null when nothing was recorded (dismissed lately, or the database said no).
 */
export async function propose(p: NewProposal): Promise<{ id: string; fresh: boolean } | null> {
  const key = targetKey(p.targets);
  const quiet = await one<{ n: number }>(
    `SELECT count(*)::int AS n FROM repair_proposals
      WHERE kind = $1 AND target_key = $2 AND status = 'dismissed' AND decided_at > now() - ($3 || ' days')::interval`,
    [p.kind, key, String(DISMISS_QUIET_DAYS)]).catch(() => null);
  if (quiet && quiet.n > 0) return null;
  // Nor one an admin undid lately (lib/repairJournal.ts): undoing it said no.
  const undone = await one<{ n: number }>(
    `SELECT count(*)::int AS n FROM repair_journal WHERE kind = $1 AND target_key = $2 AND state = 'undone'
        AND undone_at > now() - ($3 || ' days')::interval`, [JOURNALED_AS[p.kind], key, String(DISMISS_QUIET_DAYS)]).catch(() => null);
  if (undone && undone.n > 0) return null;
  const row = await one<{ id: string; fresh: boolean }>(
    `INSERT INTO repair_proposals (run_id, check_id, kind, targets, target_key, summary, details)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7::jsonb)
     ON CONFLICT (kind, target_key) WHERE status = 'pending'
       DO UPDATE SET summary = EXCLUDED.summary, details = EXCLUDED.details
     RETURNING id::text AS id, (xmax = 0) AS fresh`,
    [p.runId, p.check, p.kind, JSON.stringify(p.targets), key, p.summary, JSON.stringify(p.details ?? {})],
  ).catch((e) => { console.warn(`[proposals] could not record a ${p.kind}: ${(e as Error)?.message || e}`); return null; });
  return row ? { id: row.id, fresh: !!row.fresh } : null;
}

/** Pending proposals older than PROPOSAL_DAYS turn `stale`. How many did. */
export async function expireProposals(): Promise<number> {
  const rows = await q<{ id: string }>(
    `UPDATE repair_proposals SET status = 'stale', decided_at = now(), result = '{"why":"expired"}'::jsonb
      WHERE status = 'pending' AND created_at < now() - ($1 || ' days')::interval RETURNING id`, [String(PROPOSAL_DAYS)]).catch(() => []);
  return rows.length;
}

const COLS = `id::text AS id, run_id::text AS run_id, check_id, kind, targets, target_key, summary, details, created_at, status,
              decided_by::text AS decided_by, decided_at, result`;

/** The proposals, newest first; `status` narrows them. Pending ones past PROPOSAL_DAYS are expired first. */
export async function listProposals(status?: ProposalStatus | null, limit = 100): Promise<ProposalRow[]> {
  await expireProposals();
  return q<ProposalRow>(
    `SELECT ${COLS} FROM repair_proposals WHERE ($1::text IS NULL OR status = $1) ORDER BY created_at DESC, id LIMIT $2`,
    [status ?? null, Math.max(1, Math.min(500, limit))]);
}

export async function getProposal(id: string): Promise<ProposalRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  return one<ProposalRow>(`SELECT ${COLS} FROM repair_proposals WHERE id = $1`, [id]);
}

/** pending → approved, atomically: of two presses, one applies. The row as claimed, or null (gone, or decided already). */
export async function claimProposal(id: string, by: string | null): Promise<ProposalRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  return one<ProposalRow>(
    `UPDATE repair_proposals SET status = 'approved', decided_by = (SELECT u.id FROM users u WHERE u.id::text = $2), decided_at = now()
      WHERE id = $1 AND status = 'pending' RETURNING ${COLS}`, [id, by ?? '']);
}

/** An approved row back to pending: it could not be applied now (a run or a download was inside), nothing changed. */
export async function unclaimProposal(id: string): Promise<void> {
  await q(`UPDATE repair_proposals SET status = 'pending', decided_by = NULL, decided_at = NULL WHERE id = $1 AND status = 'approved'`, [id]);
}

/** What became of an approved row. */
export async function settleProposal(id: string, status: 'applied' | 'failed' | 'stale', result: Record<string, unknown>): Promise<ProposalRow | null> {
  return one<ProposalRow>(
    `UPDATE repair_proposals SET status = $2, result = $3::jsonb, decided_at = now() WHERE id = $1 AND status = 'approved' RETURNING ${COLS}`,
    [id, status, JSON.stringify(result)]);
}

/** pending → dismissed. The row, or null (gone, or decided already). */
export async function dismissProposal(id: string, by: string | null): Promise<ProposalRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  return one<ProposalRow>(
    `UPDATE repair_proposals SET status = 'dismissed', decided_by = (SELECT u.id FROM users u WHERE u.id::text = $2), decided_at = now()
      WHERE id = $1 AND status = 'pending' RETURNING ${COLS}`, [id, by ?? '']);
}

/** The ids of every pending proposal, oldest first (the order approve-all works in). */
export async function pendingIds(): Promise<string[]> {
  await expireProposals();
  return (await q<{ id: string }>(`SELECT id::text AS id FROM repair_proposals WHERE status = 'pending' ORDER BY created_at, id`)).map((r) => r.id);
}

/** Every series a proposal names: what the routes ask nameableIds about (an admin who hides 18+). */
export const proposalSeriesIds = (p: Pick<ProposalRow, 'targets'>): string[] =>
  [p.targets.seriesId, p.targets.from, p.targets.into].filter((x): x is string => typeof x === 'string' && x !== '');
