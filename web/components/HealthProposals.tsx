'use client';
// Repair proposals on Health's "Last night" strip (2026-12-08, bff lib/repairProposals.ts): what the unattended nightly Fix
// everything left for an admin's OK instead of doing -- merges, deletes, renumbers and, since 2026-12-14, main-source
// switches. Approve and Dismiss ask nothing (the key says what it does); Approve all asks once. What an approval changed
// can be undone for two weeks (Undo on its outcome line, components/UndoRun.tsx). HealthTriage.tsx's LastNightStrip draws it.
//
// Phone first, as the rest of Health: every line wraps, text is never under 12 px, keys are 40 px tall under a finger
// (globals.css), and nothing moves.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { t as tr } from '@/lib/i18n';
import { ConfirmDialog, msgOf } from '@/components/ConfirmDialog';
import { useToast } from '@/components/Toast';
import { outcomeText, outcomeTone, proposalText, stripProposals, waitingText, type RepairProposal } from '@/lib/proposals';
import { UndoProposalButton } from '@/components/UndoRun';

/**
 * The repair proposals (2026-12-08, bff lib/repairProposals.ts): what the unattended nightly left for an OK instead of
 * doing. Every one, decided or not, read once per page and again after each decision; nothing from an older server (404).
 */
export function useProposals() {
  return useQuery({
    queryKey: ['repair-proposals'],
    queryFn: () => api<{ content: RepairProposal[] }>('/api/admin/repair/proposals?limit=100').then((r) => r.content ?? []).catch(() => [] as RepairProposal[]),
    staleTime: 60_000,
  });
}

/**
 * The proposals, drawn: "N changes wait for your OK", each pending one's sentence with Approve and Dismiss -- no question
 * asked, the key says what it does -- and Approve all, which asks once, since none of them can be undone. Then what the
 * last day's decisions came to: done, dismissed, not needed any more (and why), or failed.
 */
export function ProposalList({ pending, decided, busy, onApprove, onDismiss, onApproveAll }: {
  pending: readonly RepairProposal[];
  decided: readonly RepairProposal[];
  /** The proposal a decision is going out for, or 'all'. */
  busy: string | null;
  onApprove: (id: string) => void;
  onDismiss: (id: string) => void;
  onApproveAll: () => void;
}) {
  if (!pending.length && !decided.length) return null;
  return (
    <div id="proposals" data-proposals className="mt-2 scroll-mt-20">
      {pending.length > 0 && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <p data-proposals-waiting={pending.length} className="text-xs font-semibold text-amber-100">{waitingText(pending.length)}</p>
            {pending.length > 1 && (
              <button type="button" data-proposals-approve-all disabled={busy !== null} onClick={onApproveAll} className="btn-key">
                {busy === 'all' ? tr('Working…') : tr('Approve all')}
              </button>
            )}
          </div>
          <p className="mt-0.5 text-xs text-fog-400">{tr('Last night’s repair asks before changes like these. What you approve can be undone for two weeks.')}</p>
          <ul className="mt-1.5 space-y-2">
            {pending.map((p) => (
              <li key={p.id} data-proposal={p.id} data-proposal-kind={p.kind} className="rounded-lg border border-ink-700 px-3 py-2">
                <p dir="auto" className="text-sm leading-snug text-fog-100">{proposalText(p)}</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <button type="button" data-proposal-approve={p.id} disabled={busy !== null} onClick={() => onApprove(p.id)} className="btn-key btn-key-primary">
                    {busy === p.id ? tr('Working…') : tr('Approve')}
                  </button>
                  <button type="button" data-proposal-dismiss={p.id} disabled={busy !== null} onClick={() => onDismiss(p.id)} className="btn-key">{tr('Dismiss')}</button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {decided.length > 0 && (
        <ul className="mt-2 space-y-1 text-sm" data-proposals-decided>
          {decided.map((p) => {
            const tone = outcomeTone(p.status);
            return (
              <li key={p.id} data-proposal-outcome={p.status} dir="auto" className="text-fog-300">
                <span className="text-fog-200">{proposalText(p)}</span>
                {' · '}
                <span className={tone === 'ok' ? 'text-emerald-200' : tone === 'problem' ? 'text-red-200' : 'text-fog-400'}>{outcomeText(p)}</span>
                {p.status === 'applied' && (p.undo?.done ?? 0) > 0 && (
                  <span className="ms-2 inline-block align-middle"><UndoProposalButton id={p.id} undo={p.undo} text={proposalText(p)} /></span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** The proposals with their keys wired: each decision goes out, then the list (and Health) is read again. */
export function Proposals() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data } = useProposals();
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const { pending, decided } = stripProposals(data);
  const after = () => {
    void qc.invalidateQueries({ queryKey: ['repair-proposals'] });
    void qc.invalidateQueries({ queryKey: ['admin-health'] });
    void qc.invalidateQueries({ queryKey: ['health-summary'] });
  };
  const decide = async (id: string, what: 'approve' | 'dismiss') => {
    setBusy(id);
    try {
      await api(`/api/admin/repair/proposals/${encodeURIComponent(id)}/${what}`, { method: 'POST', json: {} });
    } catch (e) {
      toast(msgOf(e, what === 'approve' ? tr('Could not approve this change') : tr('Could not dismiss this change')), 'error');
    } finally { setBusy(null); after(); }
  };
  const approveAll = async () => {
    setAsking(false);
    setBusy('all');
    try {
      const r = await api<{ ok: boolean; busy?: string }>('/api/admin/repair/proposals/approve-all', { method: 'POST', json: { ids: pending.map((p) => p.id) } });
      if (r && r.ok === false) toast(tr('Something else is running; the rest wait. Try again when it ends.'), 'error');
    } catch (e) {
      toast(msgOf(e, tr('Could not approve these changes')), 'error');
    } finally { setBusy(null); after(); }
  };
  return (
    <>
      <ProposalList pending={pending} decided={decided} busy={busy}
        onApprove={(id) => void decide(id, 'approve')} onDismiss={(id) => void decide(id, 'dismiss')} onApproveAll={() => setAsking(true)} />
      {asking && (
        <ConfirmDialog
          title={pending.length === 1 ? tr('Approve 1 change?') : tr('Approve {n} changes?', { n: pending.length })}
          body={<p>{tr('Each is checked again first and skipped if things changed. What is done can be undone for two weeks.')}</p>}
          confirmLabel={tr('Approve all')}
          busy={busy === 'all'}
          onConfirm={() => void approveAll()}
          onClose={() => setAsking(false)}
        />
      )}
    </>
  );
}

