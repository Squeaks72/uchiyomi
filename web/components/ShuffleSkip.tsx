'use client';
// Shuffle reading's "different series" button in the reader's top bar: leave this series at once for another from the same library,
// read or unread (lib/shuffle.ts, bff routes/shuffle.ts `within`).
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
    <button type="button" onClick={skip} disabled={busy} data-shuffle-skip aria-label={tr('Different series')} title={tr('Different series')}
      className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent text-black backdrop-blur disabled:opacity-50">
      <IcShuffle width={20} height={20} />
    </button>
  );
}
