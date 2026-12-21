'use client';
// The one-click half of Admin -> Health (v0.41.0), rebuilt in v0.49.0 so every action says what it does, how,
// how long it usually takes, and whether it worked.
//
// Health has always been able to name a problem; since v0.41.0 it can act on one. The nightly repair does
// everything that is reversible or provable on its own; these keys are the same work asked for by hand, on
// ONE row, plus the two things the safe repair deliberately never does -- merging duplicates and deleting a
// chapter whose number is impossible -- which stay a human's decision behind a confirmation. Since v0.55.0 the
// page's Fix everything (components/FixEverythingDialog.tsx) can do those too, as one run the admin chose.
//
// The owner could not tell what a key did, how, how long, or whether it was working. So (v0.49.0):
// - each card opens with a LEGEND of its actions (ActionList): what, how, usually how long; the card-wide
//   actions -- Fix all, Reset the solver, Merge all, Scan now -- are full rows of it with their own status;
// - each finding gets small rectangular keys (ActionKeys, no chips) and an always-visible status line
//   (ActionStatus): working with its step and a ticking clock, then what it did and how long it took;
// - a repair-backed key runs through lib/useRepairRun.tsx, which re-checks Health when the run ENDS, not
//   when it starts, and keeps the outcome from the run history -- still on the row after a reload.
//
// ⚠️ Nothing here is its own remediation route. Every key posts to a route that already existed (or to the
// repair with `only` narrowed to one step and one id), so the rules that protect data -- a bookmarked chapter
// is never deleted, a merge is one-way and carries progress, a repair refuses to run beside a chapter sweep
// -- live in one place and apply however the work was started.
import { useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { applyChange } from '@/lib/liveUpdates';
import { api } from '@/lib/api';
import { ConfirmDialog, msgOf } from '@/components/ConfirmDialog';
import { useToast } from '@/components/Toast';
import { seriesHref } from '@/lib/healthLinks';
import { ActionKeys, ActionList, ActionStatus, type ActionSpec } from '@/components/ActionList';
import { useContextMenu, type MenuItem } from '@/components/ContextMenu';
import { Disclosure } from '@/components/settings';
import { StatusMark } from '@/components/StatusMark';
import { OnBody } from '@/components/ui';
import { NumberingSheet } from '@/components/NumberingSheet';
import { FindStartDialog, ManualMatch, PickSeriesSheet, RunReviewSheet } from '@/components/FindSources';
import { ReplaceDialog } from '@/components/ReplaceDialog';
import { useUndoNotice } from '@/components/UndoRun';
import { handUndoOf, undoGroupId, type HandUndo } from '@/lib/undo';
import { t as tr } from '@/lib/i18n';
import { deletedText, skippedBookmarkedText, skippedNotOursText } from '@/lib/counted';
import { isDesktop } from '@/lib/desktop';
import { bookCountText, languageName } from '@/lib/format';
import { standingMark } from '@/lib/status';
import { itemKey } from '@/lib/healthKeys';
import type { HealthCheck as HealthCheckT } from '@/lib/types';
import { IDLE, actionButton, isBusy, type ActionState } from '@/lib/actionState';
import { triggerRefresh, type RefreshAnswer, type ScanProgress } from '@/lib/refresh';
import {
  ACTION_COPY, actionCopy, caveatLine, caveatTone, outcomeLine, repairGate, rowState, solverDownLine,
  type CopyCtx,
} from '@/lib/healthCopy';
import {
  CARD_STEP, cardBody, cardRecord, cardStepState, isRepairAction, itemBody, kindOfBody,
  recordFor, runTouches, solverDown, solverQuiet, stepFindings, type RepairEstimate, type RepairStatus,
} from '@/lib/repairRun';
import { useRepairRun } from '@/lib/useRepairRun';
import { kickDownloads } from '@/lib/useServerDownloads';
import { fetchingToast } from '@/lib/jobs';
import { sourceTestOutcome, testStep, type TestAnswer } from '@/lib/sourceEvidence';
import { itemDetail, itemTitle, type Said } from '@/lib/said';
import { useFindRun } from '@/lib/useFindRun';
import { findGate, findScopeOf, findSlotState, reviewIdsFor } from '@/lib/findSources';
import { numberingOutcome, refusalText, type NumberingAnswer, type PlanMode, type RenumberMode } from '@/lib/numbering';
import { freeSlotHref } from '@/lib/sourcesPanel';
import type { HealthAction, HealthCheck, HealthItem } from '@/lib/types';

type Toast = ReturnType<typeof useToast>;

/** What an action that answers at once said: done, done with something left (`partial`), or not done (`ok: false`). */
type ActOutcome = { text: string; ok?: boolean; partial?: boolean };

/**
 * Ignore one finding, or stop ignoring it (v0.48.3). The server looks the finding up again and records all of
 * it; nothing is deleted, so there is no confirmation -- "Stop ignoring" is the way back.
 */
async function postIgnore(check: string, item: HealthItem, ignored: boolean): Promise<string> {
  await api('/api/admin/health/ignore', { method: 'POST', json: { check, key: item.key, ignored } });
  return ignored ? tr('Ignored — it stays quiet until something about it changes') : tr('Back on the list');
}

/** Which of the pair the merge keeps: the server's suggestion, or the first id when it did not send one. */
const keptIndex = (it: HealthItem): number => {
  const i = it.keep ? (it.seriesIds || []).indexOf(it.keep) : -1;
  return i < 0 ? 0 : i;
};

/**
 * What a merge answers (POST /api/admin/series/:id/merge). Since v0.57.0 a chapter both series had is kept once:
 * `duplicates` is how many extra copies it removed, `keptBoth` how many chapters it kept twice because a reader bookmarked
 * the other copy. An older server sends neither.
 */
type MergeAnswer = { moved: number; duplicates?: number; keptBoth?: number; undo?: HandUndo };

/** What Keep one of each did (POST /api/admin/series/:id/chapters/keep-once): bff lib/extraCopies.ts ExtraCopiesResult. */
type KeepOnceAnswer = { removed: number; deleted: number; setAside: number; left?: { bookmarked?: number; unreachable?: number; busy?: number }; undo?: HandUndo };

/**
 * Keep one of each's line: the extra copies it removed, in a merge's words, and the chapters a bookmark kept twice.
 * Nothing at all to remove reads as that, not as "0 removed".
 */
export const keptOnceText = (r: KeepOnceAnswer): string => {
  const d = r.removed || 0;
  const k = r.left?.bookmarked || 0;
  if (!d && !k) return tr('Nothing was held twice');
  return [
    d > 0 ? (d === 1 ? tr('1 duplicate copy removed') : tr('{n} duplicate copies removed', { n: d })) : '',
    k > 0 ? (k === 1 ? tr('1 chapter kept twice: bookmarked in the other copy') : tr('{n} chapters kept twice: bookmarked in the other copy', { n: k })) : '',
  ].filter(Boolean).join(' · ');
};

/**
 * What a merge did beyond moving chapters (v0.57.0), after the count on its line: the extra copies it removed, the
 * chapters a bookmark kept twice. None of either -- or an older server -- adds nothing, and the line reads as before.
 */
export const mergeExtras = (duplicates?: number | null, keptBoth?: number | null): string => {
  const d = duplicates || 0;
  const k = keptBoth || 0;
  return [
    d > 0 ? (d === 1 ? tr('1 duplicate copy removed') : tr('{n} duplicate copies removed', { n: d })) : '',
    k > 0 ? (k === 1 ? tr('1 chapter kept twice: bookmarked in the other copy') : tr('{n} chapters kept twice: bookmarked in the other copy', { n: k })) : '',
  ].filter(Boolean).map((s) => ` · ${s}`).join('');
};

/**
 * One copy of a duplicate pair in a merge confirmation (v0.57.0), on one quiet line under its title: its chapters, its
 * main source and whether updates can use it, and Recommended on the copy the server suggests keeping -- a working
 * source first, then more chapters. The owner wanted the dialog to "still let you choose but show you which has more
 * chapters and a healthy or better source". Found by series id, never by position, so a title never wears the other
 * copy's facts; nothing at all from an older server, which sends no `copies`: the titles alone, as before. `compact` is
 * Merge all's: the chapters and the source's word, no name and no tag -- at the end of the title's line, or under the
 * title on a phone, where beside it they left the title a few letters.
 */
export function CopyFacts({ item, index, compact }: { item: HealthItem; index: number; compact?: boolean }) {
  const id = item.seriesIds?.[index];
  const copy = id ? item.copies?.find((c) => c.id === id) : undefined;
  if (!copy) return null;
  const mark = copy.source ? standingMark(copy.source.standing) : null;
  return (
    <span data-merge-copy={copy.id}
      className={`flex items-center text-xs leading-snug text-fog-400 ${compact ? 'shrink-0 basis-full gap-1.5 sm:ms-auto sm:basis-auto' : 'mt-1 min-w-0 flex-wrap gap-x-2 gap-y-1'}`}>
      <span className="whitespace-nowrap tabular-nums">{bookCountText(copy.chapters)}</span>
      <span aria-hidden className="text-fog-600">·</span>
      {copy.source ? (
        <span className="flex min-w-0 items-center gap-1.5">
          {(!compact || !mark) && <span dir="auto" className="min-w-0 truncate">{copy.source.name}</span>}
          {mark && <StatusMark tone={mark.tone} label={mark.label} size="xs" />}
        </span>
      ) : (
        <span className="whitespace-nowrap text-fog-500">{tr('No source')}</span>
      )}
      {!compact && item.keep === copy.id && (
        <span data-merge-recommended className="shrink-0 rounded bg-ink-700 px-1.5 py-0.5 text-xs text-fog-300">{tr('Recommended')}</span>
      )}
    </span>
  );
}

/** The estimate for a run kind, from the status route, for "usually … · at most …". */
const estOf = (status: RepairStatus | undefined, kind: string): RepairEstimate | null => status?.estimates?.[kind] ?? null;

/** What a scan said, as a status line: the counts, a refusal, or the failure. Shared by the hero and Health. */
export function scanState(r: RefreshAnswer, startedAt: number): ActionState {
  const took = Date.now() - startedAt;
  if (r.scanned) {
    if (typeof r.series !== 'number') return { kind: 'done', finishedAt: Date.now(), tookMs: took, outcome: tr('Scan started') };
    if (!r.series) return { kind: 'done', finishedAt: Date.now(), tookMs: r.ms ?? took, outcome: tr('Scan done: nothing found — check the folder layout'), partial: true };
    const books = r.books ?? 0;
    // Both counts have their singular: "series" does not change in English, but it does in the languages
    // ("1 Serien", "1 séries"), and a library of one series is a first scan.
    const head = r.series === 1
      ? (books === 1 ? tr('Scan done: 1 series, 1 chapter') : tr('Scan done: 1 series, {n} chapters', { n: books }))
      : (books === 1 ? tr('Scan done: {m} series, 1 chapter', { m: r.series }) : tr('Scan done: {m} series, {n} chapters', { m: r.series, n: books }));
    const skipped = r.skipped ? ` · ${r.skipped === 1 ? tr('1 folder skipped, see Health') : tr('{n} folders skipped, see Health', { n: r.skipped })}` : '';
    return { kind: 'done', finishedAt: Date.now(), tookMs: r.ms ?? took, outcome: head + skipped, partial: !!r.skipped };
  }
  if (r.reason === 'rate_limited') return { kind: 'refused', reason: tr('A scan ran less than a minute ago') };
  if (r.reason === 'in_flight') return { kind: 'refused', reason: tr('A scan is already running') };
  // v0.55.6: the server's own words when it says why (an admin's answer); a request that never reached it says nothing more.
  return { kind: 'failed', finishedAt: Date.now(), reason: r.message ? tr('Scan failed: {reason}', { reason: r.message }) : tr('Scan failed') };
}

/**
 * A running scan, as its status line (v0.55.6): the clock from the press, how far it has got -- folder 1,200 of 3,400
 * on a big library, which can take minutes -- and what it is doing. Shared by the hero and Health, as scanState is.
 */
export function scanWorking(p: ScanProgress, startedAt: number): ActionState {
  const detail = p.phase === 'waiting' ? tr('Waiting for another task to finish')
    : p.phase === 'walking' ? tr('Reading the folders')
    : p.phase === 'finishing' ? tr('Finishing')
    : tr('Folder {done} of {total}', { done: p.done.toLocaleString(), total: p.total.toLocaleString() });
  return {
    kind: 'working', startedAt, step: tr('Scanning library…'), detail,
    progress: p.phase === 'indexing' && p.total ? Math.min(1, p.done / p.total) : null,
  };
}

/**
 * Turn off: the one request behind a row's Turn off and Source health's Turn off all (v0.53.0), which makes it for
 * each source in turn (lib/sourceHealth.ts turnOffEach).
 */
export const disableSource = (sourceId: string) =>
  api(`/api/admin/sources/${encodeURIComponent(sourceId)}/disable`, { method: 'POST' });

/**
 * v0.53.0, Source health's compact row (components/SourceHealthBody.tsx): the row on one line -- `lead` before its
 * words, ONE key, and every other action in a ⋯ menu -- with `details` behind a Details disclosure.
 */
export interface CompactRow {
  /** Before the words: the source's tile. */
  lead: ReactNode;
  /** The row's one line, under its name (the row's children). */
  line: ReactNode;
  /** The one key the row shows, or none (lib/sourceHealth.ts primaryOf). Every other action is in its menu. */
  primary: HealthAction | null;
  /** Behind Details, closed until opened. */
  details?: ReactNode;
  /** What the row is about, for its menu's name and its ⋯ key's. */
  name: string;
  /** More hooks on the row, for the browser walks. */
  hooks?: Record<`data-${string}`, string>;
}

type RecheckNote = { kind: 'there' | 'failed'; text: string } | null;

/**
 * A row's Recheck: ONE check run again on the server (POST /api/admin/health/recheck), put into the page's cached
 * report in place, so nothing else on the page reloads or moves. The row is looked for by the same identity its
 * React key is made of (lib/healthKeys.ts); gone from the answer, it is resolved -- said in a notice, because the row
 * goes with it.
 */
function useRowRecheck(check: HealthCheck, item: HealthItem) {
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<RecheckNote>(null);
  const run = async () => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    try {
      const r = await api<{ generatedAt: string; check: HealthCheckT | null }>('/api/admin/health/recheck', { json: { check: check.id } });
      const want = itemKey(check.id, item);
      const still = !!r.check?.items.some((it) => itemKey(check.id, it) === want);
      qc.setQueryData<{ generatedAt: string; checks: HealthCheckT[] } | undefined>(['admin-health'], (old) => {
        if (!old) return old;
        const checks = r.check
          ? old.checks.map((c) => (c.id === check.id ? r.check! : c))
          : old.checks.filter((c) => c.id !== check.id);
        return { ...old, checks };
      });
      if (still) setNote({ kind: 'there', text: tr('Still there') });
      else toast(tr('No longer a problem'), 'success');
    } catch (e) {
      setNote({ kind: 'failed', text: msgOf(e, tr('Could not recheck')) });
    } finally {
      setBusy(false);
    }
  };
  return { busy, note, run };
}

/**
 * One finding's row: its words (the caller's children -- title, detail, and #115's evidence), what the last
 * attempt found, what an action will not be able to do, the keys, and the status line.
 *
 * ⚠️ `data-health-item` is what the browser walk finds a key's row by (closest()), and the row is keyed by
 * lib/healthKeys.ts: its state -- a Fix working, a Test's verdict -- must follow the finding when a re-check
 * removes the row above it.
 */
/** Keys that act on a whole source, not on one series: left out of the By series view (HealthRow `bySeries`). */
const SOURCE_WIDE_ACTIONS: readonly HealthAction[] = ['replace_source', 'free_slot', 'test', 'unblock', 'disable', 'enable'];

export function HealthRow({ check, item: itemIn, rowKey, links, children, compact, bySeries }: {
  check: HealthCheck;
  item: HealthItem;
  /**
   * The By series view (fork): the row is one SERIES' finding, so its keys are about fixing that series -- Find other source searches for
   * this series alone, and the keys that act on a whole source (Replace, Test, Unblock, Turn off, Free a slot) are left to the By check
   * view. A row with no series (a source, a folder) is unchanged.
   */
  bySeries?: boolean;
  rowKey: string;
  links?: ReactNode;
  children: ReactNode;
  /** v0.53.0: Source health's compact row. The actions, their states and their confirmations are this row's own either way. */
  compact?: CompactRow;
}) {
  const item: HealthItem = bySeries && itemIn.seriesId
    ? { ...itemIn, findScope: 'series', actions: (itemIn.actions || []).filter((a) => !SOURCE_WIDE_ACTIONS.includes(a)) }
    : itemIn;
  const toast = useToast();
  // 2026-12-14: a merge, a delete or Keep one of each pressed here says so with an Undo key (components/UndoRun.tsx).
  const undoNotice = useUndoNotice();
  const qc = useQueryClient();
  const rr = useRepairRun();
  const fr = useFindRun();
  const { status, slots } = rr;
  const slotKey = `item:${check.id}:${rowKey}`;
  const slot = slots[slotKey];
  // Answers-at-once actions keep their own state: pressed, asked, re-checked, then what they said.
  const [sync, setSync] = useState<{ action: HealthAction; state: ActionState; at: number } | null>(null);
  const [asking, setAsking] = useState<'delete' | 'disconnect' | 'disable' | 'merge' | 'link' | 'find' | 'hand' | 'pick' | 'hand-picked' | 'replace' | 'remove' | 'keep_one' | 'ignore_version' | null>(null);
  // The series an admin picked from a source row to search by hand for ('pick' -> 'hand-picked').
  const [handSeries, setHandSeries] = useState<{ id: string; title: string } | null>(null);
  // #116: the renumbering plan a numbering key opened, and which key opened it (its row state is that key's).
  const [plan, setPlan] = useState<{ action: HealthAction; mode: PlanMode } | null>(null);
  const [keepFirst, setKeepFirst] = useState(() => keptIndex(item) === 0);
  // ONE sentence with the title inside it, split around the placeholder so the title can carry its own
  // colour -- the idiom ConfirmDialog.tsx:105-111 documents. The bare verb key + the title rendered
  // "KeepSolo Leveling" in English and "الإبقاء علىSolo Leveling" in Arabic, in the one confirmation that
  // decides which copy of a duplicate survives a one-way merge.
  const [keepBefore, keepAfter] = tr('Keep {title}').split('{title}');
  // No verdict is held here (#115, v0.49.0). A Test records what it found on the server, and the refetched row
  // carries it -- item.diagnosis and the stage lines, drawn by SourceEvidence among the row's children -- so there
  // is ONE verdict on screen, and it survives a reload. The Test's own fix sentence used to sit here as well.

  const rc = useRowRecheck(check, item);
  const actions: HealthAction[] = (item.actions || []).filter((a) => a !== 'solver_reset');
  const bookIds = item.bookIds?.length ? item.bookIds : item.bookId ? [item.bookId] : [];
  // A chapter already said to be fine is listed as `info` with a `fixed` stamp; its key is the way back out.
  const confirmed = !!item.fixed || !!item.info;

  // The run about this row: one this page started for it, or any run on it right now (a card's Fix all, the
  // nightly, another admin's press).
  const touch = runTouches(status?.run, check.id, item);
  const live = status?.run && (touch || (slot?.runId && status.run.id === slot.runId)) ? status.run : null;
  const repairAction = (slot?.action as HealthAction | undefined) ?? actions.find(isRepairAction);
  const record = slot?.runId ? rr.record(slot.runId) ?? recordFor(rr.runs, check.id, item) : recordFor(rr.runs, check.id, item);
  const repairState = rowState({
    slot, run: live, record, action: repairAction ?? 'fix_short',
    onStop: live && touch === 'target' ? () => { void rr.stop(slotKey); } : undefined,
  });
  // v0.49.1: a "Find other sources" run started from this row. It is a background run of minutes or hours, so it keeps
  // a key group and a status line of its own (below): the row's Test, Clear block and Turn off stay usable meanwhile,
  // where one busy key would disable every key of its group for the whole run.
  const findSlot = fr?.slots[slotKey];
  const findNow = findSlotState(findSlot, fr?.runOf(slotKey), () => { void fr?.stop(slotKey); });
  // v0.54.0: a Replace run started from this row, under a key of its own -- the Replace dialog shows the run its key
  // started, never the row's Find other sources -- with its own status line under the row.
  const replaceKey = `${slotKey}:replace`;
  const replaceNow = findSlotState(fr?.slots[replaceKey], fr?.runOf(replaceKey), () => { void fr?.stop(replaceKey); });
  // A review-first search that has ended, with matches of this row's waiting: the row says so with a key of its own that
  // opens them, where the status line alone ("1 series to review") led nowhere. Read from the newest run too, so the key
  // is still there after the page is reloaded.
  const [reviewing, setReviewing] = useState(false);
  const reviewRun = fr?.runOf(slotKey) ?? fr?.status?.run ?? null;
  const reviewIds = reviewIdsFor(reviewRun, item);
  const reviewKey = reviewRun && reviewIds.length > 0 && (
    <div data-health-review className="mt-1.5">
      <button type="button" className="btn-key btn-key-primary" data-health-action="review_matches"
        aria-label={`${tr('Review matches')}: ${itemTitle(item)}`} onClick={() => setReviewing(true)}>
        {tr('Review matches')}
      </button>
    </div>
  );
  // The newest of the two is the row's line.
  const useSync = !!sync && sync.state.kind !== 'idle' && (repairState.kind === 'idle' || sync.at >= (slot?.startedAt ?? live?.startedAt ?? record?.finishedAt ?? 0));
  const rowNow: ActionState = useSync ? sync!.state : repairState;
  const rowAction: HealthAction | undefined = useSync ? sync!.action : repairAction;

  // `step` is the status line's words while the request runs; its clock ticks beside them (a Test's says the
  // server's limit, testStep: one can take most of a minute).
  const act = (a: HealthAction, run: () => Promise<ActOutcome | null>, step = tr('Working…')) => {
    const at = Date.now();
    setSync({ action: a, at, state: { kind: 'working', startedAt: at, step } });
    void (async () => {
      let out: ActOutcome | null = null;
      let err: string | null = null;
      try { out = await run(); } catch (e) { err = msgOf(e, tr('Could not save that')); }
      // Nothing that could change a finding was done -- a merge with no pair, or Keep the source's numbers answered
      // with a plan to confirm first -- so there is nothing to check again, and the row goes back to its keys.
      if (!out && !err) { setSync(null); return; }
      // Health is asked again even after a failure -- the failure may be the finding having been dealt with
      // elsewhere -- and the row stays busy until it has ANSWERED (v0.48.3).
      setSync({ action: a, at, state: { kind: 'working', startedAt: at, step: tr('Checking the result…') } });
      await rr.recheck().catch(() => {});
      // And every page that draws the series it acted on -- its chapters, counts, Library badge, Home (lib/liveUpdates.ts).
      void applyChange(qc, item.seriesId ? { kind: 'chapters', seriesId: item.seriesId } : { kind: 'library' });
      if (err) { setSync({ action: a, at, state: { kind: 'failed', finishedAt: Date.now(), reason: err } }); toast(err, 'error'); return; }
      if (!out) { setSync(null); return; }
      // v0.53.0, Source health: Turn off and Ignore move a compact row into a fold that is closed, and this line goes with
      // it -- so it is said in a notice too, as a delete's and a merge's are.
      if (compact && out.ok !== false && (a === 'disable' || a === 'ignore' || a === 'unignore')) toast(out.text, 'success');
      setSync({ action: a, at, state: out.ok === false
        ? { kind: 'failed', finishedAt: Date.now(), reason: out.text }
        : { kind: 'done', finishedAt: Date.now(), tookMs: Date.now() - at, outcome: out.text, ...(out.partial ? { partial: true } : {}) } });
    })();
  };

  /**
   * A renumbering confirmed in its plan (#116): posted here rather than by the sheet, so this row's status line
   * carries it -- "Renaming…" and its clock, then what came of it (lib/numbering.ts numberingOutcome), then Health
   * again. A refusal is said as what it is: a download into the folder, a file already at a target name.
   */
  const renumber = async (mode: RenumberMode): Promise<ActOutcome> => {
    let out: ActOutcome;
    try {
      out = numberingOutcome(await api<NumberingAnswer>(`/api/admin/series/${encodeURIComponent(item.seriesId || '')}/numbering`, { json: { mode, confirm: true } }));
    } catch (e) {
      return { text: refusalText(e, tr('Could not do that')), ok: false };
    }
    // Applied, the finding is gone when Health answers, and its row with this line: said in a notice too.
    if (out.ok !== false && !out.partial) toast(out.text, 'success');
    return out;
  };

  const doDelete = async (): Promise<{ text: string; ok?: boolean } | null> => {
    setAsking(null);
    // `undoable` (2026-12-14, bff lib/handUndo.ts): the files are set aside for two weeks, and the notice offers Undo.
    const res = await api<{ applied: number; skipped: { id: string; reason: string }[]; undo?: HandUndo }>(
      `/api/admin/series/${encodeURIComponent(item.seriesId || '')}/chapters/delete`,
      { method: 'POST', json: { bookIds, undoable: true } },
    );
    // One line per reason present, and `bookmarked` LEADS: on this page the rows are chapters whose number is
    // impossible, and the one skip the admin can act on is a reader's bookmark inside one.
    const count = (reason: string) => res.skipped.filter((x) => x.reason === reason).length;
    const bookmarked = count('bookmarked');
    const notOwned = count('not_owned');
    const other = res.skipped.length - bookmarked - notOwned;
    const lines = [
      { n: bookmarked, text: skippedBookmarkedText(bookmarked) },
      { n: notOwned, text: skippedNotOursText(notOwned) },
      { n: other, text: other === 1 ? tr('1 chapter could not be deleted') : tr('{n} chapters could not be deleted', { n: other }) },
    ].filter((l) => l.n > 0);
    // ⚠️ A delete that deleted nothing is not a success: a green "0 deleted" over unchanged rows is what a
    // refused delete used to look like, and the reason is what the admin needs in front of them.
    if (res.applied === 0 && lines.length) return { text: lines.map((l) => l.text).join(' · '), ok: false };
    // The row goes when Health answers again, taking its status line with it: the count is said in a notice too.
    undoNotice(deletedText(res.applied), handUndoOf(res));
    return { text: [deletedText(res.applied), ...lines.map((l) => l.text)].join(' · ') };
  };

  /**
   * Ignore this version of the row's chapter (bff lib/versionBlocks.ts): its file set aside with Undo, and that source's
   * version blocked until the source publishes another. A refusal (a bookmark, a file not ours) is said on the row.
   */
  const doIgnoreVersion = async (): Promise<ActOutcome> => {
    setAsking(null);
    try {
      const r = await api<{ ok: boolean; undo?: HandUndo }>(`/api/admin/series/${encodeURIComponent(item.seriesId || '')}/chapters/ignore-version`,
        { method: 'POST', json: { bookId: item.bookId } });
      const text = tr('Version ignored — it will not be downloaded again until its source publishes a different one');
      undoNotice(text, handUndoOf(r));
      return { text };
    } catch (e) {
      return { text: msgOf(e, tr('Could not ignore this version')), ok: false };
    }
  };

  /**
   * Keep one of each for the row's series: the route pairs its chapters held twice afresh and keeps one copy of each.
   * The row goes when Health answers, taking this line with it: said in a notice too. Nothing removed while a bookmark
   * kept a pair is not a success.
   */
  const doKeepOne = async (): Promise<ActOutcome> => {
    setAsking(null);
    const r = await api<KeepOnceAnswer>(`/api/admin/series/${encodeURIComponent(item.seriesId || '')}/chapters/keep-once`, { method: 'POST', json: { undoable: true } });
    const text = keptOnceText(r);
    if (r.removed > 0) undoNotice(text, handUndoOf(r));
    return r.removed > 0 || !r.left?.bookmarked ? { text } : { text, ok: false };
  };

  const doMerge = async (): Promise<{ text: string } | null> => {
    setAsking(null);
    const ids = item.seriesIds || [];
    if (ids.length !== 2) return null;
    const keep = keepFirst ? ids[0] : ids[1];
    const gone = keepFirst ? ids[1] : ids[0];
    const r = await api<MergeAnswer>(`/api/admin/series/${encodeURIComponent(gone)}/merge`, { method: 'POST', json: { into: keep, undoable: true } });
    const text = (r.moved === 1 ? tr('Merged — one chapter moved') : tr('Merged — {n} chapters moved', { n: r.moved }))
      + mergeExtras(r.duplicates, r.keptBoth);
    // The pair leaves the page when Health answers, so this is said in a notice as well as on the row -- with Undo.
    undoNotice(text, handUndoOf(r));
    return { text };
  };

  /**
   * Link the pair as language editions of one work (v0.52.0, #72): the duplicates row of a work in two languages. Both
   * stay series of their own; the pair leaves the page when Health answers, so this is said in a notice too.
   */
  const doLink = async (): Promise<{ text: string } | null> => {
    setAsking(null);
    const ids = item.seriesIds || [];
    if (ids.length !== 2) return null;
    await api(`/api/admin/series/${encodeURIComponent(ids[1])}/editions`, { method: 'POST', json: { with: ids[0] } });
    const text = tr('Linked as editions of one work');
    toast(text, 'success');
    return { text };
  };

  // A frozen series hidden from the library (the series page's Remove from library): files and progress stay.
  const doRemove = async (): Promise<{ text: string }> => {
    setAsking(null);
    await api(`/api/admin/series/${encodeURIComponent(item.seriesId || '')}`, { method: 'DELETE' });
    void applyChange(qc, { kind: 'library', seriesIds: item.seriesId ? [item.seriesId] : undefined }, { kind: 'health' });
    const text = tr('Removed from the library');
    toast(text, 'success');
    return { text };
  };

  const doDisable = async (): Promise<{ text: string }> => {
    setAsking(null);
    await disableSource(item.sourceId || '');
    return { text: tr('That source is switched off') };
  };

  const ctx: CopyCtx = { limits: status?.limits, check };
  const blocked = rr.blocked;
  const busyHere = rowNow.kind === 'starting' || rowNow.kind === 'working';

  const spec = (a: HealthAction): ActionSpec | null => {
    const copy = actionCopy(a, check);
    if (!copy) return null;
    const mine = rowAction === a ? rowNow : IDLE;
    const base = { id: a, what: copy.what(ctx), state: mine, buttonProps: { 'data-health-action': a } as ActionSpec['buttonProps'] };
    // A repair key waits while a sweep or ANOTHER repair runs, and says why (healthCopy.ts repairGate).
    const gate = isRepairAction(a) ? repairGate(blocked, status?.run, busyHere && rowAction === a) : {};
    switch (a) {
      case 'fix_short':
        return { ...base, ...gate, label: tr('Fix'), onRun: () => { const b = itemBody(a, item); if (b) void rr.start(slotKey, a, b); } };
      case 'fill':
        return { ...base, ...gate, label: tr('Fill now'), onRun: () => { const b = itemBody(a, item); if (b) void rr.start(slotKey, a, b); } };
      case 'retry':
        return { ...base, ...gate, label: tr('Retry now'), onRun: () => { const b = itemBody(a, item); if (b) void rr.start(slotKey, a, b); } };
      case 'confirm_short':
        return {
          ...base, label: confirmed ? tr('Not fine') : tr('It’s fine'),
          onRun: () => act(a, async () => {
            await api(`/api/admin/books/${encodeURIComponent(item.bookId || '')}/confirm-short`, { method: 'POST', json: { confirmed: !confirmed } });
            return { text: confirmed ? tr('Back on the list — the next repair will look for a longer copy') : tr('Marked as fine — the repair will leave it alone') };
          }),
        };
      case 'delete':
        return { ...base, danger: true, label: bookIds.length === 1 ? tr('Delete chapter') : tr('Delete chapters'), onRun: () => setAsking('delete') };
      case 'keep_one':
        return { ...base, danger: true, label: tr('Keep one of each'), onRun: () => setAsking('keep_one') };
      // 2026-12-16 (bff lib/versionBlocks.ts): the series page's Ignore this version, for a short chapter.
      case 'ignore_version':
        return { ...base, danger: true, label: tr('Ignore this version'), onRun: () => setAsking('ignore_version') };
      // v0.72.0, Chapter files: the series page's Fetch again for the files the row names, which are only ones Uchiyomi
      // downloaded itself (bff lib/healthFiles.ts). The route keeps each old file until its new copy lands, so there is
      // nothing to confirm. The chapters leave the card while they download -- the route marks them -- and the row goes
      // when Health answers again, taking this line with it: said in a notice too.
      case 'refetch':
        return {
          ...base, primary: true, label: tr('Fetch again'),
          onRun: () => act(a, async () => {
            const r = await api<{ total: number; skipped?: Array<{ id: string; reason: string }> }>(
              `/api/admin/series/${encodeURIComponent(item.seriesId || '')}/chapters/refetch`, { method: 'POST', json: { bookIds } });
            void kickDownloads(qc);
            const skipped = r.skipped?.length ?? 0;
            const text = fetchingToast(r.total) + (skipped ? ` · ${skipped === 1 ? tr('1 skipped') : tr('{n} skipped', { n: skipped })}` : '');
            toast(text, 'info');
            return { text, ...(skipped ? { partial: true } : {}) };
          }, tr('Starting…')),
        };
      case 'test':
        return {
          ...base, label: tr('Test'),
          onRun: () => act(a, async () => {
            const r = await api<TestAnswer>(
              `/api/admin/sources/${encodeURIComponent(item.sourceId || '')}/test`, { method: 'POST' });
            return sourceTestOutcome(r, item.evidence);
          }, testStep(check.testMs)),
        };
      case 'unblock':
        return {
          ...base, label: tr('Clear block'),
          onRun: () => act(a, async () => {
            await api(`/api/admin/sources/${encodeURIComponent(item.sourceId || '')}/unblock`, { method: 'POST' });
            return { text: tr('Block cleared') };
          }),
        };
      case 'disable':
        return { ...base, danger: true, label: tr('Turn off'), onRun: () => setAsking('disable') };
      case 'merge':
        return { ...base, label: tr('Merge'), onRun: () => setAsking('merge') };
      case 'remove_series':
        return { ...base, danger: true, label: tr('Remove from library'), onRun: () => setAsking('remove') };
      case 'link_editions':
        return { ...base, primary: true, label: tr('Link as editions'), onRun: () => setAsking('link') };
      // Gaps: the missing numbers accepted as how the series is. The series' own hide route, so it is audited and reversible from
      // the series page (More → Show hidden chapters); the row leaves the card when Health answers again.
      case 'accept_gap':
        return {
          ...base, label: tr('Accept this gap'),
          onRun: () => act(a, async () => {
            await api(`/api/admin/series/${encodeURIComponent(item.seriesId || '')}/chapters/hide`, { method: 'POST', json: { numbers: item.numbers ?? [] } });
            return { text: tr('Accepted: those chapters will not be fetched or counted') };
          }),
        };
      case 'enable':
        return {
          ...base, label: tr('Turn on'),
          onRun: () => act(a, async () => {
            await api(`/api/admin/sources/${encodeURIComponent(item.sourceId || '')}/enable`, { method: 'POST' });
            return { text: tr('That source is switched on') };
          }),
        };
      case 'remind':
        return {
          ...base, label: tr('Remind them'),
          onRun: () => act(a, async () => {
            const [provider, userId] = (item.key || '').split(':');
            const r = await api<{ sent: boolean; username: string }>('/api/admin/trackers/remind', { method: 'POST', json: { provider, userId } });
            return r.sent ? { text: tr('Reminded {name}', { name: r.username }) } : { text: tr('{name} has no device that can be notified; ask them directly', { name: r.username }), ok: false };
          }),
        };
      case 'disconnect':
        return { ...base, danger: true, label: tr('Disconnect'), onRun: () => setAsking('disconnect') };
      case 'ignore':
        return { ...base, label: tr('Ignore'), onRun: () => act(a, async () => ({ text: await postIgnore(check.id, item, true) })) };
      case 'unignore':
        return { ...base, label: tr('Stop ignoring'), onRun: () => act(a, async () => ({ text: await postIgnore(check.id, item, false) })) };
      // #72: the Extension engine row. The same route as the Extensions tab's Connect; a refusal (no helper of
      // Uchiyomi's own, an engine too old to have the setting, no answer) is a 4xx/5xx with its message, which
      // act() puts on the row. The Extensions tab reads the engine's state again too.
      case 'engine_solver':
        return {
          ...base, primary: true, label: tr('Connect'),
          onRun: () => act(a, async () => {
            await api('/api/admin/extensions/solver', { method: 'POST', json: {} });
            void qc.invalidateQueries({ queryKey: ['ext-status'] });
            const text = tr('Connected: the extension engine now uses Uchiyomi’s Cloudflare helper.');
            // A connected engine is no finding: the row goes when Health answers again, taking this line with it
            // before anyone could read it. Said in a notice too, as a delete's and a merge's are.
            toast(text, 'success');
            return { text };
          }),
        };
      // v0.49.1: every visible series whose main source is this row's source (a failing source, or a series that can no
      // longer update because of its source), in ONE background run. The key carries the run's own state -- working with
      // its Stop, then what it did -- and waits, saying why, while another run goes (one at a time, server-wide). Its
      // label says how many series that is, "Find other sources (189 series)": the count was in its title alone.
      // v0.51.0: the press asks first how it should follow what it finds -- automatically, or after a review.
      case 'find_sources':
        return {
          ...base, ...findGate(fr?.status, findNow.kind === 'working' || findNow.kind === 'starting'),
          state: findNow,
          // v0.56.0: a frozen series' key searches for THIS series alone, whatever its source.
          ...(item.findScope === 'series'
            ? { what: tr('Searches the other sources for this series only, and follows the one whose title and chapter numbers match.'), label: tr('Find other source') }
            : { what: copy.what({ ...ctx, n: item.findSeries }), label: copy.label({ ...ctx, n: item.findSeries }) }),
          onRun: () => setAsking('find'),
        };
      // v0.54.0: every series whose main source is this row's source -- off or failing -- moved to a working source in ONE
      // Replace run. The press opens the Replace dialog, which says the numbers first and becomes the run once started;
      // the run is followed under this row's find slot, so the row's status line says what it is doing too. The one
      // filled key of the row, as it is on Admin → Sources.
      case 'replace_source':
        return { ...base, primary: true, label: tr('Replace'), onRun: () => setAsking('replace') };
      // v0.55.0: a series frozen because its source is over the extension engine's source limit -- Replace was the wrong
      // fix there, since the source works and is only not loaded. Admin → Sources, on that source, where one nothing uses
      // can be switched off to make room. A whole page load: the console reads its tab from the address once.
      case 'free_slot':
        return { ...base, primary: true, label: tr('Free a slot'), onRun: () => { window.location.assign(freeSlotHref(item)); } };
      // #116, the chapter numbering check. Review opens the plan of whatever waits -- the route picks the change --
      // and its Confirm is this row's press (`renumber` above), so nothing is renamed before the admin has seen
      // which file becomes which chapter.
      case 'renumber':
        return { ...base, primary: true, label: tr('Review renumbering'), onRun: () => setPlan({ action: a, mode: 'next' }) };
      // On a proposal, keeping the source's numbers renames nothing and answers at once. On a series already
      // numbered by posting order it is the way back, which renames: the route answers with that plan instead
      // (`needs_confirm`), and the plan opens for its Confirm.
      case 'keep_numbers':
        return {
          ...base, label: tr('Keep the source’s numbers'),
          onRun: () => act(a, async () => {
            const r = await api<NumberingAnswer>(`/api/admin/series/${encodeURIComponent(item.seriesId || '')}/numbering`, { json: { mode: 'source' } });
            if (r.state === 'needs_confirm') { setPlan({ action: a, mode: 'source' }); return null; }
            if (r.state !== 'unchanged') return numberingOutcome(r);
            // The proposal is dropped, and its row with it when Health answers: said in a notice too.
            const text = tr('Kept the source’s numbers');
            toast(text, 'success');
            return { text };
          }),
        };
      default:
        return null;
    }
  };
  // Every row carries the same few keys, so each is named for its finding too: "Test: Mangadex", not "Test" nine times
  // down the page. The visible words stay at the start of the name (WCAG 2.5.3), and Stop names itself the same way.
  const rowName = itemTitle(item);
  const all = actions.map(spec).filter((s): s is ActionSpec => !!s).map((sp) => {
    const shown = actionButton(sp.state ?? IDLE, sp.runLabel ?? sp.label);
    return { ...sp, buttonProps: { ...sp.buttonProps, 'aria-label': `${shown.stop ? shown.label : (sp.runLabel ?? sp.label)}: ${rowName}` } as ActionSpec['buttonProps'] };
  });
  const specs = all.filter((s) => s.id !== 'find_sources');
  const finds = all.filter((s) => s.id === 'find_sources');
  // The stored outcome, unless the status line under the keys already says the same thing ("Every source has
  // the same short copy" twice, one above the other, read as two findings).
  const stored = outcomeLine(item.outcome);
  const outcome = rowNow.kind === 'done' && stored.includes(rowNow.outcome) ? '' : stored;
  // A caveat says what a key will not be able to do, in amber -- except the slow archive's, which says the gaps are
  // on their way and nothing is wrong (healthCopy.ts caveatTone).
  const caveats = (item.caveats ?? []).filter((c) => actions.includes(c.action))
    .map((c) => ({ text: caveatLine(c), tone: caveatTone(c) })).filter((c) => c.text);

  // The plan a numbering key opens and every confirmation, wherever the row draws its keys.
  const dialogs = (
    <>
      {/* #116: the plan a numbering key opened (on <body>, itself). Its Confirm is this row's press. */}
      {plan && item.seriesId && (
        <NumberingSheet seriesId={item.seriesId} mode={plan.mode} onClose={() => setPlan(null)}
          onConfirm={(mode) => act(plan.action, () => renumber(mode), tr('Renaming…'))} />
      )}

      {/* The confirmations on <body>: a Health card is a `.card`, whose backdrop blur made it the dialog's containing
          block -- only the card dimmed, and its overflow-hidden cut the dialog off (ui.tsx OnBody). */}
      {asking === 'delete' && (
        <OnBody>
          <ConfirmDialog
            title={bookIds.length === 1 ? tr('Delete this chapter’s file?') : tr('Delete these chapters’ files?')}
            confirmLabel={bookIds.length === 1 ? tr('Delete chapter') : tr('Delete chapters')}
            danger
            body={
              <>
                <p>
                  {check.id === 'outliers'
                    ? tr('A chapter whose number cannot be right is almost always one the source mis-listed. Deleting removes the file; the chapter stays listed and everyone keeps their reading history.')
                    : tr('Deleting removes the file. The chapter stays listed and everyone keeps their reading history.')}
                </p>
                <p className="mt-2">{tr('A chapter somebody has bookmarked is skipped, and so is anything in a library you built by hand. The files are kept aside for two weeks: Undo is offered right after, and in Recent repairs.')}</p>
              </>
            }
            onConfirm={() => act('delete', doDelete)}
            onClose={() => setAsking(null)}
          />
        </OnBody>
      )}

      {asking === 'ignore_version' && (
        <OnBody>
          <ConfirmDialog
            title={tr('Ignore this version of chapter {number}?', { number: item.number ?? '' })}
            confirmLabel={tr('Ignore this version')}
            danger
            body={<p>{ACTION_COPY.ignore_version.what(ctx)}</p>}
            onConfirm={() => act('ignore_version', doIgnoreVersion)}
            onClose={() => setAsking(null)}
          />
        </OnBody>
      )}

      {asking === 'keep_one' && (
        <OnBody>
          <ConfirmDialog
            title={tr('Keep one of each in this series?')}
            confirmLabel={tr('Keep one of each')}
            danger
            body={<p>{ACTION_COPY.keep_one.what(ctx)}</p>}
            onConfirm={() => act('keep_one', doKeepOne)}
            onClose={() => setAsking(null)}
          />
        </OnBody>
      )}

      {asking === 'find' && (
        <FindStartDialog onClose={() => setAsking(null)} single={item.findScope === 'series'}
          onHand={item.findScope === 'series' && item.seriesId ? () => setAsking('hand') : item.sourceId ? () => setAsking('pick') : undefined}
          onStart={(review) => { setAsking(null); const scope = findScopeOf(item); if (scope) void fr?.start(slotKey, { ...scope, ...(review ? { review } : {}) }); }} />
      )}

      {reviewing && reviewRun && reviewIds.length > 0 && (
        <RunReviewSheet runId={reviewRun.id} ids={reviewIds} onClose={() => setReviewing(false)} />
      )}

      {asking === 'hand' && item.seriesId && (
        <ManualMatch seriesId={item.seriesId} title={itemTitle(item)} onClose={() => setAsking(null)}
          onDone={() => { setAsking(null); void rr.recheck().catch(() => {}); }} />
      )}
      {/* A source row covers many series: pick the one to search for by hand, then the same search-and-attach sheet. */}
      {asking === 'pick' && item.sourceId && (
        <PickSeriesSheet sourceId={item.sourceId} sourceName={itemTitle(item)} onClose={() => setAsking(null)}
          onPick={(s) => { setHandSeries(s); setAsking('hand-picked'); }} />
      )}
      {asking === 'hand-picked' && handSeries && (
        <ManualMatch seriesId={handSeries.id} title={handSeries.title} onClose={() => setAsking(null)}
          onDone={() => { setAsking(null); void rr.recheck().catch(() => {}); }} />
      )}

      {asking === 'remove' && (
        <OnBody>
          <ConfirmDialog
            title={tr('Remove from library?')}
            confirmLabel={tr('Remove')}
            danger
            body={
              <>
                <p><strong className="text-fog-100">{tr('No files are deleted.')}</strong></p>
                <p className="mt-2">{tr('Everyone’s reading progress, history, favourites and ratings are kept, so Admin → Library can put it back at any time.')}</p>
              </>
            }
            onConfirm={() => act('remove_series', doRemove)}
            onClose={() => setAsking(null)}
          />
        </OnBody>
      )}

      {/* On <body>: a Health card is a `.card`, whose backdrop blur would make it the sheet's containing block. A source
          row is titled with the source's name; a frozen series' row is the series', and the dialog finds the source's. */}
      {asking === 'replace' && item.sourceId && (
        <OnBody>
          <ReplaceDialog sourceId={item.sourceId} name={check.id === 'sources' ? itemTitle(item) : undefined} fr={fr} slot={replaceKey}
            onClose={() => setAsking(null)} />
        </OnBody>
      )}

      {asking === 'disconnect' && (
        <OnBody>
          <ConfirmDialog
            title={tr('Disconnect this tracker?')}
            confirmLabel={tr('Disconnect')}
            danger
            body={<p>{tr('Their reading progress here is untouched. They will need to connect again under Profile → Connections.')}</p>}
            onConfirm={() => act('disconnect', async () => {
              setAsking(null);
              const [provider, userId] = (item.key || '').split(':');
              await api('/api/admin/trackers/disconnect', { method: 'POST', json: { provider, userId } });
              return { text: tr('Disconnected') };
            })}
            onClose={() => setAsking(null)}
          />
        </OnBody>
      )}

      {asking === 'disable' && (
        <OnBody>
          <ConfirmDialog
            title={tr('Turn this source off?')}
            confirmLabel={tr('Turn off')}
            danger
            // True since v0.54.0, when a switched-off source stopped being asked by the sweep too.
            body={<p>{tr('Nothing is deleted. Series that follow it stop getting new chapters from it until you turn it back on in Admin → Sources.')}</p>}
            onConfirm={() => act('disable', doDisable)}
            onClose={() => setAsking(null)}
          />
        </OnBody>
      )}

      {asking === 'link' && (item.seriesIds || []).length === 2 && (
        <OnBody>
          <ConfirmDialog
            title={tr('Link these two as editions?')}
            confirmLabel={tr('Link as editions')}
            body={
              <>
                <p>{tr('Each keeps its own chapters, sources and reading progress. The Library shows one card for the work, and the series page switches between them.')}</p>
                <ul className="mt-3 space-y-2">
                  {(item.titles || []).map((t, i) => (
                    <li key={i} className="flex min-w-0 items-center gap-2 rounded-lg border border-ink-700 px-3 py-2 text-sm">
                      <span dir="auto" className="min-w-0 truncate text-fog-100">{t}</span>
                      {item.langs?.[i] && <span className="shrink-0 text-xs text-fog-500">{languageName(item.langs[i])}</span>}
                    </li>
                  ))}
                </ul>
              </>
            }
            onConfirm={() => act('link_editions', doLink)}
            onClose={() => setAsking(null)}
          />
        </OnBody>
      )}

      {asking === 'merge' && (item.seriesIds || []).length === 2 && (
        <OnBody>
          <ConfirmDialog
            title={tr('Merge these two?')}
            confirmLabel={tr('Merge')}
            body={
              <>
                <p>{tr('Progress, bookmarks, ratings and tracker links move to the kept copy. Undo is offered right after, and in Recent repairs for two weeks.')}</p>
                <p className="mt-2">{tr('A chapter both have is kept once: the other copy is removed and its file deleted, or set aside if Uchiyomi may not delete it. Reading progress moves to the copy that stays, and a copy somebody bookmarked is kept.')}</p>
                {/* v0.57.0: each copy's chapters and main source under its title, Recommended on the server's choice. The
                    choice stays the admin's: the radio starts on it and can be moved. */}
                <div role="radiogroup" aria-label={tr('Merge these two?')} className="mt-3 space-y-2">
                  {(item.titles || []).map((t, i) => (
                    <label key={i} className="flex cursor-pointer items-start gap-2 rounded-lg border border-ink-700 px-3 py-2 text-sm">
                      <input type="radio" name="merge-keep" className="mt-1 shrink-0" checked={keepFirst === (i === 0)} onChange={() => setKeepFirst(i === 0)} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{keepBefore}<strong className="text-fog-100">{t}</strong>{keepAfter}</span>
                        <CopyFacts item={item} index={i} />
                      </span>
                    </label>
                  ))}
                </div>
              </>
            }
            onConfirm={() => act('merge', doMerge)}
            onClose={() => setAsking(null)}
          />
        </OnBody>
      )}
    </>
  );

  // v0.53.0, Source health: the same keys, one shown and the rest in a ⋯ menu. An item there runs exactly what its key
  // would -- the same press, the same state line under the row, the same confirmation -- and is disabled as the key
  // would be: while another key of its group works (a running Find other sources keeps its own group), or Stop while
  // that run goes.
  const main = compact?.primary ? specs.find((sp) => sp.id === compact.primary) ?? null : null;
  const specsBusy = specs.some((sp) => isBusy(sp.state));
  const findBusy = finds.some((sp) => isBusy(sp.state));
  const menu = useContextMenu(() => all
    // A running search shows its Stop as a key beside the row's own, so it is not in the menu twice.
    .filter((sp) => sp !== main && !(findBusy && sp.id === 'find_sources'))
    .map((sp): MenuItem => {
      const st = sp.state ?? IDLE;
      const btn = actionButton(st, sp.runLabel ?? sp.label);
      const groupBusy = sp.id === 'find_sources' ? findBusy : specsBusy;
      return {
        label: btn.stop ? btn.label : (sp.runLabel ?? sp.label),
        hook: sp.id,
        danger: sp.danger,
        divider: sp.id === 'ignore' || sp.id === 'unignore',
        disabled: !!sp.disabled || (st.kind === 'working' && !!st.stopping) || (groupBusy && !btn.stop),
        onSelect: () => { if (btn.stop && st.kind === 'working') st.onStop?.(); else sp.onRun?.(); },
      };
    }).concat([{
      label: rc.busy ? tr('Checking…') : tr('Recheck'), hook: 'recheck', divider: true, disabled: rc.busy,
      onSelect: () => { void rc.run(); },
    } as MenuItem]), { label: compact?.name ?? '' });

  if (compact) {
    // The name, the key and the ⋯ share the first line, and the row's line runs under them: on a phone across the
    // row's whole width, so neither the key nor a long name squeezes it; from `sm` under the name alone, the tile, the
    // key and the ⋯ centred beside the two lines. ⚠️ Start and end lines only, never `sm:col-span-*` / `sm:row-span-*`:
    // a span utility is the `grid-column` shorthand, which resets the start, and every cell fell back to auto-placement.
    return (
      <div data-health-item={rowKey} data-repair-state={rowNow.kind} {...compact.hooks} {...menu.bind}
        className="grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-x-3 px-4 py-2.5">
        <div className="col-start-1 row-start-1 sm:row-end-3">{compact.lead}</div>
        <div className="col-start-2 row-start-1 min-w-0">{children}</div>
        <div className="col-start-2 col-end-5 row-start-2 min-w-0 sm:col-end-3">{compact.line}</div>
        {(main || findBusy) && (
          <div className="col-start-3 row-start-1 flex items-center gap-1.5 sm:row-end-3">
            {main && (
              <ActionKeys actions={[{
                ...main,
                disabled: main.disabled || (specsBusy && !isBusy(main.state)),
                buttonProps: { ...main.buttonProps, 'data-health-primary': '' } as ActionSpec['buttonProps'],
              }]} />
            )}
            {findBusy && <ActionKeys actions={finds} />}
          </div>
        )}
        <button type="button" data-health-more onClick={(e) => menu.openFrom(e.currentTarget)}
          aria-haspopup="menu" aria-expanded={menu.open} aria-label={`${tr('More')}: ${compact.name}`}
          className="btn-key col-start-4 row-start-1 w-8 pointer-coarse:w-10 px-0 text-fog-400 sm:row-end-3">
          <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
        </button>
        <div className="col-start-2 col-end-5 row-start-3 min-w-0">
          {outcome && <p data-health-outcome className="mt-1 text-xs leading-relaxed text-fog-300">{outcome}</p>}
          {caveats.map((c) => (
            <p key={c.text} data-health-caveat={c.tone} className={`mt-1 text-xs leading-relaxed ${c.tone === 'calm' ? 'text-fog-300' : 'text-amber-300'}`}>{c.text}</p>
          ))}
          {rc.note && <p data-health-recheck-note={rc.note.kind} role="status" className={`mt-1 text-xs leading-relaxed ${rc.note.kind === 'failed' ? 'text-amber-300' : 'text-fog-300'}`}>{rc.note.text}</p>}
          <ActionStatus state={rowNow} />
          {finds.length > 0 && <ActionStatus state={findNow} />}
          {reviewKey}
          {actions.includes('replace_source') && <ActionStatus state={replaceNow} />}
          {compact.details && (
            <div data-health-details>
              <Disclosure label={tr('Details')}>{compact.details}</Disclosure>
            </div>
          )}
        </div>
        {menu.element}
        {dialogs}
      </div>
    );
  }

  return (
    <div data-health-item={rowKey} data-repair-state={rowNow.kind} className={`px-4 py-2.5 ${item.info ? 'opacity-60' : ''}`}>
      <div className="flex min-w-0 items-start gap-3">
        <div className="min-w-0 flex-1">{children}</div>
        {links && <div className="flex shrink-0 flex-col items-end gap-1 pt-0.5">{links}</div>}
      </div>
      {outcome && <p data-health-outcome className="mt-1 text-xs leading-relaxed text-fog-300">{outcome}</p>}
      {caveats.map((c) => (
        <p key={c.text} data-health-caveat={c.tone} className={`mt-1 text-xs leading-relaxed ${c.tone === 'calm' ? 'text-fog-300' : 'text-amber-300'}`}>{c.text}</p>
      ))}
      <FailedChapters item={item} onChanged={() => { void rr.recheck().catch(() => {}); }} />
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {specs.length > 0 && <ActionKeys actions={specs} />}
        {finds.length > 0 && <ActionKeys actions={finds} />}
        <button type="button" data-health-recheck onClick={() => { void rc.run(); }} disabled={rc.busy} aria-busy={rc.busy}
          aria-label={`${tr('Recheck')}: ${item.title}`} className="btn-key text-fog-300">
          {rc.busy ? tr('Checking…') : tr('Recheck')}
        </button>
      </div>
      {rc.note && <p data-health-recheck-note={rc.note.kind} role="status" className={`mt-1 text-xs leading-relaxed ${rc.note.kind === 'failed' ? 'text-amber-300' : 'text-fog-300'}`}>{rc.note.text}</p>}
      <ActionStatus state={rowNow} />
      {finds.length > 0 && <ActionStatus state={findNow} />}
          {reviewKey}
      {actions.includes('replace_source') && <ActionStatus state={replaceNow} />}

      {dialogs}
    </div>
  );
}

/**
 * Chapters that would not download, one line each under their source's row (bff lib/health.ts FailedChapter). A chapter only
 * WAITING for its first try at the series' current source says so in words, so it is not read as a failure; one that has been
 * tried says why it failed and how often. Skip hides the number for everyone -- never fetched again, nothing deleted, and the
 * series page's More → Show hidden chapters brings it back -- which also takes it off this list and out of the gap check.
 */
function FailedChapters({ item, onChanged }: { item: HealthItem; onChanged: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const rows = item.failed ?? [];
  if (!rows.length) return null;
  const skip = async (seriesId: string, number: number) => {
    const key = `${seriesId}:${number}`;
    setBusy(key);
    try {
      await api(`/api/admin/series/${encodeURIComponent(seriesId)}/chapters/hide`, { method: 'POST', json: { numbers: [number] } });
      toast(tr('Chapter {n} will not be fetched again', { n: number }), 'success');
      onChanged();
    } catch (e: any) {
      toast(e?.message || tr('Could not skip that chapter'), 'error');
    }
    setBusy(null);
  };
  // Every source the series follows is asked, in turn, and the best copy is kept even when it has pages missing.
  const fetchNow = async (seriesId: string, number: number) => {
    const key = `${seriesId}:${number}`;
    setBusy(key);
    try {
      await api(`/api/admin/series/${encodeURIComponent(seriesId)}/chapters/fetch-missing`, { method: 'POST', json: { numbers: [number] } });
      void kickDownloads(qc);
      toast(tr('Fetching chapter {n}: the download shows under Library → Downloads', { n: number }), 'info');
      onChanged();
    } catch (e: any) {
      let msg = e?.message || tr('Could not start that fetch');
      try { const b = JSON.parse(e?.body || '{}'); if (b.message) msg = b.message; } catch {}
      toast(msg, 'error');
    }
    setBusy(null);
  };
  return (
    <ul data-health-failed className="mt-2 space-y-1.5">
      {rows.map((c) => (
        <li key={`${c.seriesId}:${c.number}`} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-relaxed text-fog-300">
          <a href={seriesHref(c.seriesId, c.number)} dir="auto" className="min-w-0 truncate text-fog-100 hover:underline">{c.title}</a>
          <span className="shrink-0 tabular-nums">{tr('Ch. {n}', { n: c.number })}</span>
          <span className={c.waiting ? 'text-fog-400' : 'text-amber-300'}>
            {c.waiting
              ? tr('waiting for its first try here, it will be tried by itself')
              : `${c.reason ?? c.status}${c.attempts > 0 ? ` · ${tr('Tries: {n}', { n: c.attempts })}` : ''}`}
          </span>
          <button type="button" data-health-fetch disabled={busy === `${c.seriesId}:${c.number}`} onClick={() => void fetchNow(c.seriesId, c.number)}
            title={tr('Try again now from every source this series follows, and keep the best copy if none has it whole.')}
            aria-label={`${tr('Fetch now')}: ${c.title} ${tr('Ch. {n}', { n: c.number })}`} className="btn-key ms-auto text-xs">{tr('Fetch now')}</button>
          <button type="button" data-health-skip disabled={busy === `${c.seriesId}:${c.number}`} onClick={() => void skip(c.seriesId, c.number)}
            title={tr('Never fetch this chapter. Nothing is deleted, and the series page can show it again.')}
            aria-label={`${tr('Skip')}: ${c.title} ${tr('Ch. {n}', { n: c.number })}`} className="btn-key ms-auto text-xs">{tr('Skip')}</button>
        </li>
      ))}
    </ul>
  );
}

/** Checks whose findings a scan can clear, which get a "Scan the library now" row. */
const SCAN_CHECKS = ['library-scan', 'downloads-missing'];

/** Whether a check has anything for its card body to offer beyond its findings: the page's expandable rule. */
export function hasCardActions(check: HealthCheck): boolean {
  const step = CARD_STEP[check.id];
  return (!!step && stepFindings(check, step).length > 0) || SCAN_CHECKS.includes(check.id) || solverDown(check)
    || (check.id === 'duplicates' && check.items.some((it) => !it.info && (it.seriesIds || []).length === 2 && !!it.actions?.includes('merge')))
    || laterCopies(check).length > 0
    || heldTwiceRows(check).length > 0;
}

/**
 * v0.50.0, The same chapter saved twice: the rows whose later files the card's Fix all deletes -- every row that names
 * later files and that nobody chose to ignore.
 */
const laterCopies = (check: HealthCheck): HealthItem[] =>
  check.id === 'saved-twice' ? check.items.filter((it) => !it.ignored && !!it.seriesId && (it.bookIds?.length ?? 0) > 0 && !!it.actions?.includes('delete')) : [];

/**
 * The same chapter saved twice, the rows of a series holding two files of one chapter: what the card's Keep one of each
 * everywhere runs, row by row -- every one offering it that nobody chose to ignore. Never through Delete: those copies
 * leave the list, as a merge's do (bff lib/heldTwice.ts).
 */
const heldTwiceRows = (check: HealthCheck): HealthItem[] =>
  check.id === 'saved-twice' ? check.items.filter((it) => !it.ignored && !it.info && !!it.seriesId && !!it.actions?.includes('keep_one')) : [];

/**
 * A card's body opens with this: one legend row per kind of action its findings carry (what, how, usually how
 * long), then the card-wide actions as full rows with their own status -- Fix all (the card's one repair
 * step), Reset the solver, Merge all, Scan the library now.
 */
export function HealthCardActions({ check, className = 'border-b border-ink-800/70 px-4 pt-2' }: {
  check: HealthCheck;
  /** Where it sits: above a card's rows by default; Source health opens it at the card's foot (v0.53.0). */
  className?: string;
}) {
  const toast = useToast();
  const undoNotice = useUndoNotice();
  const rr = useRepairRun();
  const { status, slots } = rr;
  const [asking, setAsking] = useState(false);
  const [merge, setMerge] = useState<ActionState>(IDLE);
  const [scan, setScan] = useState<ActionState>(IDLE);
  const [purge, setPurge] = useState<ActionState>(IDLE);
  const [askingPurge, setAskingPurge] = useState(false);
  const [keepAll, setKeepAll] = useState<ActionState>(IDLE);
  const [askingKeep, setAskingKeep] = useState(false);
  const ctx: CopyCtx = { limits: status?.limits, check };
  const findings = check.items.filter((it) => !it.info);
  // A pair in two languages is linked, never merged (v0.52.0): Merge all takes only the rows offering a merge.
  const pairs = check.id === 'duplicates' ? findings.filter((it) => (it.seriesIds || []).length === 2 && !!it.actions?.includes('merge')) : [];
  const later = laterCopies(check);
  const held = heldTwiceRows(check);

  const rows: ActionSpec[] = [];
  // The legend: every kind of action a finding here offers, once, with no button of its own (the keys are on
  // the findings). The solver reset is card-wide, below.
  const kinds = [...new Set(check.items.flatMap((it) => it.actions ?? []))].filter((a) => a !== 'solver_reset');
  for (const a of kinds) {
    const copy = actionCopy(a, check);
    if (!copy) continue;
    const est = isRepairAction(a) ? estOf(status, a) : null;
    rows.push({ id: `legend:${a}`, label: a === 'delete' ? tr('Delete chapters') : copy.label(ctx), what: copy.what({ ...ctx, est }), how: copy.how?.({ ...ctx, est }), eta: copy.eta({ ...ctx, est }) });
  }

  const step = CARD_STEP[check.id];
  const stepRows = step ? stepFindings(check, step) : [];
  if (step && stepRows.length) {
    const key = step === 'solver' ? 'solver_reset' : `fixall:${step}`;
    const copy = ACTION_COPY[key];
    const body = cardBody(step);
    const kind = kindOfBody(body);
    const slotKey = `card:${check.id}`;
    const slot = slots[slotKey];
    const run = status?.run && ((slot?.runId && status.run.id === slot.runId) || status.run.kind === kind) ? status.run : null;
    const record = slot?.runId ? rr.record(slot.runId) ?? cardRecord(rr.runs, step) : cardRecord(rr.runs, step);
    const state = rowState({ slot, run, record, action: key, onStop: run ? () => { void rr.stop(slotKey); } : undefined });
    const busy = state.kind === 'starting' || state.kind === 'working';
    const c = { ...ctx, est: estOf(status, kind), n: stepRows.length };
    rows.push({
      id: key, label: copy.label(c), what: copy.what(c), how: copy.how?.(c), eta: copy.eta(c), state, primary: true,
      runLabel: step === 'solver' ? tr('Reset') : tr('Fix all'),
      ...repairGate(rr.blocked, status?.run, busy),
      onRun: () => { void rr.start(slotKey, key, body); },
      buttonProps: { 'data-health-fix-all': check.id } as ActionSpec['buttonProps'],
    });
  }
  if (solverDown(check)) {
    rows.push({ id: 'solver_down', label: tr('Reset the Cloudflare helper'), what: solverDownLine(isDesktop(), solverQuiet(check)) });
  }
  if (pairs.length) {
    const copy = ACTION_COPY.merge_all;
    rows.push({
      id: 'merge_all', label: copy.label(ctx), what: copy.what(ctx), eta: copy.eta(ctx), state: merge, runLabel: tr('Merge all'),
      onRun: () => setAsking(true), buttonProps: { 'data-health-merge-all': check.id } as ActionSpec['buttonProps'],
    });
  }
  if (later.length) {
    // Never part of the safe repair (Fix everything's Let me choose): it runs the repair's steps, and nothing deletes
    // without its own yes. Fix it for me may delete these -- the admin chose it knowing so (bff lib/autofix.ts).
    const copy = ACTION_COPY.delete_all;
    rows.push({
      id: 'delete_all', label: copy.label(ctx), what: copy.what(ctx), eta: copy.eta(ctx), state: purge, runLabel: tr('Fix all'), danger: true,
      onRun: () => setAskingPurge(true), buttonProps: { 'data-health-delete-all': check.id } as ActionSpec['buttonProps'],
    });
  }
  if (held.length) {
    // Like Delete the later copies: never part of the safe repair, and nothing goes without its own yes.
    const copy = ACTION_COPY.keep_all;
    rows.push({
      id: 'keep_all', label: copy.label(ctx), what: copy.what(ctx), eta: copy.eta(ctx), state: keepAll, runLabel: tr('Fix all'), danger: true,
      onRun: () => setAskingKeep(true), buttonProps: { 'data-health-keep-all': check.id } as ActionSpec['buttonProps'],
    });
  }
  if (SCAN_CHECKS.includes(check.id)) {
    const copy = ACTION_COPY.scan;
    rows.push({
      id: 'scan', label: copy.label(ctx), what: copy.what(ctx), eta: copy.eta(ctx), state: scan, runLabel: tr('Scan now'),
      onRun: () => {
        const at = Date.now();
        setScan({ kind: 'working', startedAt: at, step: tr('Scanning library…') });
        void (async () => {
          const r = await triggerRefresh((p) => setScan(scanWorking(p, at)));
          const out = scanState(r, at);
          if (out.kind === 'done') setScan({ kind: 'working', startedAt: at, step: tr('Checking the result…') });
          await rr.recheck().catch(() => {});
          setScan(out);
        })();
      },
      buttonProps: { 'data-health-scan': check.id } as ActionSpec['buttonProps'],
    });
  }
  if (!rows.length) return null;

  // Each row through its own series' Delete chapters, one after another: the route keeps the rows as tombstones,
  // skips a bookmarked chapter, and says what it skipped. A row whose request failed counts as not deleted.
  const deleteAll = async () => {
    const at = Date.now();
    setAskingPurge(false);
    setPurge({ kind: 'working', startedAt: at, step: tr('Working…') });
    let deleted = 0;
    let kept = 0;
    // One group for every call (bff lib/handUndo.ts): one run in Recent repairs, one Undo for the whole card.
    const group = undoGroupId();
    let undo: HandUndo | null = null;
    for (const it of later) {
      try {
        const r = await api<{ applied: number; skipped: unknown[]; undo?: HandUndo }>(
          `/api/admin/series/${encodeURIComponent(it.seriesId!)}/chapters/delete`, { method: 'POST', json: { bookIds: it.bookIds, undoable: true, group } });
        deleted += r.applied || 0;
        kept += r.skipped?.length || 0;
        undo = handUndoOf(r) ?? undo;
      } catch { kept += it.bookIds?.length ?? 0; }
    }
    const line = [deletedText(deleted),
      ...(kept ? [kept === 1 ? tr('1 chapter could not be deleted') : tr('{n} chapters could not be deleted', { n: kept })] : [])].join(' · ');
    if (deleted) undoNotice(deletedText(deleted), undo);
    setPurge({ kind: 'working', startedAt: at, step: tr('Checking the result…') });
    await rr.recheck().catch(() => {});
    setPurge(deleted === 0 && kept
      ? { kind: 'failed', finishedAt: Date.now(), reason: line }
      : { kind: 'done', finishedAt: Date.now(), tookMs: Date.now() - at, outcome: line, partial: kept > 0 });
  };

  // Each row through its own series' Keep one of each, one after another. A row whose request failed removed nothing.
  const keepOneEverywhere = async () => {
    const at = Date.now();
    setAskingKeep(false);
    setKeepAll({ kind: 'working', startedAt: at, step: tr('Working…') });
    let removed = 0;
    let bookmarked = 0;
    let failed = 0;
    const group = undoGroupId();
    let undo: HandUndo | null = null;
    for (const it of held) {
      try {
        const r = await api<KeepOnceAnswer>(`/api/admin/series/${encodeURIComponent(it.seriesId!)}/chapters/keep-once`, { method: 'POST', json: { undoable: true, group } });
        removed += r.removed || 0;
        bookmarked += r.left?.bookmarked || 0;
        undo = handUndoOf(r) ?? undo;
      } catch { failed++; }
    }
    const line = keptOnceText({ removed, deleted: 0, setAside: 0, left: { bookmarked } });
    if (removed) undoNotice(line, undo);
    setKeepAll({ kind: 'working', startedAt: at, step: tr('Checking the result…') });
    await rr.recheck().catch(() => {});
    const short = failed > 0 || bookmarked > 0;
    setKeepAll(removed === 0 && short
      ? { kind: 'failed', finishedAt: Date.now(), reason: line }
      : { kind: 'done', finishedAt: Date.now(), tookMs: Date.now() - at, outcome: line, partial: short });
  };

  const mergeAll = async () => {
    const at = Date.now();
    setAsking(false);
    setMerge({ kind: 'working', startedAt: at, step: tr('Merging…') });
    let merged = 0;
    let moved = 0;
    let duplicates = 0;
    let keptBoth = 0;
    let failed = 0;
    const group = undoGroupId();
    let undo: HandUndo | null = null;
    // Sequential, not Promise.all: each merge rewrites rows on both series, and two of them landing at once
    // on a pair that shares a series (an AniList id matching three rows) would race for the survivor.
    for (const p of pairs) {
      const ids = p.seriesIds!;
      const keep = ids[keptIndex(p)];
      const gone = ids.find((x) => x !== keep)!;
      try {
        const r = await api<MergeAnswer>(`/api/admin/series/${encodeURIComponent(gone)}/merge`, { method: 'POST', json: { into: keep, undoable: true, group } });
        undo = handUndoOf(r) ?? undo;
        merged++;
        moved += r.moved || 0;
        duplicates += r.duplicates || 0;
        keptBoth += r.keptBoth || 0;
      } catch { failed++; }
    }
    const line = (merged === 1 ? tr('One pair merged, {m} chapters moved', { m: moved }) : tr('{n} pairs merged, {m} chapters moved', { n: merged, m: moved }))
      + mergeExtras(duplicates, keptBoth);
    // ⚠️ The pairs that did NOT merge are the ones still on the page: said in red, on its own, not folded in.
    if (failed) toast(failed === 1 ? tr('One pair could not be merged') : tr('{n} pairs could not be merged', { n: failed }), 'error');
    // The pairs leave the card when Health answers: what was merged is said in a notice too, with Undo (2026-12-14).
    if (merged) undoNotice(line, undo);
    setMerge({ kind: 'working', startedAt: at, step: tr('Checking the result…') });
    await rr.recheck().catch(() => {});
    setMerge({ kind: 'done', finishedAt: Date.now(), tookMs: Date.now() - at, outcome: line, partial: !!failed });
  };

  return (
    <div data-health-legend={check.id} className={className}>
      <ActionList actions={rows} aria-label={tr('What you can do here')} />
      {asking && (
        <OnBody>
          <ConfirmDialog
            title={pairs.length === 1 ? tr('Merge this pair?') : tr('Merge these {n} pairs?', { n: pairs.length })}
            confirmLabel={tr('Merge all')}
            body={
              <>
                <p>{tr('Progress, bookmarks, ratings and tracker links move to the kept copy. Undo is offered right after, and in Recent repairs for two weeks.')}</p>
                {/* v0.57.0: a merge now removes the copies of chapters both series have, files included. */}
                <p className="mt-2">{tr('A chapter both have is kept once: the other copy is removed and its file deleted, or set aside if Uchiyomi may not delete it. Reading progress moves to the copy that stays, and a copy somebody bookmarked is kept.')}</p>
                <ul className="mt-3 space-y-2">
                  {pairs.map((p, i) => (
                    <li key={i} className="rounded-lg border border-ink-700 px-3 py-2">
                      {(p.titles || []).map((t, j) => (
                        <p key={j} className="flex min-w-0 flex-wrap items-center gap-x-2 text-sm sm:flex-nowrap">
                          <span className="flex min-w-0 max-w-full items-center gap-2">
                            <span dir="auto" className={`truncate ${j === keptIndex(p) ? 'text-fog-100' : 'text-fog-400'}`}>{t}</span>
                            {j === keptIndex(p) && (
                              <span className="shrink-0 rounded bg-ink-700 px-1.5 py-0.5 text-xs text-fog-300">{tr('kept')}</span>
                            )}
                          </span>
                          <CopyFacts item={p} index={j} compact />
                        </p>
                      ))}
                    </li>
                  ))}
                </ul>
              </>
            }
            onConfirm={() => { void mergeAll(); }}
            onClose={() => setAsking(false)}
          />
        </OnBody>
      )}
      {askingPurge && (
        <OnBody>
          <ConfirmDialog
            title={later.length === 1 ? tr('Delete the later copies in this series?') : tr('Delete the later copies in these {n} series?', { n: later.length })}
            confirmLabel={tr('Delete chapters')}
            danger
            body={
              <>
                <p>{tr('Deleting removes the file. The chapter stays listed and everyone keeps their reading history.')}</p>
                <p className="mt-2">{tr('A chapter somebody has bookmarked is skipped, and so is anything in a library you built by hand. The files are kept aside for two weeks: Undo is offered right after, and in Recent repairs.')}</p>
                <ul className="mt-3 space-y-2">
                  {later.map((it) => (
                    <li key={it.seriesId} className="min-w-0 rounded-lg border border-ink-700 px-3 py-2 text-sm">
                      <p className="truncate text-fog-100">{it.title}</p>
                      <p dir="auto" className="mt-0.5 text-xs text-fog-400">{itemDetail(it)}</p>
                    </li>
                  ))}
                </ul>
              </>
            }
            onConfirm={() => { void deleteAll(); }}
            onClose={() => setAskingPurge(false)}
          />
        </OnBody>
      )}
      {askingKeep && (
        <OnBody>
          <ConfirmDialog
            title={held.length === 1 ? tr('Keep one of each in this series?') : tr('Keep one of each in these {n} series?', { n: held.length })}
            confirmLabel={tr('Keep one of each')}
            danger
            body={
              <>
                <p>{ACTION_COPY.keep_one.what(ctx)}</p>
                <ul className="mt-3 space-y-2">
                  {held.map((it) => (
                    <li key={it.seriesId} className="min-w-0 rounded-lg border border-ink-700 px-3 py-2 text-sm">
                      <p className="truncate text-fog-100">{it.title}</p>
                      <p dir="auto" className="mt-0.5 text-xs text-fog-400">{itemDetail(it)}</p>
                    </li>
                  ))}
                </ul>
              </>
            }
            onConfirm={() => { void keepOneEverywhere(); }}
            onClose={() => setAskingKeep(false)}
          />
        </OnBody>
      )}
    </div>
  );
}

/**
 * The small, non-interactive mark in a card's header while a run is on its step: "working · 3 of 20". The
 * card can be closed; this is how it still says the work is going.
 */
export function CardProgress({ checkId }: { checkId: string }) {
  const { status } = useRepairRun();
  const s = cardStepState(status?.run, checkId);
  if (!s || s.state !== 'running') return null;
  const label = s.planned ? tr('{done} of {of}', { done: Math.min(s.planned, (s.done ?? 0) + 1), of: s.planned }) : tr('Working…');
  return <StatusMark tone="accent" working label={label} size="xs" />;
}
