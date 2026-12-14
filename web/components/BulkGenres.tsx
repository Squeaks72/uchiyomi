'use client';
// Edit genres on a whole Library selection (admin): add some, remove some, on every selected series at once. The fork's
// (2129f964, 2026-10-08), lost when v0.101.0's library page replaced the fork's selection menu and restored 2026-12-14 as
// a row of the select bar's More sheet (app/library/page.tsx). The same tag box the series editor uses.
//
// The server side is POST /api/admin/series/bulk/genres (bff routes/admin.ts): it writes series_overrides, the layer a
// scan never overwrites, matches genres case-insensitively, skips a series that would not change, and re-files the
// changed ones (a genre can make a series 18+). It answers `{ applied, skipped }`, where `skipped` counts the selected
// series no longer in the library.
import { useState } from 'react';
import { api } from '@/lib/api';
import { t as tr } from '@/lib/i18n';
import { Modal, msgOf } from '@/components/ConfirmDialog';
import { GenreTagInput } from '@/components/GenreTagInput';
import { useToast } from '@/components/Toast';

export interface BulkGenresResult { applied: number; skipped: number }

/** The toast a bulk genre edit ends with: how many changed, and how many were gone, if any. */
export function bulkGenresSummary(r: BulkGenresResult): string {
  const updated = r.applied === 1 ? tr('1 series updated') : tr('{n} series updated', { n: r.applied });
  if (!r.skipped) return updated;
  const gone = r.skipped === 1 ? tr('1 series is no longer in the library') : tr('{n} series are no longer in the library', { n: r.skipped });
  return `${updated} · ${gone}`;
}

export function BulkGenresModal({ seriesIds, onClose, onDone }: { seriesIds: string[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const n = seriesIds.length;
  const [add, setAdd] = useState<string[]>([]);
  const [remove, setRemove] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const r = await api<BulkGenresResult>('/api/admin/series/bulk/genres', { json: { seriesIds, add, remove } });
      toast(bulkGenresSummary(r), 'success');
      onDone();
      onClose();
    } catch (e) { toast(msgOf(e, tr('Could not apply that')), 'error'); setBusy(false); }
  };
  return (
    <Modal title={n === 1 ? tr('Edit genres of 1 series') : tr('Edit genres of {n} series', { n })} onClose={onClose}>
      <div data-bulk-genres>
        <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-fog-500">{tr('Add these genres')}</p>
        <GenreTagInput genres={add} onChange={setAdd} id="bulk-genres-add" />
        <p className="mb-1 mt-4 text-xs font-semibold uppercase tracking-wider text-fog-500">{tr('Remove these genres')}</p>
        <GenreTagInput genres={remove} onChange={setRemove} id="bulk-genres-remove" />
        <div className="mt-5 flex gap-2">
          <button type="button" onClick={onClose} className="btn-key flex-1">{tr('Cancel')}</button>
          <button type="button" onClick={save} disabled={busy || (!add.length && !remove.length)} className="btn-key btn-key-primary flex-1 disabled:opacity-40">
            {busy ? tr('Working…') : tr('Apply')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
