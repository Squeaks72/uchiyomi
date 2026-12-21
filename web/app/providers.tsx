'use client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { followAccentFavicon } from '@/lib/favicon';
import { useEffect, useLayoutEffect, useState, ReactNode } from 'react';
import Lenis from 'lenis';
import { effectsReduced, restoreReduceEffects, useReduceEffects } from '@/lib/effects';
import { restoreTone } from '@/lib/tone';
import { AuthProvider } from '@/lib/auth';
import { ToastProvider } from '@/components/Toast';
import { I18nProvider } from '@/lib/I18nProvider';
import { flushOutbox } from '@/lib/downloads';
import { nativeHost } from '@/lib/native';
import { setSmoothScroll } from '@/lib/smoothScroll';
import { MotionConfig, MotionGlobalConfig } from 'framer-motion';
import { UpdateReady } from '@/components/UpdateReady';
import { listenForChanges } from '@/lib/liveUpdates';

// No motion anywhere (2026-12-02). The 2026-11-19 effects removal (lib/effects.ts) left ~30 files animating through
// framer-motion -- reader bars, sheets, the nav pill's spring, the Updates popover, cards. Rather than unpick each one
// (and conflict with every upstream rebase), motion is switched off here, three ways, each covering what the others miss:
// - MotionGlobalConfig.skipAnimations: every framer animation, imperative or declarative, jumps to its end state;
// - <MotionConfig skipAnimations reducedMotion="always">: the same per component, and no transform/layout animation;
// - transition={{ duration: 0 }}: the default for any component that names no transition of its own.
// Exits still complete (instantly), so AnimatePresence removes what it should. CSS transitions and keyframes are
// stopped in app/globals.css (`html.reduce-effects` block).
MotionGlobalConfig.skipAnimations = true;
const NO_MOTION = { duration: 0 } as const;

export function Providers({ children }: { children: ReactNode }) {
  const [qc] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          // Refetch when you come back to the tab. Reading is inherently multi-device -- finish a chapter
          // on your phone, pick up the laptop -- and with this off a tab left open all day would happily
          // show you this morning's state forever. There is no manual refresh on desktop either:
          // PullToRefresh is touch-only, so the only escape was reloading the page.
          queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: true, refetchOnReconnect: true },
        },
      }),
  );

  // A change made in another tab of this account refreshes the same answers here (lib/liveUpdates.ts).
  useEffect(() => listenForChanges(qc), [qc]);
  // A verified native UI generation is confirmed only after React has mounted.
  useEffect(() => { nativeHost()?.ready?.(); }, []);
  // The tab icon follows the accent, as the logo mark does (lib/favicon.ts).
  useEffect(() => followAccentFavicon(), []);

  // Real viewport height for the immersive reader (mobile URL-bar proof).
  useEffect(() => {
    const set = () => document.documentElement.style.setProperty('--vh', `${window.innerHeight * 0.01}px`);
    set();
    window.addEventListener('resize', set);
    window.addEventListener('orientationchange', set);
    return () => {
      window.removeEventListener('resize', set);
      window.removeEventListener('orientationchange', set);
    };
  }, []);

  // The service worker (PWA + offline) is registered by components/UpdateReady.tsx, which also offers a new one as
  // "Update ready -> Reload" instead of reloading the page by itself.

  // The device's copy of Reduce effects, before the first paint of the splash or the sign-in screen. The
  // account's own value replaces it the moment /auth/refresh answers (lib/auth.tsx).
  useLayoutEffect(restoreReduceEffects, []);
  // The background tone's too (lib/tone.ts). The <head> script has usually put it on <html> already; this also sets the
  // browser bar's colour, which that script runs too early to find.
  useLayoutEffect(restoreTone, []);
  const reduceEffects = useReduceEffects();

  // Momentum scroll on desktop wheel (native touch on mobile; reader opts out via data-lenis-prevent).
  //
  // ⚠️ Not under Reduce effects (#71). Lenis takes the wheel away from the browser and scrolls from a
  // main-thread animation frame loop that never stops, so every main-thread stall becomes a scroll stall --
  // native scrolling runs off the main thread. Keyed on the switch, so turning it on destroys the running
  // instance (destroy() also removes its `lenis` classes) and turning it off starts a fresh one. The store
  // is read again inside because the layout effect above may have changed it after this render was taken.
  // prefers-reduced-motion keeps its own check, unchanged.
  useEffect(() => {
    if (reduceEffects || effectsReduced()) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const lenis = new Lenis({ duration: 1.05, smoothWheel: true });
    setSmoothScroll(lenis);
    // Lenis animates nothing but a wheel turn (touch scrolls natively), so a device with no mouse or trackpad starts the
    // frame loop at its first wheel, never before. A phone ran this requestAnimationFrame every frame of every page -- the
    // reader's included -- for nothing: a main-thread wake-up 60 or 120 times a second that only ever returned. A mouse
    // or trackpad (`any-pointer: fine`) keeps it running from the start, exactly as before.
    let raf = 0;
    const loop = (t: number) => {
      lenis.raf(t);
      raf = requestAnimationFrame(loop);
    };
    const start = () => { if (!raf) raf = requestAnimationFrame(loop); };
    const fine = window.matchMedia('(any-pointer: fine)');
    if (fine.matches) start();
    window.addEventListener('wheel', start, { passive: true });
    fine.addEventListener('change', start);
    return () => {
      window.removeEventListener('wheel', start);
      fine.removeEventListener('change', start);
      cancelAnimationFrame(raf);
      setSmoothScroll(null);
      lenis.destroy();
    };
  }, [reduceEffects]);

  // Capture the Android install prompt + flush the offline progress outbox when back online.
  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      (window as any).__yomiInstall = e;
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    const flush = () => flushOutbox().catch(() => {});
    const foreground = () => { if (document.visibilityState === 'visible') flush(); };
    window.addEventListener('online', flush);
    document.addEventListener('visibilitychange', foreground);
    const t = setTimeout(flush, 4000);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('online', flush);
      document.removeEventListener('visibilitychange', foreground);
      clearTimeout(t);
    };
  }, []);

  return (
    <MotionConfig reducedMotion="always" skipAnimations transition={NO_MOTION}>
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <I18nProvider>
            <ToastProvider>{children}</ToastProvider>
          </I18nProvider>
        </AuthProvider>
        <UpdateReady />
      </QueryClientProvider>
    </MotionConfig>
  );
}
