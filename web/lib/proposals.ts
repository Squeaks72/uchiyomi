// Repair proposals (2026-12-08, bff lib/repairProposals.ts): what the unattended nightly Fix everything left for an
// admin's OK instead of doing -- merges, deletes, renumbers -- as Health's "Last night" strip lists them. Pure, so
// healthProposals.test.ts reads it without a page.
import { t as tr } from './i18n';
import { saidText, type Said } from './said';

export type ProposalStatus = 'pending' | 'approved' | 'dismissed' | 'applied' | 'failed' | 'stale';

/** One proposal, as GET /api/admin/repair/proposals answers it (bff/openapi.yaml RepairProposal). */
export interface RepairProposal {
  id: string;
  runId: string | null;
  check: string;
  kind: 'merge' | 'renumber' | 'delete_twice' | 'delete_odd' | 'switch_source' | string;
  targets: Record<string, unknown>;
  summary: string;
  summarySaid?: Said | null;
  createdAt: string;
  status: ProposalStatus;
  decidedBy?: string | null;
  decidedAt?: string | null;
  result?: Record<string, unknown> | null;
  /** 2026-12-14: an applied proposal's changes that can still be undone, and those undone (bff lib/repairJournal.ts). */
  undo?: { done: number; undone: number };
}

/** How long a decided proposal stays on the strip, so its outcome is seen: a day. */
export const SHOWN_AFTER_MS = 24 * 3_600_000;

/** The plain-English sentence: the reader's language where this build words the code, else the server's English. */
export const proposalText = (p: Pick<RepairProposal, 'summary' | 'summarySaid'>): string => saidText(p.summarySaid ?? null, p.summary);

/** "3 changes wait for your OK". */
export const waitingText = (n: number): string => (n === 1 ? tr('1 change waits for your OK') : tr('{n} changes wait for your OK', { n }));

/** What the server said about why an approved proposal was not carried out. */
const STALE_WHY: Record<string, () => string> = {
  expired: () => tr('Nobody decided within 14 days; the next nightly asks again if it still applies.'),
  gone: () => tr('A series it was about is gone.'),
  fixed: () => tr('Already fixed, or no longer found.'),
  changed: () => tr('The chapters changed since; nothing was done.'),
  keep_changed: () => tr('Another copy is now the one to keep; nothing was done.'),
  not_same: () => tr('The two no longer look like one series; nothing was done.'),
  refused: () => tr('The merge was refused; nothing was done.'),
  plan_changed: () => tr('The renumbering plan changed since; nothing was done.'),
  guarded: () => tr('A guard kept it (a bookmark, or outside the download folder); nothing was done.'),
  moved: () => tr('The series is on another source now; nothing was done.'),
};

/** The outcome of a decided proposal, in words; '' for one still pending. */
export function outcomeText(p: Pick<RepairProposal, 'status' | 'result' | 'undo'>): string {
  const why = typeof p.result?.why === 'string' ? p.result.why : '';
  switch (p.status) {
    case 'applied': return p.undo && !p.undo.done && p.undo.undone ? tr('Done, then undone') : tr('Done');
    case 'dismissed': return tr('Dismissed');
    case 'stale': return `${tr('Not needed any more')} · ${(STALE_WHY[why] ?? (() => tr('The situation changed; nothing was done.')))()}`;
    case 'failed': return tr('It could not be done. The server log has the details.');
    case 'approved': return tr('Working…');
    default: return '';
  }
}

/** The tone of an outcome: done green, failed red, the rest quiet. */
export const outcomeTone = (s: ProposalStatus): 'ok' | 'problem' | 'quiet' => (s === 'applied' ? 'ok' : s === 'failed' ? 'problem' : 'quiet');

/**
 * What the strip shows: every pending proposal (oldest first, the order Approve all works in), then the ones decided
 * in the last day with what became of them.
 */
export function stripProposals(list: readonly RepairProposal[] | null | undefined, now = Date.now()): { pending: RepairProposal[]; decided: RepairProposal[] } {
  const all = list ?? [];
  const pending = all.filter((p) => p.status === 'pending').sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id));
  const decided = all.filter((p) => p.status !== 'pending' && p.decidedAt && now - Date.parse(p.decidedAt) < SHOWN_AFTER_MS)
    .sort((a, b) => Date.parse(b.decidedAt!) - Date.parse(a.decidedAt!));
  return { pending, decided };
}
