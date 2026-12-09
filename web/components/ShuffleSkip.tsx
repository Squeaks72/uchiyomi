'use client';
// Shuffle reading's "Different series" key, in the reader's sheet (2026-12-02): leave this series at once for another from the
// same library, read or unread (lib/shuffle.ts, bff routes/shuffle.ts `within`). It was an unlabelled accent circle in the top
// bar, right beside the settings key, so a near miss left the series mid-chapter; now it says what it does, in the sheet's
// neutral style, where reaching it is deliberate.
import { useState } from 'react';
import { useToast } from '@/components/Toast';
import { IcShuffle } from '@/components/icons';
import { t as tr } from '@/lib/i18n';
import { fetchShuffle, noteShuffled } from '@/lib/shuffle';

export function ShuffleSkip({ seriesId, onBefore, onGo }: { seriesId: string; onBefore: () => void; onGo: (bookId: string) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const skip = async () => {
    if (!seriesId) return;
    setBusy(true);
    try {
      noteShuffled(seriesId);
      const pick = await fetchShuffle({ within: seriesId });
      if (!pick) { toast(tr('No other series in this library'), 'info'); return; }
      noteShuffled(pick.seriesId);
      onBefore();
      onGo(pick.bookId);
    } catch { toast(tr('Could not pick a series'), 'error'); }
    finally { setBusy(false); }
  };
  return (
    <button type="button" onClick={skip} disabled={busy} data-shuffle-skip
      className="flex min-h-11 items-center gap-2 rounded-2xl border border-ink-700 px-3.5 text-sm text-fog-200 disabled:opacity-50">
      <IcShuffle width={16} height={16} aria-hidden />
      {busy ? tr('Picking…') : tr('Different series')}
    </button>
  );
}
