'use client';
// "Undo this run" and an approved proposal's "Undo" (2026-12-14, bff lib/repairJournal.ts). The key says how many changes
// it would put back; pressing it asks once, listing them, since putting back a merge or a renumber is itself a big change.
// Phone first, as the rest of Health: keys are 40 px tall under a finger, lines wrap, nothing moves.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { t as tr } from '@/lib/i18n';
import { ConfirmDialog, msgOf } from '@/components/ConfirmDialog';
import { useToast } from '@/components/Toast';
import { REPAIR_RUNS_KEY } from '@/lib/useRepairRun';
import { AUTOFIX_KEY } from '@/lib/useAutofixRun';
import {
  journalLine, journalPlan, undoable, undoHandLabel, undoResultText, undoRunLabel,
  type HandUndo, type JournalEntry, type UndoCounts, type UndoResult,
} from '@/lib/undo';

/** Everything a page shows about runs and proposals is read again after an undo. */
function useAfterUndo() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: REPAIR_RUNS_KEY });
    void qc.invalidateQueries({ queryKey: AUTOFIX_KEY });
    void qc.invalidateQueries({ queryKey: ['repair-proposals'] });
    void qc.invalidateQueries({ queryKey: ['admin-health'] });
    void qc.invalidateQueries({ queryKey: ['health-summary'] });
    void qc.invalidateQueries({ queryKey: ['repair-journal'] });
    // A merge split again, chapters back: the library's lists too.
    for (const k of [['library'], ['home'], ['series']]) void qc.invalidateQueries({ queryKey: k });
  };
}

/** The journal of one run, read when the confirmation opens. */
function useJournal(runId: string, on: boolean) {
  return useQuery({
    queryKey: ['repair-journal', runId],
    queryFn: () => api<{ content: JournalEntry[] }>(`/api/admin/repair/runs/${encodeURIComponent(runId)}/journal`).then((r) => r.content ?? []),
    enabled: on,
    staleTime: 10_000,
  });
}

/**
 * "Undo this run (N changes)" under a Fix everything run that changed something it can still put back; nothing when
 * there is nothing to undo. The confirmation lists the changes, newest first -- the order they are put back in.
 */
export function UndoRunButton({ runId, undo, className = '', hand = false }: {
  runId: string; undo: UndoCounts | null | undefined; className?: string;
  /** 2026-12-14: the run of an action pressed on one Health card (bff lib/handUndo.ts): "Undo", "Undo this change?". */
  hand?: boolean;
}) {
  const n = undoable(undo);
  const toast = useToast();
  const after = useAfterUndo();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const { data } = useJournal(runId, asking);
  if (!n && !busy) {
    return undo?.undone ? <p className={`text-xs text-fog-400 ${className}`} data-undo-done={runId}>{tr('Undone')}</p> : null;
  }
  const { todo } = journalPlan(data);
  const go = async () => {
    setBusy(true);
    try {
      const r = await api<UndoResult>(`/api/admin/repair/runs/${encodeURIComponent(runId)}/undo`, { method: 'POST', json: {} });
      const said = undoResultText(r);
      toast(said.text, said.tone);
      setAsking(false);
    } catch (e) {
      toast(msgOf(e, tr('Could not undo this run')), 'error');
    } finally { setBusy(false); after(); }
  };
  return (
    <>
      <button type="button" className={`btn-key ${className}`} data-undo-run={runId} disabled={busy} onClick={() => setAsking(true)}>
        {busy ? tr('Working…') : hand ? undoHandLabel(n) : undoRunLabel(n)}
      </button>
      {asking && (
        <ConfirmDialog
          title={hand ? (n === 1 ? tr('Undo this change?') : tr('Undo these changes?')) : tr('Undo this run?')}
          body={(
            <div className="space-y-2" data-undo-plan>
              <p>{hand
                ? tr('Each change is put back, newest first. One that was changed since is left as it is, and says why.')
                : tr('Each change is put back, newest first. One that was changed since is left as it is, and says why. Chapters it fetched and fixes it made stay.')}</p>
              {todo.length > 0 && (
                <ul className="max-h-60 space-y-1 overflow-y-auto text-sm text-fog-200" data-lenis-prevent>
                  {todo.map((e) => <li key={e.id} dir="auto">{journalLine(e)}</li>)}
                </ul>
              )}
            </div>
          )}
          confirmLabel={tr('Undo')}
          busy={busy}
          onConfirm={() => void go()}
          onClose={() => setAsking(false)}
        />
      )}
    </>
  );
}

/** An approved proposal's "Undo": what approving it changed, put back. Asks once, as Undo this run does. */
export function UndoProposalButton({ id, undo, text }: { id: string; undo: UndoCounts | null | undefined; text: string }) {
  const n = undoable(undo);
  const toast = useToast();
  const after = useAfterUndo();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!n) return null;
  const go = async () => {
    setBusy(true);
    try {
      const r = await api<UndoResult>(`/api/admin/repair/proposals/${encodeURIComponent(id)}/undo`, { method: 'POST', json: {} });
      const said = undoResultText(r);
      toast(said.text, said.tone);
      setAsking(false);
    } catch (e) {
      toast(msgOf(e, tr('Could not undo this change')), 'error');
    } finally { setBusy(false); after(); }
  };
  return (
    <>
      <button type="button" className="btn-key" data-undo-proposal={id} disabled={busy} onClick={() => setAsking(true)}>
        {busy ? tr('Working…') : tr('Undo')}
      </button>
      {asking && (
        <ConfirmDialog
          title={tr('Undo this change?')}
          body={<p dir="auto">{text}</p>}
          confirmLabel={tr('Undo')}
          busy={busy}
          onConfirm={() => void go()}
          onClose={() => setAsking(false)}
        />
      )}
    </>
  );
}

/**
 * After a Merge, Delete chapters or Keep one of each pressed on a Health card (2026-12-14, bff lib/handUndo.ts): its
 * notice carries an Undo key, right there -- the row it was pressed on leaves the page when Health answers again, so the
 * key could not stay on the row. Pressing it puts the change back at once, without asking: it is the change just made,
 * named in the notice. Later, Recent repairs lists it with the same Undo for two weeks. An answer with no undo (an older
 * server, or nothing changed) is said as before, without the key.
 */
export function useUndoNotice() {
  const toast = useToast();
  const after = useAfterUndo();
  return (text: string, undo: HandUndo | null) => {
    if (!undo) { toast(text, 'success'); return; }
    toast(text, 'success', {
      key: `undo:${undo.runId}`,
      duration: 15_000,
      action: {
        label: tr('Undo'),
        run: () => {
          void (async () => {
            try {
              const r = await api<UndoResult>(`/api/admin/repair/runs/${encodeURIComponent(undo.runId)}/undo`, { method: 'POST', json: {} });
              const said = undoResultText(r);
              toast(said.text, said.tone);
            } catch (e) {
              toast(msgOf(e, tr('Could not undo this change')), 'error');
            } finally { after(); }
          })();
        },
      },
    });
  };
}
