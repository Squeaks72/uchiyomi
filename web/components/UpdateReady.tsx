'use client';
// The service worker and the "Update ready" card (2026-12-02 UX pass).
//
// Until now a new worker called skipWaiting() at install and the page reloaded itself the moment it took control
// (`controllerchange` -> location.reload()). Every time sw.js changed, every open tab reloaded on its own -- a reader
// lost their place in a long webtoon column, a half-written note or search was gone. Now:
// - a new worker WAITS (public/sw.js no longer skips waiting at install);
// - the page shows a small card, "Update ready", with a Reload key, and nothing happens until it is tapped;
// - the card is not shown in the reader, nor over a dialog -- it waits for you to leave;
// - on a cold start (the app just opened, nothing touched yet) a worker that is already waiting is applied at once,
//   outside the reader, because there is nothing on the page to lose;
// - otherwise the browser applies it by itself once every tab of the app is closed, as it does for any worker.
// The page only ever reloads after IT asked the worker to take over; another tab applying the update does not reload
// this one (its card just goes away).
//
// The desktop/iOS shells (lib/native.ts usesNativeCache) have no service worker at all, as before.
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { usePathname } from 'next/navigation';
import { usesNativeCache } from '@/lib/native';
import { useLayers } from '@/lib/layers';
import { noticeOffset, noticePlace, WIDE_COLUMN } from '@/lib/notices';
import { t as tr } from '@/lib/i18n';
import { IcRefresh, IcX } from './icons';

/** What the page sends a waiting worker to make it take over (public/sw.js 'message'). */
export const SKIP_WAITING = 'yomi-skip-waiting';
/** How long after a load the app still counts as "just opened", if nothing was touched or typed. */
const COLD_MS = 4000;

const inReader = (path: string | null) => !!path && /^\/reader(\/|$)/.test(path);

export function UpdateReady() {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  const [hidden, setHidden] = useState(false);
  const asked = useRef(false);
  const path = usePathname();
  const pathRef = useRef(path);
  pathRef.current = path;
  const layers = useLayers();

  useEffect(() => {
    if (usesNativeCache() || !('serviceWorker' in navigator)) return;
    const sw = navigator.serviceWorker;
    const loadedAt = performance.now();
    let touched = false;
    const touch = () => { touched = true; };
    window.addEventListener('pointerdown', touch, { once: true, capture: true });
    window.addEventListener('keydown', touch, { once: true, capture: true });

    // Reload only when this page asked for the new worker. A first install (no controller before) or another tab
    // applying the update also fires controllerchange; neither is a reason to throw this page away.
    const onController = () => {
      if (asked.current) { window.location.reload(); return; }
      setWaiting(null);
    };
    sw.addEventListener('controllerchange', onController);

    let reg: ServiceWorkerRegistration | null = null;
    let onVis: (() => void) | null = null;
    let onFound: (() => void) | null = null;
    const offer = (w: ServiceWorker | null) => {
      // No controller: this is the app's first worker, which takes over by itself and replaces nothing.
      if (!w || !sw.controller) return;
      const cold = !touched && performance.now() - loadedAt < COLD_MS && !inReader(pathRef.current);
      if (cold) { asked.current = true; w.postMessage({ type: SKIP_WAITING }); return; }
      setHidden(false);
      setWaiting(w);
    };
    sw.register('/sw.js').then((r) => {
      reg = r;
      offer(r.waiting);
      onFound = () => {
        const w = r.installing;
        w?.addEventListener('statechange', () => { if (w.state === 'installed') offer(r.waiting ?? w); });
      };
      r.addEventListener('updatefound', onFound);
      // Installed iOS PWAs are sticky: look for a new worker at launch and whenever the app comes back.
      r.update().catch(() => {});
      onVis = () => { if (document.visibilityState === 'visible') r.update().catch(() => {}); };
      document.addEventListener('visibilitychange', onVis);
    }).catch(() => {});
    return () => {
      sw.removeEventListener('controllerchange', onController);
      window.removeEventListener('pointerdown', touch, { capture: true });
      window.removeEventListener('keydown', touch, { capture: true });
      if (reg && onFound) reg.removeEventListener('updatefound', onFound);
      if (onVis) document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  if (!waiting || hidden || inReader(path) || layers.dialog > 0) return null;

  const place = noticePlace(layers);
  const offset = noticeOffset(place, layers);
  const style = { '--update-bottom': offset.phone, '--update-bottom-lg': offset.wide } as CSSProperties;
  const apply = () => {
    asked.current = true;
    waiting.postMessage({ type: SKIP_WAITING });
    // A worker that already became active (another tab applied it) sends no controllerchange here: reload anyway.
    setTimeout(() => { if (waiting.state === 'activated' || waiting.state === 'redundant') window.location.reload(); }, 1500);
  };
  return (
    <section data-update-ready aria-label={tr('App update')} style={style}
      className={`pointer-events-none fixed inset-x-0 bottom-[var(--update-bottom)] z-[64] flex justify-center px-3 lg:start-auto lg:end-6 lg:bottom-[var(--update-bottom-lg)] lg:px-0 ${WIDE_COLUMN}`}>
      <div role="status"
        className="glass-strong pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-xl border border-ink-700/80 py-2 ps-4 pe-2 shadow-lift lg:max-w-none">
        <p className="min-w-0 flex-1 text-[13px] leading-snug text-fog-100">{tr('Update ready')}</p>
        <button type="button" onClick={apply} className="btn-key btn-key-accent" data-update-reload>
          <IcRefresh width={14} height={14} aria-hidden /> {tr('Reload')}
        </button>
        <button type="button" onClick={() => setHidden(true)} aria-label={tr('Later')}
          className="grid h-10 w-10 place-items-center rounded-md text-fog-500 hover:bg-ink-800 hover:text-fog-100">
          <IcX width={14} height={14} />
        </button>
      </div>
    </section>
  );
}
