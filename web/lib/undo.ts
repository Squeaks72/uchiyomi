// Undo for Fix everything (2026-12-14, bff lib/repairJournal.ts): every change a run -- or an approved repair proposal --
// made is kept for two weeks with what it takes to put it back, and "Undo this run" does. Pure, so undo.test.ts reads it
// without a page.
import { t as tr } from './i18n';
import { saidText, type Said } from './said';

/** A record's undo counts, as the server sends them on a run (`{done, undone, total}`) or an applied proposal. */
export interface UndoCounts { done: number; undone: number; total?: number }

/** One change in a run's journal (GET /api/admin/repair/runs/:id/journal). */
export interface JournalEntry {
  id: string;
  kind: 'switch' | 'source_off' | 'link' | 'install' | 'delete' | 'merge' | 'renumber' | string;
  at: string;
  said: Said | null;
  state: 'done' | 'undone' | 'failed' | 'expired' | string;
  why: string | null;
}

/** What an undo answers (POST …/undo). */
export interface UndoResult { ok: boolean; undone: number; failed: Array<{ id: string; kind: string; why: string }>; expired: number; total: number }

/** How many changes can still be undone: 0 when there is nothing to offer (none, all undone, or past the two weeks). */
export const undoable = (u: UndoCounts | null | undefined): number => Math.max(0, Number(u?.done) || 0);

/** The key's label: "Undo this run (3 changes)". */
export const undoRunLabel = (n: number): string =>
  (n === 1 ? tr('Undo this run (1 change)') : tr('Undo this run ({n} changes)', { n }));

/** A journal line in words: its own sentence, or the kind's name when an older server sent none. */
export function journalLine(e: Pick<JournalEntry, 'said' | 'kind'>): string {
  const fallback: Record<string, () => string> = {
    switch: () => tr('A main source switched'), source_off: () => tr('A source turned off'), link: () => tr('Editions linked'),
    install: () => tr('An extension installed'), delete: () => tr('Chapters deleted'), merge: () => tr('Two series merged'),
    renumber: () => tr('A series renumbered'), keep_once: () => tr('Chapters saved twice kept once'),
    delete_series: () => tr('A series deleted from the library'), ignore_version: () => tr('A chapter version ignored'),
    endorse: () => tr('Imported chapters moved onto the main source'),
  };
  return saidText(e.said, (fallback[e.kind] ?? (() => e.kind))());
}

/** Why a change could not be put back, in words. */
export function undoWhyText(why: string | null | undefined): string {
  switch (why) {
    case 'moved': return tr('it was changed since; left as it is now');
    case 'gone': return tr('the series is gone');
    case 'busy': return tr('something was running in it; try again');
    case 'source_off': return tr('the old source is switched off');
    case 'refetched': return tr('the chapter was fetched again since');
    case 'file_gone': return tr('the set-aside file is gone');
    case 'occupied': return tr('another file is in its place now');
    case 'in_use': return tr('a series reads through it now');
    case 'expired': return tr('older than two weeks');
    default: return tr('it could not be put back');
  }
}

/** The toast after an undo: how many went back, and how many could not. */
export function undoResultText(r: Pick<UndoResult, 'undone' | 'failed'>): { text: string; tone: 'success' | 'error' } {
  const back = r.undone === 1 ? tr('Put 1 change back') : tr('Put {n} changes back', { n: r.undone });
  if (!r.failed.length) return { text: back, tone: 'success' };
  const left = r.failed.length === 1
    ? `${tr('1 change could not be put back')}: ${undoWhyText(r.failed[0].why)}`
    : tr('{n} changes could not be put back', { n: r.failed.length });
  return { text: r.undone ? `${back}. ${left}` : left, tone: r.undone ? 'success' : 'error' };
}

/** The journal as the confirmation lists it: what would be put back (newest first), and what is past undoing. */
export function journalPlan(list: readonly JournalEntry[] | null | undefined): { todo: JournalEntry[]; past: JournalEntry[] } {
  const all = [...(list ?? [])].reverse();
  return { todo: all.filter((e) => e.state === 'done'), past: all.filter((e) => e.state !== 'done') };
}

// ── what was pressed on one Health card (2026-12-14, bff lib/handUndo.ts) ─────────────────────────────────────────────

/**
 * What a Merge, a Delete chapters or a Keep one of each pressed on Health answers when it can be undone: the run it is
 * kept under (Recent repairs lists it) and its counts. Absent from an older server's answer, and when nothing changed.
 */
export interface HandUndo { runId: string; done: number; undone?: number; total?: number }

/** The repair_runs kinds of those runs: `hand:merge`, `hand:delete`, `hand:keep_once`, `hand:delete-series`. */
export const isHandKind = (kind: string | null | undefined): boolean => !!kind && kind.startsWith('hand:');

/** The run's undo, when the answer carries one that can still be undone. */
export function handUndoOf(answer: { undo?: Partial<HandUndo> | null } | null | undefined): HandUndo | null {
  const u = answer?.undo;
  return u && typeof u.runId === 'string' && /^[0-9a-f-]{36}$/i.test(u.runId) && Number(u.done) > 0
    ? { runId: u.runId, done: Number(u.done), undone: Number(u.undone) || 0, total: Number(u.total) || Number(u.done) }
    : null;
}

/** The key under such a run in Recent repairs: "Undo (1 change)", "Undo (3 changes)" for a card's Fix all. */
export const undoHandLabel = (n: number): string => (n === 1 ? tr('Undo (1 change)') : tr('Undo ({n} changes)', { n }));

/**
 * What a run kept for an action pressed on Health did, as Recent repairs says it (its `result.hand`): one journal row a
 * merged pair, or a series whose chapters were deleted or kept once.
 */
export function handLine(r: { kind: string; result?: any }): string {
  const h = r.result?.hand ?? {};
  const n = Number(h.changes) || 0;
  switch (String(h.action ?? r.kind.slice('hand:'.length))) {
    case 'merge': return n === 1 ? tr('1 pair merged') : tr('{n} pairs merged', { n });
    case 'delete': return n === 1 ? tr('Chapters deleted in 1 series') : tr('Chapters deleted in {n} series', { n });
    case 'keep_once': return n === 1 ? tr('Chapters saved twice kept once in 1 series') : tr('Chapters saved twice kept once in {n} series', { n });
    // 2026-12-16 (bff lib/deleteFromLibrary.ts): One by one's Delete from library.
    case 'delete-series': return tr('Series deleted from the library');
    // 2026-12-16 (bff lib/versionBlocks.ts): Ignore this version.
    case 'ignore_version': return tr('A chapter version ignored');
    // 2026-12-21: Make main on the Sources sheet.
    case 'switch': return tr('Main source changed');
    default: return '';
  }
}

/**
 * A group id for a card's Merge all, Fix all or Keep one of each everywhere: one run, one Undo for all its calls. A v4 UUID
 * from crypto.getRandomValues -- not crypto.randomUUID, which exists only in a secure context, and the LAN address
 * (http://timnode:3000) is not one (lib/downloads.ts says the same).
 */
export function undoGroupId(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
