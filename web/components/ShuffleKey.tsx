'use client';
// Home's Shuffle key: opens a random series where you left off, and reads on to another when it ends (lib/shuffle.ts).
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/Toast';
import { IcShuffle } from '@/components/icons';
import { t as tr } from '@/lib/i18n';
import { fetchShuffle, noteShuffled, setShuffleOn } from '@/lib/shuffle';

export function ShuffleKey() {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  // Home is outside shuffle mode. The reader clears the flag as it closes, but a page load straight here never closes it.
  useEffect(() => { setShuffleOn(false); }, []);
  const go = async () => {
    setBusy(true);
    try {
      const pick = await fetchShuffle();
      if (!pick) { toast(tr('Nothing to pick from yet'), 'error'); return; }
      noteShuffled(pick.seriesId);
      setShuffleOn(true);
      router.push(`/reader/?book=${encodeURIComponent(pick.bookId)}`);
    } catch { toast(tr('Could not pick a series'), 'error'); }
    finally { setBusy(false); }
  };
  return (
    <button type="button" onClick={go} disabled={busy} className="btn-key btn-key-primary disabled:opacity-50" data-shuffle-start>
      <IcShuffle width={14} height={14} />{tr('Shuffle read')}
    </button>
  );
}
