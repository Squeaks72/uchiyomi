'use client';
import { useState, ReactNode, useRef, useEffect, useCallback, type RefObject, type ButtonHTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type FocusEvent as ReactFocusEvent } from 'react';
import { createPortal } from 'react-dom';
import { useReducedMotion } from 'framer-motion';
import { backdropSources, genreBackdrop } from '@/lib/art';
import { useReduceEffects } from '@/lib/effects';
import { withCoverBust } from '@/lib/coverBust';
import { useLayer } from '@/lib/layers';
import { t as tr } from '@/lib/i18n';
import { coarsePointer } from '@/lib/touch';

/** Series backdrop: the BFF composites a wide, blurred, darkened full-bleed ambient from the series art
 *  (AniList banner or portrait cover), so we just render it object-cover — fills the hero on any aspect,
 *  no empty bars, no floating poster. Genre art is the fallback. `className` positions the wrapper.
 *  `hero` requests the sharp variant: the real art, served in a frame that matches the viewport
 *  (`ar=wide` desktop / `ar=tall` phone) so the client barely crops — mismatched shapes come back as the
 *  whole image over a blurred self-fill instead of a double-cropped zoom. */
/** True at/above the lg breakpoint; tracks rotations/resizes. Lazy init avoids a wrong first value. */
export function useWideViewport(): boolean {
  const [wide, setWide] = useState(() => (typeof window === 'undefined' ? true : window.matchMedia('(min-width: 1024px)').matches));
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const apply = () => setWide(mq.matches);
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);
  return wide;
}

/**
 * `autoHero`: the series payload's field. When set, the banner made from the series' own pages is tried first and the
 * backdrop becomes its fallback, as the genre art is the backdrop's (lib/art.ts backdropSources).
 * `banner` (v0.53.0): a real banner sharp and a stand-in cover still blurred -- the series page's ask.
 */
export function Backdrop({ seriesId, genres, className = '', version, hero, banner, autoHero }: { seriesId?: string; genres?: string[]; className?: string; version?: number; hero?: boolean; banner?: boolean; autoHero?: { seed: number } | null }) {
  const wide = useWideViewport();
  const sources = backdropSources(seriesId, autoHero, { hero, banner, wide, version }, genreBackdrop(genres));
  const chain = sources.join(' ');
  const [at, setAt] = useState(0);
  useEffect(() => { setAt(0); }, [chain]);
  return (
    <div className={className}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={sources[Math.min(at, sources.length - 1)]} alt="" aria-hidden="true"
        onError={() => setAt((i) => Math.min(i + 1, sources.length - 1))} className="absolute inset-0 h-full w-full object-cover" />
    </div>
  );
}

/**
 * Whether the app is currently rendering right-to-left.
 *
 * Read from the document rather than from i18n state because the layout provider is what actually sets
 * `dir`, and it is the same source the CSS logical properties are resolving against. Starts `false` and
 * corrects after mount: this is a static export, so the first paint happens before any locale is known, and
 * a hook that guessed would be wrong for one frame in every language rather than none.
 *
 * Charts use it to reverse their DATA, never their geometry -- a mirrored `<g>` mirrors the numerals too.
 */
export function useRtl(): boolean {
  const [rtl, setRtl] = useState(false);
  useEffect(() => {
    const read = () => setRtl(document.documentElement.dir === 'rtl');
    read();
    const mo = new MutationObserver(read);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['dir'] });
    return () => mo.disconnect();
  }, []);
  return rtl;
}

/**
 * A dialog opened from inside a `.card`, moved out to <body> (v0.49.0).
 *
 * ⚠️ `.card` blurs its backdrop, and a `backdrop-filter` makes an element the containing block of its `fixed`
 * descendants: a Sheet or a ConfirmDialog rendered inside a card was laid out in the CARD's box -- only the card
 * dimmed, the panel over the row or off the top of the screen, the next card painting over its buttons -- and
 * the Health cards' `overflow-hidden` cut it off as well. Reduce effects hid it, by removing every blur. A
 * portal keeps the React tree (context, events) and takes the DOM out of the card. PreviewReader and
 * ExtensionSettings portal themselves for the same reason.
 */
export function OnBody({ children }: { children: ReactNode }) {
  return typeof document === 'undefined' ? null : createPortal(children, document.body);
}

/** Wrap Tab at the two edges of a dialog. Let the browser navigate between controls. */
export function keepFocusIn(panel: HTMLElement, event: KeyboardEvent) {
  const controls = [...panel.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')];
  // A chapter list can be long. Only measure candidates until we find each end.
  const tabbable = (el: HTMLElement) => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length > 0;
  const first = controls.find(tabbable);
  const last = controls.findLast(tabbable);
  if (!first || !last) return;
  const at = document.activeElement;
  if (!panel.contains(at) || at === panel || at === (event.shiftKey ? first : last)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

/**
 * What an auto-advancing carousel needs to be allowed to move on its own (WCAG 2.2.2): it never runs under the
 * OS's reduced-motion or the app's Reduce effects, it stops while the pointer or keyboard focus is anywhere in
 * it, and `toggle` is the Pause / Resume button's click. Spread `bind` on the carousel's root.
 */
export function useAutoplay() {
  const reduced = !!useReducedMotion() || useReduceEffects();
  const [userPaused, setUserPaused] = useState(false);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  return {
    /** No autoplay at all, so no Pause button either. */
    reduced,
    userPaused,
    toggle: () => setUserPaused((v) => !v),
    running: !reduced && !userPaused && !hover && !focus,
    bind: {
      onMouseEnter: () => setHover(true),
      onMouseLeave: () => setHover(false),
      onFocus: () => setFocus(true),
      onBlur: (e: ReactFocusEvent<HTMLElement>) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocus(false); },
    },
  };
}

// tabindex="-1" is focusable by script but not a Tab stop (the palette's options): counting it made the last real
// stop look like it was not the last, and Tab walked out of the dialog.
const FOCUSABLE = ['a[href]', 'button:not([disabled])', 'input:not([disabled])', 'select:not([disabled])', 'textarea:not([disabled])', '[tabindex]']
  .map((s) => `${s}:not([tabindex="-1"])`).join(', ');

/**
 * Keeps Tab inside a dialog: from the last control it wraps to the first, and Shift+Tab the other way.
 * Called from the PANEL's onKeyDown, not a document listener, so two stacked dialogs never both react.
 * Without it a keyboard user tabs out of an open sheet into the page behind it, which is dimmed and inert to
 * a mouse but not to Tab.
 */
export function trapTab(e: ReactKeyboardEvent, panel: HTMLElement | null) {
  if (e.key !== 'Tab' || !panel) return;
  const list = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
  if (!list.length) { e.preventDefault(); panel.focus(); return; }
  const first = list[0];
  const last = list[list.length - 1];
  const at = document.activeElement;
  if (e.shiftKey && (at === first || at === panel)) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
}

/**
 * A bottom sheet, for the reader.
 *
 * `Modal` in ConfirmDialog.tsx is centred and sized for a form. The reader is the one immersive surface in
 * the app -- no shell, no nav -- and the two things you reach for there (jump to a page, jump to a chapter)
 * are one-handed, so they come up from the bottom edge where a thumb already is.
 *
 * `data-lenis-prevent` on the scroller is not optional: Lenis drives smooth scrolling for the whole app, and
 * without it a flick inside the sheet scrolls the chapter behind it instead.
 */
export function Sheet({ title, onClose, overBottomNav, action, footer, wrapTitle, lead, subtitle, expanded, initialFocus, children }: {
  title: string;
  onClose: () => void;
  /** Something small beside the close button: the (i) that opens the explainer, for instance. */
  action?: ReactNode;
  /**
   * A sheet about one thing that has a face: its picture before the title, and a muted line of facts under it -- an
   * extension's icon and "v1.4.79 · 6 languages · 12 series" (v0.53.0). The title is then a size larger. Without
   * either the header is exactly the one-line title every other sheet has.
   */
  lead?: ReactNode;
  subtitle?: ReactNode;
  /**
   * A row pinned under the scrolling body -- a form's Save, for one. It lives OUTSIDE the scroller on
   * purpose: a `sticky bottom-0` inside it sticks to the scrollport's edge, which on a phone is exactly
   * the band the bottom nav paints over (the nav is a root-level sibling above `main`), so a sticky Save
   * was permanently hidden there. Out here the same `overBottomNav` rule pads it clear of the bar.
   */
  footer?: ReactNode;
  /**
   * Clear the bottom nav bar as well as the safe area.
   *
   * ⚠️ Off by default because this was written for the reader, which hides the whole shell -- there is no
   * nav bar there to clear. Opened from a page that HAS one, the default padding puts the last rows of the
   * sheet underneath it: on the library's filters that made the final genre unreachable, on a phone, with
   * nothing on screen to suggest anything was missing. 5.75rem clears the bar and its bottom padding;
   * keep that clearance until lg, when BottomNav hides (including wider phones and unfolded screens).
   */
  overBottomNav?: boolean;
  /** Keep the panel at its maximum height while a list inside it is filtered. */
  expanded?: boolean;
  /** Opt into keyboard focus management, including returning focus to the opener on close. */
  initialFocus?: RefObject<HTMLElement | null>;
  /**
   * A title that is a phrase, not a name: it wraps onto a second line rather than being cut. The renumbering
   * plan's German "Nach Erscheinungsreihenfolge nummerieren" read "…numme…" at 390 px, its verb gone. Off by
   * default, so a long series title stays one line.
   */
  wrapTitle?: boolean;
  children: ReactNode;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // Whoever had focus when the sheet opened, read during the first render -- before a child's `autoFocus` can
  // take it -- and given it back when the sheet closes, so Escape does not drop a keyboard user on <body>.
  const opener = useRef<Element | null>(typeof document === 'undefined' ? null : document.activeElement);
  // A dialog on the notices' layer stack (lib/layers.ts). Only an `overBottomNav` sheet leaves the nav band
  // free; the reader's sheets run to the bottom edge, so they hand over their panel to be measured and the
  // notices rise above it instead of sitting on its last rows.
  useLayer('dialog', true, { navBandFree: !!overBottomNav, ref: overBottomNav ? undefined : panelRef });
  useEffect(() => {
    // An Escape a field inside already used -- a text row putting its edit back marks it handled (settings.tsx TextRow) --
    // is that and nothing more: closing on it too dropped the edit with the sheet (v0.86.0, the settings editors).
    // An opted-in first focus (upstream's initialFocus); the opener is given focus back by the fork's `opener` ref below.
    initialFocus?.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === 'Escape') onClose();
      else if (e.key === 'Tab' && initialFocus && panelRef.current) keepFocusIn(panelRef.current, e);
    };
    document.addEventListener('keydown', onKey);
    // Open where you already are. A `<select>` -- which the chapter sheet replaced -- scrolls to the
    // selected option for free; a scrollable div does not, so on chapter 180 of 200 this opened at
    // chapter 1 and the marked row was several screens down. `aria-current` is the contract.
    const here = bodyRef.current?.querySelector('[aria-current]');
    if (here) here.scrollIntoView({ block: 'center' });
    // Focus goes in: to a field the sheet opened with (a child's autoFocus has already put it there), else to
    // the first field, else to the panel itself so Tab starts at the top of it.
    const panel = panelRef.current;
    // Not on a phone: a field focused on open raises the keyboard over the sheet before it has been read.
    if (panel && !panel.contains(document.activeElement)) {
      (coarsePointer() ? panel : bodyRef.current?.querySelector<HTMLElement>('input:not([data-no-autofocus]), textarea, select') ?? panel).focus({ preventScroll: true });
    }
    const back = opener.current as HTMLElement | null;
    return () => { document.removeEventListener('keydown', onKey); back?.focus?.({ preventScroll: true }); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 backdrop-blur-xs" data-shell-sheet
      role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
      {/* The panel is a column: header, the one scroller, then the optional footer. Only the middle scrolls, so
          the footer stays put and the padding that clears the bottom nav is applied to whichever of the two
          is last. A sheet WITH a footer may take 85vh rather than 75: the footer's rows come out of the
          scroller's share, and at 390×667 the admin sources sheet's footer plus the nav padding left the
          scroller 179 px -- its second section began below the fold. */}
      <div
        ref={panelRef}
        tabIndex={-1}
        onKeyDown={(e) => trapTab(e, panelRef.current)}
        onClick={(e) => e.stopPropagation()}
        className={`glass outline-none flex w-full flex-col rounded-t-3xl border border-ink-700 pt-4
                   sm:mb-6 sm:max-w-xl sm:rounded-3xl ${expanded ? 'h-full' : ''} ${footer ? 'max-h-[85dvh]' : 'max-h-[75dvh]'} ${
                     overBottomNav
                       ? 'pb-[calc(5.75rem+env(safe-area-inset-bottom))] lg:pb-[max(1rem,env(safe-area-inset-bottom))]'
                       : 'pb-[max(1rem,env(safe-area-inset-bottom))]'
                   }`}
      >
        <div className={`mb-3 flex justify-between gap-3 px-4 ${lead || subtitle ? 'items-start' : 'items-center'}`}>
          {lead || subtitle ? (
            <div className="flex min-w-0 items-center gap-3.5">
              {lead}
              <div className="min-w-0">
                <h2 className="truncate font-display text-lg font-semibold leading-snug text-fog-50">{title}</h2>
                {subtitle && <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] text-fog-500">{subtitle}</div>}
              </div>
            </div>
          ) : (
            <h2 className={`min-w-0 ${wrapTitle ? 'line-clamp-2 break-words' : 'truncate'} font-display text-base font-semibold text-fog-50`}>{title}</h2>
          )}
          <span className="flex shrink-0 items-center gap-2">
            {action}
            <button onClick={onClose} aria-label={tr('Close')}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-ink-800/80 text-fog-300 sm:h-8 sm:w-8">
              <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
            </button>
          </span>
        </div>
        <div ref={bodyRef} data-lenis-prevent className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4">
          {children}
        </div>
        {footer && <div className="border-t border-ink-800/70 px-4 pt-3">{footer}</div>}
      </div>
    </div>
  );
}

/**
 * One automatic retry for an <img> the caller draws itself, plus a manual one after that.
 *
 * `Img` above already does this, but it is the wrong component for a reader page. `Img` owns its own box and
 * fades in over 700ms with a blur and a scale -- right for a cover appearing once on a shelf, wrong for the
 * ninth page of a webtoon sliding past under a thumb, and it would fight the exact height the reader has
 * already reserved from `page_dims`. So the behaviour is a hook and the markup stays with the caller.
 *
 * Reader pages were raw `<img>` with no `onError` at all: one 502 from the page endpoint and that page was a
 * broken-image glyph until the whole chapter was reloaded.
 *
 * The retry appends `r=<attempt>` because a browser that has cached the failed response would otherwise
 * serve it straight back. It changes no server-side cache key -- those are keyed on width -- so it does not
 * cost a fresh CBZ open.
 */
export function useImgRetry(src: string, autoTries = 1) {
  const [attempt, setAttempt] = useState(0);
  // A new page in the same slot must start from a clean slate, or a page that failed once leaves the next
  // one showing its retry button.
  useEffect(() => { setAttempt(0); }, [src]);
  const failed = attempt > autoTries;
  const shown = attempt === 0 ? src : `${src}${src.includes('?') ? '&' : '?'}r=${attempt}`;
  return {
    src: failed ? '' : shown,
    failed,
    onError: useCallback(() => setAttempt((a) => a + 1), []),
    retry: useCallback(() => setAttempt(0), []),
  };
}

/** Image with skeleton + fade-in + graceful fallback. */
export function Img({
  src,
  alt,
  className = '',
  imgClassName = '',
  fallbackSrc,
  altSrcs,
  errorFallback,
  onImageLoad,
  eager = false,
  instantIfReady = false,
  coverRefresh,
}: {
  src: string;
  alt: string;
  className?: string;
  /**
   * Classes for the inner <img>, not the wrapper. `className` lands on the positioning div, so an
   * `object-top` passed there is inert -- and a 2:3 cover cropped into a landscape box without it crops to
   * the middle of the artwork, which on a manga cover is reliably the part with no face and no title.
   */
  imgClassName?: string;
  /**
   * One retry before the broken-image glyph.
   *
   * Discover serves external covers through a same-origin proxy, because a cross-origin `<img>` is flaky in
   * a standalone iOS PWA -- but the proxy can 502 where the origin is fine. Without a second chance every
   * such cover is a grey box, which is why that page had four raw `<img onError>` blocks instead of using
   * this component at all.
   */
  fallbackSrc?: string;
  /**
   * Other covers of the same work, tried one after another when this one is missing or fails (Discover: a MangaDex card whose
   * cover will not load shows the one another source of the same title has). After `fallbackSrc`, which is the same cover direct.
   */
  altSrcs?: string[];
  /** Device Library can try a local chapter when the server image fails. */
  errorFallback?: ReactNode;
  onImageLoad?: (image: HTMLImageElement) => void;
  eager?: boolean;
  /** Show a cover that was ready at mount or shortly after it without replaying the sharpen-in. */
  instantIfReady?: boolean;
  /** Library pull count. Only failed thumbnails need another attempt on refresh. */
  coverRefresh?: number;
}) {
  // -1: the main cover; 0..n-1: the n-th other cover. A card with no cover of its own starts on the first other one.
  const [altIdx, setAltIdx] = useState(src || !altSrcs?.length ? -1 : 0);
  const [result, setResult] = useState<
    | { src: string; state: 'loaded' | 'instant' }
    | { src: string; state: 'waiting' | 'retry' | 'failed'; refresh: number | undefined }
  >();
  const [fallbackFor, setFallbackFor] = useState<string>();
  const fellBack = fallbackFor === src;
  const reduced = useReduceEffects();
  // A cover changed on this device (#242, lib/coverBust.ts) is fetched again, not read from the browser's day-long copy.
  // Read as the card renders, never subscribed to: a card drawn after the change has it, and the series page and the
  // editor follow the art version. A store subscription in every Img of a Library grid was the price of re-drawing the
  // few cards on screen at the moment of a change.
  const mainShown = withCoverBust(fellBack && fallbackSrc ? fallbackSrc : src);
  const shown = altIdx >= 0 && altSrcs?.[altIdx] ? withCoverBust(altSrcs[altIdx]) : mainShown;
  const state = result?.src === shown && (!('refresh' in result) || result.refresh === coverRefresh)
    ? result.state : undefined;
  const loaded = state === 'loaded' || state === 'instant';
  const error = state === 'failed' || (!src && !altSrcs?.length); // no src at all is the same broken tile as a src that 404s
  // On a transient failure, unmount the broken image and try the same cacheable URL
  // once after the initial burst. A new URL, a pull or leaving the grid cancels the timer.
  useEffect(() => {
    if (state !== 'waiting') return;
    const timer = setTimeout(() => setResult({ src: shown, state: 'retry', refresh: coverRefresh }), 500);
    return () => clearTimeout(timer);
  }, [state, shown, coverRefresh]);

  // A cache hit can already be decoded at commit, or the native gateway can deliver it a frame or two
  // later. Only time this image node. No cache of visited URLs, extra requests or timers for lazy cards.
  const mountedAt = useRef(0);
  const checkReady = useCallback((image: HTMLImageElement | null) => {
    if (!image) return;
    mountedAt.current = performance.now();
    if (image.complete && image.naturalWidth > 0) setResult({ src: shown, state: 'instant' });
  }, [shown]);
  const onLoad = () => {
    if (loaded) return;
    const instant = instantIfReady && performance.now() - mountedAt.current < 50;
    setResult({ src: shown, state: instant ? 'instant' : 'loaded' });
  };
  const setError = () => {
    if (altIdx < 0 && fallbackSrc && !fellBack && fallbackSrc !== src) { setFallbackFor(src); return; }
    // The next of the work's other covers, if there is one; the broken tile only once every cover has failed.
    if (altSrcs && altIdx + 1 < altSrcs.length) { setAltIdx(altIdx + 1); return; }
    const retry = coverRefresh != null && state !== 'retry';
    setResult({ src: shown, state: retry ? 'waiting' : 'failed', refresh: coverRefresh });
  };
  if (error && errorFallback) return <>{errorFallback}</>;
  // `relative` is only applied when the caller has not chosen a position of their own.
  //
  // Tailwind emits `.absolute` BEFORE `.relative`, and CSS resolves by stylesheet order, not by the order
  // of names in a class attribute. So `<Img className="absolute inset-0 h-full w-full">` silently stayed
  // relative, `h-full` had no definite parent height to resolve against, and the wrapper grew to the
  // image's natural size: a 112px card rendered 620px tall with its own content pushed out of sight. It
  // looks like a layout mistake in the caller and is not one.
  const positioned = /(^|\s)(absolute|fixed|sticky|static)(\s|$)/.test(className);
  return (
    <div className={`${positioned ? '' : 'relative'} overflow-hidden bg-ink-800 ${className}`}>
      {!loaded && !error && <div className="skeleton absolute inset-0" />}
      {error ? (
        <div className="flex h-full w-full items-center justify-center text-ink-500">
          <svg aria-hidden width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
            <rect x="3" y="3" width="18" height="18" rx="3" />
            <path d="m4 16 4-4 4 4 3-3 5 5" />
          </svg>
        </div>
      ) : state === 'waiting' ? null : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={shown}
          ref={instantIfReady ? checkReady : undefined}
          src={shown}
          alt={alt}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          onLoad={event => { onLoad(); onImageLoad?.(event.currentTarget); }}
          onError={setError}
          // Under Reduce effects (#71) a cover simply appears. The sharpen-in animates `filter`, which is
          // repainted every frame of its 700 ms on the main thread -- in Firefox in particular -- and while
          // a grid scrolls, covers land continuously, so there is always one in flight.
          className={`h-full w-full object-cover ${imgClassName} ${reduced || state === 'instant'
            ? (loaded ? 'opacity-100' : 'opacity-0')
            : `transition-all duration-700 ease-out ${loaded ? 'scale-100 opacity-100 blur-none' : 'scale-105 opacity-0 blur-md'}`}`}
        />
      )}
    </div>
  );
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-3 flex items-baseline justify-between px-4">
      <h2 className="font-display text-lg font-semibold tracking-tight text-fog-50">{children}</h2>
      {action}
    </div>
  );
}


/**
 * A thin bar. With a `label` it is a real progressbar for a screen reader ("Storage used"); without one it
 * is decoration, because the number beside it already says it.
 */
export function ProgressBar({ value, label }: { value: number; label?: string }) {
  const pct = Math.round(Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0)) * 100);
  return (
    <div className="h-1 w-full overflow-hidden rounded-full bg-ink-700"
      {...(label ? { role: 'progressbar', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': pct } : { 'aria-hidden': true })}>
      <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
    </div>
  );
}

/**
 * A rail card's width (UI refresh): it grows with the screen rather than staying 128 px on a 2560 px display. Shared by
 * SeriesCard and the skeleton that stands in for it, so a rail does not jump when its covers arrive.
 */
export const CARD_W = 'w-32 sm:w-36 lg:w-40 3xl:w-44';

export function CardSkeleton({ wide = false }: { wide?: boolean }) {
  return <div className={`skeleton shrink-0 rounded-2xl ${wide ? 'h-44 w-72' : `aspect-[2/3] ${CARD_W}`}`} />;
}

export function RailSkeleton({ wide = false }: { wide?: boolean }) {
  return (
    <div className="flex gap-3 overflow-x-hidden px-4 pb-3 pt-2">
      {Array.from({ length: 5 }).map((_, i) => (
        <CardSkeleton key={i} wide={wide} />
      ))}
    </div>
  );
}

/** Fade/slide a block in once mounted. */
export function Reveal({ children, delay = 0 }: { children: ReactNode; delay?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [show, setShow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setShow(true), delay);
    return () => clearTimeout(t);
  }, [delay]);
  return (
    <div ref={ref} className={`transition-all duration-700 ${show ? 'opacity-100 translate-y-0' : 'translate-y-3 opacity-0'}`}>
      {children}
    </div>
  );
}

/** The compact text-field look the small dialogs share (Add to collection, Edit chapter, list note, alt names).
 *  Only the box differs between callers, so size (width/padding) is added by the caller; every token here is a
 *  whole literal so Tailwind still sees it. */
export const FIELD_BASE = 'rounded-lg border border-ink-700 bg-ink-900/60 text-sm outline-hidden focus-visible:outline-accent focus-visible:outline-offset-0 transition focus:border-accent/60';
export const FIELD_CLS = `w-full px-3 py-2 text-fog-100 ${FIELD_BASE}`;

/** The dimmed, blurred scrim behind a centred dialog (Modal, the series editor, the command palette, the group sheet). */
export const BACKDROP_CLS = 'bg-ink-950/70 backdrop-blur-xs';

/**
 * A button that is either on or off, saying so through `aria-pressed`.
 * `chip` (default) is the filter/sort chip; `box` is the squarer choice button (reader settings, the role picker).
 * Any other button attribute (data-*, onClick, role) passes straight through.
 */
export function ToggleChip({ on, variant = 'chip', className = '', children, ...rest }: {
  on: boolean;
  variant?: 'chip' | 'box';
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className'> & { className?: string }) {
  const cls = variant === 'box'
    ? `border ${className} ${on ? 'border-accent bg-accent-soft text-accent' : 'border-ink-700 text-fog-300'}`
    : `chip ${className} ${on ? 'chip-active' : ''}`;
  return <button type="button" aria-pressed={on} {...rest} className={cls}>{children}</button>;
}

/** The placeholder shown while a query loads: a skeleton block announced as "Loading…". */
export function LoadingBlock({ className = '' }: { className?: string }) {
  return <div role="status" aria-label={tr('Loading…')} className={`skeleton ${className || 'h-24'}`} />;
}
