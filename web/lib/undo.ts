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
    renumber: () => tr('A series renumbered'),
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
