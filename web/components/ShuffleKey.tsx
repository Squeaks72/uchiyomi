'use client';
// Home's Shuffle key: asks which library to shuffle (all of them, or one; the last choice first), opens a random series there where
// you left off, and reads on to another when it ends (lib/shuffle.ts). With only one library to see there is nothing to ask.
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/Toast';
import { IcShuffle } from '@/components/icons';
import { useAdultHiding, useAdultShown, useLibraries } from '@/components/AdultToggle';
import { OnBody, Sheet } from '@/components/ui';
import { t as tr } from '@/lib/i18n';
import { chooseShuffleLibrary, fetchShuffle, lastShuffleLibrary, noteShuffled, setShuffleOn } from '@/lib/shuffle';

export function ShuffleKey() {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const { data: libraries } = useLibraries();
  const adultShown = useAdultShown();
  const hiding = useAdultHiding();
  // Home is outside shuffle mode. The reader clears the flag as it closes, but a page load straight here never closes it.
  useEffect(() => { setShuffleOn(false); }, []);
  // An 18+ library is offered only while it is shown, as the Library page's tabs are.
  const offered = (libraries ?? []).filter((l) => !hiding || adultShown || !l.adult);

  const start = async (library: string) => {
    setChoosing(false);
    setBusy(true);
    try {
      chooseShuffleLibrary(library);
      const pick = await fetchShuffle();
      if (!pick) { toast(tr('Nothing to pick from yet'), 'error'); return; }
      noteShuffled(pick.seriesId);
      setShuffleOn(true);
      router.push(`/reader/?book=${encodeURIComponent(pick.bookId)}`);
    } catch { toast(tr('Could not pick a series'), 'error'); }
    finally { setBusy(false); }
  };

  const last = choosing ? lastShuffleLibrary() : '';
  const choices = [{ id: '', name: tr('All libraries') }, ...offered.map((l) => ({ id: l.id, name: l.name }))]
    .sort((a, b) => Number(b.id === last) - Number(a.id === last));

  return (
    <>
      <button type="button" onClick={() => { if (offered.length > 1) setChoosing(true); else void start(''); }} disabled={busy}
        aria-haspopup="dialog" className="btn-key btn-key-primary disabled:opacity-50" data-shuffle-start>
        <IcShuffle width={14} height={14} />{tr('Shuffle read')}
      </button>
      {choosing && (
        <OnBody>
          <Sheet title={tr('Shuffle which library?')} onClose={() => setChoosing(false)} overBottomNav>
            <div className="flex flex-col gap-2 pb-2" data-shuffle-libraries>
              {choices.map((c) => (
                <button key={c.id || 'all'} type="button" onClick={() => { void start(c.id); }} data-shuffle-library={c.id || 'all'}
                  className={`min-h-11 rounded-xl border px-4 py-2.5 text-start text-sm font-medium ${c.id === last ? 'border-accent text-white' : 'border-ink-700 bg-ink-900/50 text-fog-200'}`}>
                  <bdi>{c.name}</bdi>
                </button>
              ))}
            </div>
          </Sheet>
        </OnBody>
      )}
    </>
  );
}
