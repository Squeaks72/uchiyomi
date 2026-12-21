'use client';
// Fork (Squeaks72/uchiyomi): the reader's auto-scroll transport and the ↑ ↓ glide, out of upstream's app/reader/page.tsx so
// the nightly upstream rebase meets fewer fork lines there (audit batch 3, 2026-12-21). The page keeps the transport's
// state (it resets a key's run when a chapter opens) and hands it in; these are the same effects and handlers it had,
// called where they stood, so effect order is unchanged.
import { useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { ReaderPrefs } from './readerPrefs';
import type { ReaderAction } from './readerKeys';

/** ↑ ↓ held in the webtoon column (the keyboard handler starts it; key-up and blur stop it). */
export function useHoldScroll(scrollRef: RefObject<HTMLDivElement | null>) {
  // ↑ ↓ held in the webtoon column: a steady glide (px per second, in time, with the fraction kept) until the key comes up.
  const holdScroll = useRef({ dir: 0, raf: 0, start: (_d: 1 | -1) => {}, stop: () => {} });
  holdScroll.current.start = (dir) => {
    const h = holdScroll.current;
    if (h.dir === dir) return; // a held key repeats: it is already gliding
    cancelAnimationFrame(h.raf);
    h.dir = dir;
    let last = 0;
    let pos = -1;
    const step = (t: number) => {
      const el = scrollRef.current;
      if (el) {
        if (pos < 0 || Math.abs(el.scrollTop - pos) > 2) pos = el.scrollTop;
        if (last) pos += dir * 1100 * Math.min(0.1, (t - last) / 1000);
        el.scrollTop = pos;
      }
      last = t;
      h.raf = requestAnimationFrame(step);
    };
    h.raf = requestAnimationFrame(step);
  };
  holdScroll.current.stop = () => { const h = holdScroll.current; cancelAnimationFrame(h.raf); h.dir = 0; };
  useEffect(() => {
    const up = (e: KeyboardEvent) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') holdScroll.current.stop(); };
    const off = () => holdScroll.current.stop();
    window.addEventListener('keyup', up);
    window.addEventListener('blur', off);
    return () => { window.removeEventListener('keyup', up); window.removeEventListener('blur', off); holdScroll.current.stop(); };
  }, []);
  return holdScroll;
}

export interface AutoState {
  autoPlaying: boolean; setAutoPlaying: Dispatch<SetStateAction<boolean>>;
  autoTemp: { scroll: number; page: number } | null; setAutoTemp: Dispatch<SetStateAction<{ scroll: number; page: number } | null>>;
  autoTick: number; setAutoTick: Dispatch<SetStateAction<number>>;
}

/** Auto-scroll's transport: the effects that run it and the handlers the bar, the sheet and the keys call. */
export function useReaderAuto(o: AutoState & {
  prefs: ReaderPrefs; setPref: (p: Partial<ReaderPrefs>) => void; scrollRef: RefObject<HTMLDivElement | null>;
  performRef: RefObject<(action: ReaderAction) => void>; slideNow: () => number; current: number; pagedRtl: boolean;
}) {
  const { prefs, setPref, scrollRef, performRef, slideNow, current, pagedRtl } = o;
  const { autoPlaying, setAutoPlaying, autoTemp, setAutoTemp, autoTick, setAutoTick } = o;
  // ---- auto-scroll transport ----
  // Webtoon: the column scrolls by itself at `prefs.autoScroll` (px per 60 Hz frame, kept in time so a 120 Hz screen is not
  // twice as fast). Paged: a page turns every `prefs.autoPage` seconds. Both answer to the same controls (components/
  // ReaderAutoBar.tsx) and keys, like a video: K starts, pauses and resumes (Space too, once it is on), J and L go back and
  // forward ten seconds (a page, when paged), < and > slow it down and speed it up. A key somebody bound to a reader action
  // stays theirs.
  const autoVertical = prefs.mode === 'vertical';
  // The speeds in force: a keyboard run's (autoTemp), or the one switched on in the sheet (prefs).
  const autoScrollSpeed = autoTemp ? autoTemp.scroll : prefs.autoScroll;
  const autoPageSecs = autoTemp ? autoTemp.page : prefs.autoPage;
  const autoOn = autoVertical ? autoScrollSpeed > 0 : autoPageSecs > 0;
  // Switched off, the next start plays: a pause belongs to the run it paused.
  useEffect(() => { if (!autoOn) setAutoPlaying(true); }, [autoOn]);
  useEffect(() => {
    if (!autoVertical || autoScrollSpeed <= 0 || !autoPlaying) return;
    let raf = 0;
    let last = 0;
    let pos = -1; // the position as a fraction: scrollTop itself rounds on a normal-density screen, and slow speeds never moved
    const step = (t: number) => {
      const el = scrollRef.current;
      if (el) {
        if (pos < 0 || Math.abs(el.scrollTop - pos) > 2) pos = el.scrollTop; // somebody else moved it: a drag, a key, a jump
        if (last) pos += autoScrollSpeed * 60 * Math.min(0.1, (t - last) / 1000);
        el.scrollTop = pos;
      }
      last = t;
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [autoVertical, autoScrollSpeed, autoPlaying]);
  useEffect(() => {
    if (autoVertical || autoPageSecs <= 0 || !autoPlaying) return;
    const t = setTimeout(() => {
      const el = scrollRef.current;
      if (!el) return;
      // A hidden tab is not reading: turning on regardless ran the chapter to its end (and marked it read) behind the reader's back.
      // The timer is re-armed instead, so it carries on from where it was once the tab is back.
      if (document.hidden) { setAutoTick((n) => n + 1); return; }
      // The last slide is Up Next (or the failure card): the run ends there, paused, for the reader to decide.
      if (slideNow() >= Math.max(0, el.children.length - 1)) { setAutoPlaying(false); return; }
      performRef.current('next');
      setAutoTick((n) => n + 1);
    }, autoPageSecs * 1000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoVertical, autoPageSecs, autoPlaying, current, autoTick]);
  /**
   * K: start, pause or resume. ⚠️ A start from a key is this session's only (autoTemp) -- R1: Space used to start auto-scroll
   * AND save its speed, so every chapter opened afterwards scrolled by itself. Only the sheet's switch saves it on.
   */
  const autoToggle = () => {
    if (!autoOn) { setAutoPlaying(true); setAutoTemp({ scroll: 2, page: 8 }); }
    else setAutoPlaying((p) => !p);
  };
  const autoSkip = (dir: 1 | -1) => {
    const el = scrollRef.current;
    if (!el || !autoOn) return;
    if (autoVertical) el.scrollBy({ top: dir * autoScrollSpeed * 60 * 10, behavior: 'auto' });
    else { performRef.current(dir > 0 ? 'next' : 'prev'); setAutoTick((n) => n + 1); }
  };
  /** The bar's − and + (and < >): the one place the speed is set. A keyboard run's stays this session's; a saved one is saved. */
  const autoFaster = (dir: 1 | -1) => {
    if (!autoOn) return;
    const scroll = Math.min(6, Math.max(0.5, Math.round((autoScrollSpeed + dir * 0.5) * 2) / 2));
    const page = Math.min(30, Math.max(2, autoPageSecs - dir));
    if (autoTemp) setAutoTemp(autoVertical ? { ...autoTemp, scroll } : { ...autoTemp, page });
    else setPref(autoVertical ? { autoScroll: scroll } : { autoPage: page });
  };
  const autoStop = () => { if (autoTemp) setAutoTemp(null); else setPref(autoVertical ? { autoScroll: 0 } : { autoPage: 0 }); };
  /** The sheet's switch: on saves a speed, so a chapter opened later starts by itself; off stops it, whoever started it. */
  const autoSwitch = (on: boolean) => {
    setAutoTemp(null);
    setAutoPlaying(true);
    if (on) setPref(autoVertical ? { autoScroll: prefs.autoScroll || 2, autoChosen: true } : { autoPage: prefs.autoPage || 8, autoChosen: true });
    else setPref(autoVertical ? { autoScroll: 0 } : { autoPage: 0 });
  };
  const autoRef = useRef({ on: autoOn, toggle: autoToggle, skip: autoSkip, faster: autoFaster, rtl: false });
  autoRef.current = { on: autoOn, toggle: autoToggle, skip: autoSkip, faster: autoFaster, rtl: !autoVertical && pagedRtl };
  return { autoVertical, autoScrollSpeed, autoPageSecs, autoOn, autoToggle, autoSkip, autoFaster, autoStop, autoSwitch, autoRef };
}
