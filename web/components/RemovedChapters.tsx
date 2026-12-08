'use client';
// Removed chapters (the fork's, restored 2026-12-08): the chapter numbers an admin removed from a series with Remove from
// series -- hidden from every surface, never fetched, AND their files deleted (bff lib/removedChapters.ts) -- and the way
// back. Apart from Show hidden chapters (components/HiddenChapters.tsx), which lists the hidden-only ones: those come back
// as they were, while a removed one comes back without its file, which the next check fetches again.
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { t as tr } from '@/lib/i18n';
import { chapterLabel } from '@/lib/format';
import { Modal, msgOf } from './ConfirmDialog';
import { useToast } from './Toast';
import { hiddenCaption, ownTitle, type HiddenChapter } from './HiddenChapters';

/**
 * The list, from More's Removed chapters: Restore on each, and Restore all. Restore is /chapters/unhide, which for a
 * removed number also makes the tombstone its removal left fetchable again. Closes itself once the last one is back.
 */
export function RemovedChaptersDialog({ seriesId, onClose, onChanged }: { seriesId: string; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const path = `/api/admin/series/${encodeURIComponent(seriesId)}/chapters`;
  const list = useQuery({ queryKey: ['series-removed', seriesId], queryFn: () => api<{ content: HiddenChapter[] }>(`${path}/removed`) });
  const rows = list.data?.content ?? [];
  // By the count, never the array (React #185, as Show hidden chapters).
  const count = rows.length;
  useEffect(() => { if (list.isSuccess && count === 0) onClose(); }, [list.isSuccess, count, onClose]);

  const restore = async (nums: number[]) => {
    setBusy(true);
    try {
      let n = 0;
      for (let i = 0; i < nums.length; i += 500) {
        const r = await api<{ restored: number[] }>(`${path}/unhide`, { method: 'POST', json: { numbers: nums.slice(i, i + 500) } });
        n += r.restored.length;
      }
      toast(n === 1 ? tr('1 chapter is back. Its file is fetched again at the next check.') : tr('{n} chapters are back. Their files are fetched again at the next check.', { n }), 'success');
      await qc.invalidateQueries({ queryKey: ['series-removed', seriesId] });
      onChanged();
    } catch (e) {
      toast(msgOf(e, tr('Could not restore that')), 'error');
    }
    setBusy(false);
  };

  return (
    <Modal title={tr('Removed chapters')} onClose={onClose}>
      <p className="text-sm leading-relaxed text-fog-300">
        {tr('Chapters you removed from this series: their files were deleted, and they are not listed or fetched. Restore one to list it again and let the next check fetch it.')}
      </p>
      {list.isLoading && <p className="mt-4 text-sm text-fog-500">{tr('Loading…')}</p>}
      {list.isError && <p className="mt-4 text-sm text-rose-300">{tr('Could not load the removed chapters')}</p>}
      {count > 0 && (
        <ul className="mt-3 divide-y divide-ink-800/70" data-removed-chapters>
          {rows.map((h) => {
            const title = ownTitle(h.title);
            return (
              <li key={h.number} className="flex items-center gap-3 py-2.5" data-removed-number={h.number}>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-fog-100">
                    {chapterLabel({ number: h.number })}
                    {title && <span className="text-fog-500"> · {title}</span>}
                  </p>
                  <p className="text-xs text-fog-500">{hiddenCaption(h)}</p>
                </div>
                <button type="button" className="btn-key" disabled={busy} onClick={() => void restore([h.number])}
                  aria-label={tr('Restore chapter {n}', { n: h.number })}>
                  {tr('Restore')}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        {count > 1 && <button type="button" className="btn-key" disabled={busy} onClick={() => void restore(rows.map((h) => h.number))} data-restore-all>{tr('Restore all')}</button>}
        <button type="button" className="btn-key" onClick={onClose}>{tr('Close')}</button>
      </div>
    </Modal>
  );
}
