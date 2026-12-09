'use client';
// "Surprise me" (2026-12-02): the one random action. There were four -- the Library's sparkle, the palette's Surprise me
// and Discover's (each a random series, by different rules), and Home's Shuffle read -- under three names. Now every one
// of them opens this sheet with the same two choices:
//  - Open a series: a random series in the library (GET /api/random), on its page;
//  - Start shuffle read: the reader on a random series where you left off, reading on to another when it ends
//    (lib/shuffle.ts) -- asking which library first when there is more than one to see (the last choice first).
//
// One sheet for the app, like Updates: `openSurprise()` from anywhere; SurpriseHost (mounted beside the command palette,
// components/CommandPalette.tsx) draws it. `SurpriseMe` is the key that opens it.
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useToast } from '@/components/Toast';
import { IcShuffle, IcSparkle, IcChevronRight } from '@/components/icons';
import { useAdultHiding, useAdultShown, useLibraries } from '@/components/AdultToggle';
import { OnBody, Sheet } from '@/components/ui';
import { t as tr } from '@/lib/i18n';
import { chooseShuffleLibrary, fetchShuffle, lastShuffleLibrary, noteShuffled, setShuffleOn } from '@/lib/shuffle';

const EVENT = 'yomi:surprise';
/** Open the Surprise me sheet, wherever the reader is. */
export const openSurprise = () => window.dispatchEvent(new CustomEvent(EVENT));

/** The key: "Surprise me", with the sparkle. `iconOnly` for a toolbar that has no room for the word (its name stays). */
export function SurpriseMe({ className = 'btn-key', iconOnly = false, disabled }: { className?: string; iconOnly?: boolean; disabled?: boolean }) {
  return (
    <button type="button" onClick={openSurprise} disabled={disabled} aria-haspopup="dialog" aria-label={tr('Surprise me')} title={tr('Surprise me')}
      className={className} data-surprise>
      <IcSparkle width={14} height={14} aria-hidden />{!iconOnly && tr('Surprise me')}
    </button>
  );
}

/** The sheet, mounted once (beside the palette). */
export function SurpriseHost() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => setOpen(true);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return open ? <SurpriseSheet onClose={() => setOpen(false)} /> : null;
}

export function SurpriseSheet({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const { data: libraries } = useLibraries();
  const adultShown = useAdultShown();
  const hiding = useAdultHiding();
  // An 18+ library is offered only while it is shown, as the Library page's tabs are.
  const offered = (libraries ?? []).filter((l) => !hiding || adultShown || !l.adult);

  const openSeries = async () => {
    setBusy(true);
    try {
      const r = await api<{ seriesId: string | null }>('/api/random');
      if (!r.seriesId) { toast(tr('Nothing to pick from yet'), 'error'); return; }
      onClose();
      router.push(`/series/?id=${r.seriesId}`);
    } catch { toast(tr('Could not pick a series'), 'error'); }
    finally { setBusy(false); }
  };

  const shuffle = async (library: string) => {
    setBusy(true);
    try {
      chooseShuffleLibrary(library);
      const pick = await fetchShuffle();
      if (!pick) { toast(tr('Nothing to pick from yet'), 'error'); return; }
      noteShuffled(pick.seriesId);
      setShuffleOn(true);
      onClose();
      router.push(`/reader/?book=${encodeURIComponent(pick.bookId)}`);
    } catch { toast(tr('Could not pick a series'), 'error'); }
    finally { setBusy(false); }
  };

  const last = choosing ? lastShuffleLibrary() : '';
  const choices = [{ id: '', name: tr('All libraries') }, ...offered.map((l) => ({ id: l.id, name: l.name }))]
    .sort((a, b) => Number(b.id === last) - Number(a.id === last));
  const row = 'flex min-h-14 w-full items-center gap-3 rounded-xl border border-ink-700 bg-ink-900/50 px-4 py-3 text-start disabled:opacity-50';

  return (
    <OnBody>
      <Sheet title={choosing ? tr('Shuffle which library?') : tr('Surprise me')} onClose={onClose} overBottomNav>
        {choosing ? (
          <div className="flex flex-col gap-2 pb-2" data-shuffle-libraries>
            {choices.map((c) => (
              <button key={c.id || 'all'} type="button" disabled={busy} onClick={() => { void shuffle(c.id); }} data-shuffle-library={c.id || 'all'}
                className={`min-h-11 rounded-xl border px-4 py-2.5 text-start text-sm font-medium disabled:opacity-50 ${c.id === last ? 'border-accent text-white' : 'border-ink-700 bg-ink-900/50 text-fog-200'}`}>
                <bdi>{c.name}</bdi>
              </button>
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-2 pb-2" data-surprise-choices>
            <button type="button" disabled={busy} onClick={() => void openSeries()} className={row} data-surprise-open>
              <IcSparkle width={20} height={20} aria-hidden className="shrink-0 text-accent" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-fog-100">{tr('Open a series')}</span>
                <span className="block text-xs text-fog-400">{tr('A random series from your library, on its page.')}</span>
              </span>
              <IcChevronRight width={16} height={16} aria-hidden className="shrink-0 text-fog-400 rtl:-scale-x-100" />
            </button>
            <button type="button" disabled={busy} data-shuffle-start
              onClick={() => { if (offered.length > 1) setChoosing(true); else void shuffle(''); }} className={row}>
              <IcShuffle width={20} height={20} aria-hidden className="shrink-0 text-accent" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-fog-100">{tr('Start shuffle read')}</span>
                <span className="block text-xs text-fog-400">{tr('Read a random series where you left off, then on to another when it ends.')}</span>
              </span>
              <IcChevronRight width={16} height={16} aria-hidden className="shrink-0 text-fog-400 rtl:-scale-x-100" />
            </button>
          </div>
        )}
      </Sheet>
    </OnBody>
  );
}
