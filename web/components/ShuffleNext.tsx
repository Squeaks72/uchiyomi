'use client';
// Shuffle reading's end of a series (lib/shuffle.ts): the next random series, with a short countdown that runs only while this card
// is actually on screen and the tab is visible. "Read now" goes at once, "Another" picks again, "Stop" ends shuffle mode and leaves
// the reader's ordinary end card.
import { useEffect, useRef, useState } from 'react';
import { img } from '@/lib/api';
import { Img } from '@/components/ui';
import { t as tr } from '@/lib/i18n';
import { fetchShuffle, noteShuffled, type ShufflePick } from '@/lib/shuffle';

export const SHUFFLE_WAIT_S = 6;

export function ShuffleNext({ seriesId, onGo, onStop }: { seriesId: string; onGo: (bookId: string) => void; onStop: () => void }) {
  const [pick, setPick] = useState<ShufflePick | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0);
  const [left, setLeft] = useState(SHUFFLE_WAIT_S);
  const [onScreen, setOnScreen] = useState(false);
  const [hidden, setHidden] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const went = useRef(false);

  useEffect(() => {
    let alive = true;
    setPick(undefined); setFailed(false); setLeft(SHUFFLE_WAIT_S);
    if (seriesId) noteShuffled(seriesId);
    fetchShuffle({ after: seriesId }).then((p) => { if (alive) setPick(p); }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [seriesId, again]);

  useEffect(() => {
    const el = box.current;
    if (!el || typeof IntersectionObserver === 'undefined') { setOnScreen(true); return; }
    const io = new IntersectionObserver(([e]) => setOnScreen(e.intersectionRatio >= 0.6), { threshold: [0, 0.6, 1] });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const on = () => setHidden(document.visibilityState === 'hidden');
    on();
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);

  const go = () => {
    if (!pick || went.current) return;
    went.current = true;
    noteShuffled(pick.seriesId);
    onGo(pick.bookId);
  };
  const goRef = useRef(go);
  goRef.current = go;

  const running = !!pick && onScreen && !hidden;
  useEffect(() => { if (!running) setLeft(SHUFFLE_WAIT_S); }, [running]);
  useEffect(() => {
    if (!running) return;
    if (left <= 0) { goRef.current(); return; }
    const t = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [running, left]);

  const another = () => { if (pick) noteShuffled(pick.seriesId); setAgain((n) => n + 1); };

  return (
    <div ref={box} data-shuffle-next className="mx-auto mt-6 mb-16 flex max-w-sm flex-col items-center gap-2.5 rounded-2xl border border-ink-700 bg-ink-900/60 p-4">
      <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-fog-500">{tr('Shuffle: next series')}</p>
      {pick ? (
        <>
          <Img src={img.seriesThumb(pick.seriesId)} alt="" className="h-28 w-20 rounded-lg" />
          <h3 className="font-display text-lg font-bold text-white" data-shuffle-title>{pick.title}</h3>
          {pick.restart && <p className="text-xs text-fog-400">{tr('All read: starts again from the first chapter.')}</p>}
          <p role="status" className="text-xs tabular-nums text-fog-400">{running ? tr('Starting in {n}', { n: Math.max(0, left) }) : ' '}</p>
        </>
      ) : (
        <p className="py-6 text-sm text-fog-400">{failed ? tr('Could not pick a series') : pick === null ? tr('Nothing to pick from yet') : tr('Looking…')}</p>
      )}
      <div className="flex flex-wrap justify-center gap-2">
        <button type="button" onClick={go} disabled={!pick} className="btn-accent text-sm disabled:opacity-50" data-shuffle-go>{tr('Read now')}</button>
        <button type="button" onClick={another} className="btn-ghost text-sm" data-shuffle-another>{tr('Another one')}</button>
        <button type="button" onClick={onStop} className="btn-ghost text-sm" data-shuffle-stop>{tr('Stop shuffling')}</button>
      </div>
    </div>
  );
}
