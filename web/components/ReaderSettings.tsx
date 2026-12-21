'use client';
import { useRef, useState, type ReactNode } from 'react';
import { ReaderPrefs } from '@/lib/readerPrefs';
import { COLUMN_WIDTH, TEXT_COMFORT, type DevicePrefs } from '@/lib/readerDevice';
import { PAGE_TONES, PAGE_TONE_LABEL, type PageTone } from '@/lib/readerTone';
import type { AutoGuess } from '@/lib/readerAuto';
import { seriesTypeKey } from '@/lib/seriesTypes';
import { tapZone, type TapLayout } from '@/lib/readerGesture';
import { Disclosure } from './settings';
import { ReaderKeys } from './ReaderKeys';
import { IcStar, IcX } from './icons';
import { Switch } from './Switch';
import { LOCALES, t as tr } from '@/lib/i18n';
import { activeLocale } from '@/lib/format';
import { useLayer } from '@/lib/layers';
import { INCOGNITO_TEXT } from '@/lib/incognito';
import { useIncognito } from './IncognitoBanner';
import { useToast } from './Toast';

/**
 * A tap layout drawn as the 3 x 3 grid it divides the page into (v0.61.0): shaded where a tap goes back, lit where it
 * goes on, plain where it shows the controls. Still -- a picture of the zones, not a demonstration of them. Paged mode's
 * zones; Automatic in the webtoon column turns nothing, as the help line under them says.
 * ⚠️ `dir="ltr"`, and `rtlTrack`: the edges are PHYSICAL -- the left of the screen is the left under the Arabic
 * interface too -- and on a right-to-left track the left edge goes ON, so the picture says what a tap will do here.
 */
function TapSketch({ layout, rtlTrack }: { layout: TapLayout; rtlTrack: boolean }) {
  return (
    <span aria-hidden dir="ltr" className="grid grid-cols-3 gap-px overflow-hidden rounded-[3px] border border-ink-600">
      {Array.from({ length: 9 }, (_, i) => {
        const z = tapZone((i % 3) * 10 + 5, Math.floor(i / 3) * 10 + 5, 30, 30, layout, 'paged');
        const back = z === 'prev' || (z === 'back' && !rtlTrack) || (z === 'forward' && rtlTrack);
        const on = z === 'next' || (z === 'forward' && !rtlTrack) || (z === 'back' && rtlTrack);
        return <span key={i} className={`h-2.5 w-3 ${back ? 'bg-fog-500' : on ? 'bg-accent' : 'bg-ink-800'}`} />;
      })}
    </span>
  );
}

/** Where a row's setting is kept: the open series (its own look), this device, or -- no tag -- your default for every title. */
type Scope = 'series' | 'device';

/** The small tag beside a row's name that says where its setting is kept. Plain text, 12 px, never a pill. */
function ScopeTag({ of }: { of: Scope }) {
  return (
    <span data-scope={of} className="shrink-0 rounded border border-ink-600 px-1.5 text-xs font-normal leading-5 text-fog-400">
      {of === 'series' ? tr('This series') : tr('This device')}
    </span>
  );
}

function Row({ label, scope, children }: { label: string; scope?: Scope; children: ReactNode }) {
  return (
    <div className="py-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-fog-200">{label}</span>
        {scope && <ScopeTag of={scope} />}
      </div>
      {children}
    </div>
  );
}

/** A switch on one line, its name, where it is kept, and its help under it. */
function SwitchLine({ label, scope, on, onChange, help, children, data }: {
  label: string; scope?: Scope; on: boolean; onChange: (v: boolean) => void; help?: string; children?: ReactNode; data?: string;
}) {
  return (
    <div className="py-3" data-row={data}>
      <div className="flex items-center justify-between gap-3">
        <span className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-medium text-fog-200">{label}{scope && <ScopeTag of={scope} />}</span>
        <Switch on={on} onChange={onChange} label={label} />
      </div>
      {help && <p className="mt-1 text-xs leading-snug text-fog-500">{help}</p>}
      {children}
    </div>
  );
}

/** One of the sheet's three parts: Page, Navigation, Advanced. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-2 border-t border-ink-800 pt-3" data-reader-section={title}>
      <h4 className="text-xs font-semibold uppercase tracking-[0.16em] text-fog-400">{title}</h4>
      {children}
    </section>
  );
}

const choice = (on: boolean) => `rounded-2xl border py-3 text-sm ${on ? 'border-accent bg-accent-soft text-accent' : 'border-ink-700 text-fog-300'}`;

/**
 * The reader's sheet (2026-12-02): three parts -- Page, Navigation, Advanced -- in place of some thirty rows in one list, with
 * what is changed most (brightness, direction, fit, page tone) first, and each row tagged with where it is kept: "This series"
 * (the open title's own look: changing it here pins it to the series), "This device" (this browser only), or no tag (your
 * default for every title, the same setting as Profile → Reading).
 */
export function ReaderSettings({
  prefs,
  set,
  tone,
  onTone,
  spreadShift = false,
  onSpreadShift,
  translate = false,
  onTranslate,
  translateAll = false,
  onTranslateAll,
  device,
  setDevice,
  autoApplied,
  padConnected = false,
  rtlTrack = false,
  inSeries = true,
  autoOn = false,
  onAuto,
  chapterStarred,
  onStarChapter,
  seriesLook = false,
  onResetSeries,
  shuffleSkip,
  spreadChoices = [],
  onClose,
  libraryName,
  onLibraryDefault,
  sourceName,
  sourceDefault,
  onSourceDefault,
}: {
  prefs: ReaderPrefs;
  set: (p: Partial<ReaderPrefs>) => void;
  /** Page tone (lib/readerTone.ts): the theme and this device's filter as one choice, and how to make it. */
  tone: PageTone;
  onTone: (t: PageTone) => void;
  /** double spreads shifted by one page for this title, and how to change it (remembered per title). */
  spreadShift?: boolean;
  onSpreadShift?: (v: boolean) => void;
  /**
   * Translated pages (v0.85.0) for this title, and how to change it (remembered per title). Absent while the server does
   * not offer it: an admin has not downloaded the engine, or it is off.
   */
  translate?: boolean;
  onTranslate?: (v: boolean) => void;
  /**
   * #519, opt-in under Translate pages: also the text outside speech bubbles (captions, an artbook's names, a contents
   * page) for this title. Off by default; remembered per title like Translate pages.
   */
  translateAll?: boolean;
  onTranslateAll?: (v: boolean) => void;
  /** This device's own settings (v0.61.0, lib/readerDevice.ts): kept in this browser, never synced. */
  device: DevicePrefs;
  setDevice: (p: Partial<DevicePrefs>) => void;
  /** The mode the automatic pick chose for this title, and why; null when the mode is not the pick's. */
  autoApplied?: AutoGuess | null;
  /** Whether a game controller is connected now (lib/useGamepad.ts), for the controller's bindings. */
  padConnected?: boolean;
  /** Whether the paged track runs right to left now: its left edge then turns ON (the tap sketches say so). */
  rtlTrack?: boolean;
  /** A title is open: a change to its look is pinned to it, and its rows say "This series". */
  inSeries?: boolean;
  /** Auto-scroll (or auto-advance) switched on here, so it starts by itself when a chapter opens; and the switch. */
  autoOn?: boolean;
  onAuto?: (on: boolean) => void;
  /** The chapter's star (R4): undefined while no chapter is open. */
  chapterStarred?: boolean;
  onStarChapter?: () => void;
  /** R3: the series holds a look of its own, and the way back to the defaults. */
  seriesLook?: boolean;
  onResetSeries?: () => void;
  /** Shuffle reading's "Different series" (components/ShuffleSkip.tsx), while shuffle is on. */
  shuffleSkip?: ReactNode;
  /**
   * v0.89.0 (#262): what may be done about the page being read -- merge it with the page on its left or right, take a
   * pair apart, give a pair back to the detector (lib/spreadMarks.ts). Empty where nothing may: the reader decides.
   */
  spreadChoices?: ReadonlyArray<{ key: string; label: string; side?: 'left' | 'right'; onSelect: () => void }>;
  onClose: () => void;
  /** The library the series is in, named for the admin's key (#235). Absent for a member: only an admin is told it. */
  libraryName?: string;
  /** Save the current mode, pages per view and direction as that library's reading defaults, for every account. */
  onLibraryDefault?: () => void;
  /** The source this chapter came from, named for the button. Absent for a copy with no source on record. */
  sourceName?: string;
  /** Whether that source already has a default saved, which decides what the button offers. */
  sourceDefault?: boolean;
  /** Save the current mode, pages per view and direction as that source's default, or clear it when `false` is passed. */
  onSourceDefault?: (save: boolean) => void;
}) {
  // A sheet on the notices' layer stack (lib/layers.ts). It runs to the bottom edge, so it does not leave the
  // nav band free -- the reader has no nav there anyway -- and its panel is measured, so a notice rises above
  // it rather than covering its last rows.
  const panelRef = useRef<HTMLDivElement>(null);
  useLayer('dialog', true, { ref: panelRef });
  // The library key's question is open (#235): the key saves for every account, so it asks first.
  const [askLibrary, setAskLibrary] = useState(false);
  // v0.61.0: Incognito reading, the account's switch (lib/incognito.ts) -- here because the reader is where it is wanted.
  const incognito = useIncognito();
  const toast = useToast();
  const look: Scope | undefined = inSeries ? 'series' : undefined;
  const paged = prefs.mode === 'paged';
  // Collapse folds a repeated page into a thin band of the webtoon column; a paged slide is a whole screen, so there it
  // would only be shown -- Paged offers Show all and Hide, and a stored Collapse shows as Show all there.
  const junkShown = paged && prefs.junkPages === 'collapse' ? 'show' : prefs.junkPages;
  return (
    // No motion (2026-12-02): the sheet is there at once, and gone at once.
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      {/* Capped and scrollable: with the reading-direction and this-source rows, the sheet outgrew a short
          phone and pushed its first rows off the top. */}
      <div
        ref={panelRef}
        role="dialog" aria-modal="true" aria-label={tr('Reader')}
        data-lenis-prevent
        className="absolute inset-x-0 bottom-0 max-h-[85dvh] overflow-y-auto overscroll-contain rounded-t-4xl border-t border-ink-700 bg-ink-900/95 px-5 pt-4 backdrop-blur-xl pb-[max(1.5rem,calc(env(safe-area-inset-bottom)+1rem))]"
      >
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-ink-600" />
        <div className="mb-1 flex items-center justify-between">
          <h3 className="font-display text-lg font-semibold">{tr('Reader')}</h3>
          <button onClick={onClose} aria-label={tr('Close')} className="-m-2 grid h-11 w-11 place-items-center text-fog-500"><IcX width={20} height={20} /></button>
        </div>

        {/* This chapter: its star (R4 -- reachable on a phone, whose top bar has no room for it) and, while shuffle reading,
            another series -- labelled, and here rather than beside the settings key, where a near miss left the series. */}
        {(chapterStarred !== undefined && onStarChapter) || shuffleSkip ? (
          <div className="flex flex-wrap gap-2 pb-3" data-reader-chapter-actions>
            {chapterStarred !== undefined && onStarChapter && (
              <button type="button" onClick={onStarChapter} aria-pressed={chapterStarred} data-sheet-chapter-star
                className={`flex min-h-11 items-center gap-2 rounded-2xl border px-3.5 text-sm ${chapterStarred ? 'border-accent bg-accent-soft text-accent' : 'border-ink-700 text-fog-200'}`}>
                <IcStar width={16} height={16} fill={chapterStarred ? 'currentColor' : 'none'} />
                {chapterStarred ? tr('Starred chapter') : tr('Star this chapter')}
              </button>
            )}
            {shuffleSkip}
          </div>
        ) : null}

        {/* R3: a series set up in the reader keeps its own look, and the profile's defaults stop reaching it -- said, with the
            way back. */}
        {seriesLook && onResetSeries && (
          <div className="mb-2 rounded-2xl border border-ink-700/70 bg-ink-850/60 p-3" data-series-look>
            <p className="text-xs leading-snug text-fog-400">
              {tr('This series has its own mode, page tone, pages per view or direction, so your defaults do not reach it.')}
            </p>
            <button type="button" onClick={onResetSeries} data-series-reset
              className="mt-2 w-full rounded-2xl border border-ink-700 py-2.5 text-sm text-fog-200">{tr('Reset this series to my defaults')}</button>
          </div>
        )}

        <Section title={tr('Page')}>
          <Row label={`${tr('Brightness')} · ${Math.round(prefs.brightness * 100)}%`}>
            <input type="range" min={0.25} max={1} step={0.05} value={prefs.brightness}
              aria-label={tr('Brightness')}
              onChange={(e) => set({ brightness: Number(e.target.value) })}
              className="w-full accent-[rgb(var(--accent))]" />
          </Row>

          {paged && (
            <Row label={tr('Reading direction')} scope={look}>
              <div className="grid grid-cols-3 gap-2">
                {([['series', tr('Series default')], ['ltr', tr('Left to right')], ['rtl', tr('Right to left')]] as const).map(([v, label]) => (
                  <button key={v} onClick={() => set({ pagedDirection: v })} className={`${choice(prefs.pagedDirection === v)} px-1`}>{label}</button>
                ))}
              </div>
            </Row>
          )}

          {/* The webtoon column's Fit (Fit width / Original) is gone (2026-12-02): it changed nothing below 860 px and did
              what Column width does above it. Paged keeps Page fit. */}
          {paged && (
            <Row label={tr('Page fit')}>
              <div className="grid grid-cols-2 gap-2">
                {[false, true].map((width) => (
                  <button key={String(width)} aria-pressed={prefs.pagedFitWidth === width}
                    onClick={() => set({ pagedFitWidth: width })} className={choice(prefs.pagedFitWidth === width)}>
                    {tr(width ? 'Fit width' : 'Whole page')}
                  </button>
                ))}
              </div>
              {prefs.pagedFitWidth && <p className="mt-2 text-xs text-fog-500">{tr('Scroll vertically within each page. Swipe sideways to turn the page.')}</p>}
            </Row>
          )}

          {/* #461: slide or jump when a page turns, on this device. On until switched off: every turn glides, as it always
              did. E-ink jumps whatever this says. */}
          <SwitchLine label={tr('Page turn animation')} scope="device" on={device.pageAnimation} onChange={(pageAnimation) => setDevice({ pageAnimation })}
            help={tr('Off, a page turn jumps instead of sliding. The colour filter is not touched.')} />

          {/* Page tone (lib/readerTone.ts): the theme and the colour filter as one row. */}
          <Row label={tr('Page tone')} scope={look}>
            <div className="grid grid-cols-3 gap-2" data-page-tone>
              {PAGE_TONES.map((t) => (
                <button key={t} type="button" aria-pressed={tone === t} onClick={() => onTone(t)} data-tone={t}
                  className={`${choice(tone === t)} px-1`}>{tr(PAGE_TONE_LABEL[t])}</button>
              ))}
            </div>
            <p className="mt-2 text-xs leading-snug text-fog-500">{tr('Over the pages only. Invert and E-ink are kept for this device; E-ink also turns pages without sliding.')}</p>
          </Row>

          <Row label={tr('Mode')} scope={look}>
            <div className="grid grid-cols-2 gap-2">
              {(['vertical', 'paged'] as const).map((m) => (
                <button key={m} onClick={() => set({ mode: m })} className={choice(prefs.mode === m)}>
                  {m === 'vertical' ? tr('Webtoon (scroll)') : tr('Paged (swipe)')}
                </button>
              ))}
            </div>
          </Row>
          {/* v0.61.0: Webtoon or Paged picked for each series from its pages and its type, where neither the series nor its
              source has a mode of its own. Every title, synced. Says what it picked for this one, and why. */}
          <div className="flex items-center justify-between gap-3 pb-3">
            <span className="text-sm font-medium text-fog-200">{tr('Pick the mode for each series')}</span>
            <Switch on={prefs.autoMode} onChange={(autoMode) => set({ autoMode })} label={tr('Pick the mode for each series')} />
          </div>
          {autoApplied && (
            <p data-auto-mode={autoApplied.mode} className="-mt-1 pb-3 text-xs leading-snug text-fog-500">
              {(() => {
                const mode = autoApplied.mode === 'vertical' ? tr('Webtoon (scroll)') : tr('Paged (swipe)');
                if (autoApplied.reason === 'strips') return tr('Picked for this series: {mode} · long strips', { mode });
                if (autoApplied.reason === 'rtl') return tr('Picked for this series: {mode} · right to left', { mode });
                return tr('Picked for this series: {mode} · {type}', { mode, type: tr(seriesTypeKey(autoApplied.reason)) });
              })()}
            </p>
          )}

          {paged && (
            <Row label={tr('Pages per view')} scope={look}>
              <div className="grid grid-cols-2 gap-2">
                <button onClick={() => set({ spread: false })} className={choice(!prefs.spread)}>{tr('Single')}</button>
                <button onClick={() => set({ spread: true })} className={choice(prefs.spread)}>{tr('Double spread')}</button>
              </div>
              {prefs.spread && onSpreadShift && (
                <label data-spread-shift className="mt-3 flex items-start gap-3 text-sm text-fog-300">
                  <input type="checkbox" checked={spreadShift} onChange={(e) => onSpreadShift(e.target.checked)}
                    className="mt-0.5 size-4 accent-[rgb(var(--accent))]" />
                  <span>{tr('Shift pairs by one page')}
                    <span className="mt-0.5 block text-xs leading-relaxed text-fog-500">{tr('For chapters whose first page is not a cover: the first page is paired with the second, so the spreads line up. Remembered for this title.')}</span>
                  </span>
                </label>
              )}
            </Row>
          )}

          {!paged && (
            <>
              {/* #233: a share of the column's width, on this device: a wide monitor wants a narrow strip, the phone beside it
                  the whole width. 100 % is the column as it always was. */}
              <Row label={`${tr('Column width')} · ${device.columnWidth}%`} scope="device">
                <input type="range" min={COLUMN_WIDTH.min} max={COLUMN_WIDTH.max} step={COLUMN_WIDTH.step} value={device.columnWidth}
                  aria-label={`${tr('Column width')} · ${tr('This device')}`} aria-valuetext={`${device.columnWidth}%`}
                  onChange={(e) => setDevice({ columnWidth: Number(e.target.value) })}
                  className="w-full accent-[rgb(var(--accent))]" data-reader-width />
                <p className="mt-2 text-xs leading-snug text-fog-500">{tr('How wide the column of pages is: narrower for a wide screen.')}</p>
              </Row>
              <Row label={`${tr('Page gap')} · ${prefs.gap}px`}>
                <input type="range" min={0} max={40} step={2} value={prefs.gap}
                  aria-label={tr('Page gap')}
                  onChange={(e) => set({ gap: Number(e.target.value) })}
                  className="w-full accent-[rgb(var(--accent))]" />
              </Row>
            </>
          )}

          {/* v0.61.0. Both modes, every title (synced with the account). On a screen held upright only: a spread on a phone
              held sideways, or on a computer, fits as it is. */}
          <Row label={tr('Wide pages')}>
            <div className="grid grid-cols-3 gap-2">
              {([['whole', tr('Whole')], ['split', tr('Split')], ['rotate', tr('Rotate')]] as const).map(([v, label]) => (
                <button key={v} type="button" aria-pressed={prefs.widePages === v} onClick={() => set({ widePages: v })} className={choice(prefs.widePages === v)}>{label}</button>
              ))}
            </div>
            <p className="mt-2 text-xs leading-snug text-fog-500">
              {tr('On a screen held upright, a double-page spread can be split into its two pages, or turned on its side to fill the screen.')}
            </p>
          </Row>

          {/* Every title. Collapse only where it does something: the webtoon column folds a page to a band of itself; a paged
              slide is a whole screen, so Paged offers Show all and Hide (a stored Collapse shows there as Show all). */}
          <Row label={tr('Repeated pages')}>
            <div className={`grid ${paged ? 'grid-cols-2' : 'grid-cols-3'} gap-2`} data-repeated-pages>
              <button onClick={() => set({ junkPages: 'show' })} aria-pressed={junkShown === 'show'} className={choice(junkShown === 'show')}>{tr('Show all')}</button>
              {!paged && <button onClick={() => set({ junkPages: 'collapse' })} aria-pressed={junkShown === 'collapse'} className={choice(junkShown === 'collapse')}>{tr('Collapse')}</button>}
              <button onClick={() => set({ junkPages: 'hide' })} aria-pressed={junkShown === 'hide'} className={choice(junkShown === 'hide')}>{tr('Hide')}</button>
            </div>
            <p className="mt-2 text-xs leading-snug text-fog-500">
              {paged
                ? tr('Credit pages and adverts repeat in every chapter. Hide takes them out of the chapter. (In Webtoon mode they can also be folded down to a thin line.)')
                : tr('Credit pages and adverts repeat in every chapter. Collapse folds them down to a line you can scroll past or tap to open; hide takes them out of the chapter altogether.')}
            </p>
          </Row>
        </Section>

        <Section title={tr('Navigation')}>
          {/* v0.61.0: where a tap turns the page, on this device. Automatic is the reader as it always was. */}
          <Row label={tr('Tap zones')} scope="device">
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {([['auto', tr('Automatic')], ['edges', tr('Edges')], ['lshape', tr('L shape')], ['kindle', tr('Kindle-style')], ['off', tr('Off')]] as [TapLayout, string][]).map(([v, label]) => (
                <button key={v} type="button" aria-pressed={device.tapLayout === v} onClick={() => setDevice({ tapLayout: v })}
                  className={`flex flex-col items-center gap-1.5 rounded-2xl border px-1 py-2.5 text-xs ${device.tapLayout === v ? 'border-accent bg-accent-soft text-accent' : 'border-ink-700 text-fog-300'}`}>
                  <TapSketch layout={v} rtlTrack={rtlTrack} />
                  {label}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs leading-snug text-fog-500">
              {tr('Where a tap turns the page: the shaded part goes back, the lit part goes on, the rest shows the controls. Automatic turns pages in Paged mode only. Panel view follows it too.')}
            </p>
          </Row>

          {/* #232: a tap on one page of a pair brings it into frame, on this device. Off until chosen. */}
          {paged && (
            <SwitchLine label={tr('Tap a page of a pair to see it alone')} scope="device"
              on={device.tapFocus} onChange={(tapFocus) => setDevice({ tapFocus })}
              help={tr('On two pages side by side, a tap on one shows it alone, and turning toward the other shows that one. Taps beside the pages still do what Tap zones says.')} />
          )}

          {/* Panel view: a page read one panel at a time, on this device. Off until chosen: every page whole, as it always was. */}
          {paged && (
            <SwitchLine label={tr('Panel view')} scope="device" on={device.panelView} onChange={(panelView) => setDevice({ panelView })}
              help={tr('Reads a comic or manga page one panel at a time, each filling the screen, right to left for manga. A tap where Tap zones turns the page steps through the panels and then turns the page; the middle shows the controls and a double tap shows the whole page. A splash page, a layout with no clear gutters, or a page the server has not looked at yet is shown whole.')}>
              {device.panelView && (
                <div className="mt-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm font-medium text-fog-200">{`${tr('Comfortable text size')} · ${device.textComfort} px`}</span>
                  </div>
                  <input type="range" min={TEXT_COMFORT.min} max={TEXT_COMFORT.max} step={TEXT_COMFORT.step} value={device.textComfort}
                    aria-label={`${tr('Comfortable text size')} · ${tr('This device')}`} aria-valuetext={`${device.textComfort} px`}
                    onChange={(e) => setDevice({ textComfort: Number(e.target.value) })}
                    className="mt-2 w-full accent-[rgb(var(--accent))]" data-reader-text-comfort />
                  <p className="mt-1 text-xs leading-snug text-fog-500">
                    {tr('How tall a letter is when it reads without effort on this screen. A panel zooms in only as far as the lettering needs to get there, and a page that is legible already is not zoomed at all. Larger means more zoom.')}
                  </p>
                </div>
              )}
            </SwitchLine>
          )}

          {/* Auto-scroll: on or off here; its speed has one home, the bar's − and + while it runs (R1, 2026-12-02). On here,
              it starts by itself whenever a chapter opens; K starts a run for now only. */}
          {onAuto && (
            <SwitchLine data="auto" label={paged ? tr('Auto-advance') : tr('Auto-scroll')} on={autoOn} onChange={onAuto}
              help={paged
                ? tr('Turns the page by itself, starting whenever a chapter opens. Set the speed with − and + on its bar while it runs. K starts or pauses it for now only.')
                : tr('Scrolls by itself, starting whenever a chapter opens. Set the speed with − and + on its bar while it runs. K starts or pauses it for now only.')} />
          )}

          {/* v0.61.0: the keys and a game controller, on this device. Folded: most readers never change them. */}
          <div className="py-3">
            <Disclosure label={`${tr('Keys and controller')} · ${tr('This device')}`}>
              <ReaderKeys mode={prefs.mode} keys={device.keys} pad={device.pad} padConnected={padConnected}
                onKeys={(keys) => setDevice({ keys })} onPad={(pad) => setDevice({ pad })} />
            </Disclosure>
          </div>
        </Section>

        <Section title={tr('Advanced')}>
          {/* v0.85.0: only on a server whose admin downloaded the translation engine and turned it on. This title only. */}
          {onTranslate && (
          <div className="py-3" data-reader-translate>
            <div className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-sm font-medium text-fog-200">{tr('Translate pages')}{inSeries && <ScopeTag of="series" />}</span>
              <Switch on={translate} onChange={onTranslate} label={tr('Translate pages')} />
            </div>
            <p className="mt-1 text-xs leading-snug text-fog-500">
              {tr('The server reads the speech bubbles and writes them in {language}, a page every few seconds from the one you are on. Remembered for this title.',
                { language: LOCALES.find((l) => l.code === activeLocale())?.name ?? 'English' })}
            </p>
            {translate && onTranslateAll && (
              <div className="mt-3" data-reader-translate-all>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm text-fog-200">{tr('Also translate text outside speech bubbles')}</span>
                  <Switch on={translateAll} onChange={onTranslateAll} label={tr('Also translate text outside speech bubbles')} />
                </div>
                <p className="mt-1 text-xs leading-snug text-fog-500">
                  {tr('For artbooks, captions and contents pages: fainter and shorter text is read too, sound effects included. Pages are translated again in this mode.')}
                </p>
              </div>
            )}
          </div>
          )}

          {/* #229. Off by default; every title, synced. Paged mode only: the webtoon column shows pages one under another. */}
          {paged && (
            <div className="py-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-medium text-fog-200">{tr('Join split double pages')}</span>
                <Switch on={prefs.joinSplit} onChange={(joinSplit) => set({ joinSplit })} label={tr('Join split double pages')} />
              </div>
              <p className="mt-1 text-xs leading-snug text-fog-500">
                {tr('Shows two pages that a source cut from one double-page spread as that spread, in Paged mode. The server looks for them when a chapter is first opened, so they join a moment later. On a screen held upright, Wide pages applies to them.')}
              </p>
              {/* v0.89.0 (#262): the page being read, by hand. The keys sit as the pages do -- the left one on the left in
                  any language, so the grid is laid out left to right and each label keeps its own direction. */}
              {spreadChoices.length > 0 && (
                <div className="mt-3 rounded-2xl border border-ink-700/70 bg-ink-850/60 p-3" data-spread-choices>
                  <p className="text-xs font-medium text-fog-300">{tr('This page')}</p>
                  {/* A key with no side takes the whole row; a merge takes the column of its side, alone or not. */}
                  <div dir="ltr" className="mt-2 grid grid-cols-2 gap-2">
                    {spreadChoices.map((o) => (
                      <button key={o.key} type="button" onClick={o.onSelect} data-spread-choice={o.key} data-side={o.side}
                        className={`rounded-xl border border-ink-700 px-2 py-2.5 text-sm text-fog-200 hover:border-accent hover:text-accent ${
                          o.side === 'right' ? 'col-start-2' : o.side === 'left' ? 'col-start-1' : 'col-span-2'}`}>
                        <span dir="auto">{o.label}</span>
                      </button>
                    ))}
                  </div>
                  <p className="mt-2 text-xs leading-snug text-fog-500">
                    {tr('For when the server joined two pages that are not one picture, or missed two that are. Saved for your account only.')}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* v0.61.0. Off by default; every title, synced. The margins are measured from each page's own pixels. */}
          <SwitchLine label={tr('Crop page borders')} on={prefs.cropBorders} onChange={(cropBorders) => set({ cropBorders })}
            help={tr('Trims the blank margins around scanned pages. In Webtoon mode only the sides are trimmed, by the same amount for a whole chapter.')} />

          {/* #234, once "Fit pages to my screen": what size the pages are DOWNLOADED at, on this device -- not how they are
              laid out, so it is here and not with the page's own rows. Off until chosen: every page as scanned. */}
          <div className="py-3" data-load-at-screen-size>
            <div className="flex items-center justify-between gap-3">
              <span className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-medium text-fog-200">{tr('Load pages at screen size')}<ScopeTag of="device" /></span>
              <Switch on={device.fitPages} onChange={(fitPages) => setDevice({ fitPages })} label={tr('Load pages at screen size')} />
            </div>
            <p className="mt-1 text-xs leading-snug text-fog-500">
              {tr('Each page is downloaded at the size this screen shows it instead of as scanned: less data and memory on a phone or a slow connection. Zooming in fetches a sharper copy.')}
            </p>
          </div>

          {/* #170: the cover's colour across the top and bottom of the screen. Every title, the same setting as Profile → Reading. */}
          <SwitchLine label={tr('Cover colour at the edges')} on={prefs.coverEdges} onChange={(coverEdges) => set({ coverEdges })} />
          <div className="py-3" data-reader-incognito>
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-medium text-fog-200">{tr(INCOGNITO_TEXT[0])}</span>
              <Switch on={incognito.on} label={tr(INCOGNITO_TEXT[0])}
                onChange={(on) => { incognito.set(on).catch(() => toast(tr('Could not save'), 'error')); }} />
            </div>
            <p className="mt-2 text-xs leading-snug text-fog-500">{tr(INCOGNITO_TEXT[1])}</p>
          </div>

          {/*
            One source is a good proxy for one FORMAT: a webtoon source wants continuous vertical scroll, a
            manga source wants paged right-to-left. Pinning the current look to the source fixes every title
            from it at once, instead of the global default being wrong for half the library or each series
            having to be corrected by hand. A series you have already adjusted still wins over this.
          */}
          {/*
            A library's reading defaults (#235) reach EVERY account that opens a series filed there, so the key asks first --
            inside the sheet, like every question here: a ConfirmDialog is z-50, under this sheet. What it saves is the
            content's look (mode, pages per view, direction); the page tone stays each reader's own -- as a source's does
            since 2026-12-02, so the two keys save the same thing.
            Reintroduce the one-tap save: readerSourcePrefs.test.ts "the library key asks first" fails.
          */}
          {libraryName && onLibraryDefault && (
            <Row label={tr('This library')}>
              {!askLibrary ? (
                <button onClick={() => setAskLibrary(true)} className="w-full rounded-2xl border border-ink-700 py-3 text-sm text-fog-300" data-library-default>
                  {tr('Use these settings for every series in {library}', { library: libraryName })}
                </button>
              ) : (
                <div data-library-default-ask>
                  <p className="text-xs leading-snug text-fog-400">
                    {tr('Every account that opens a series in {library} gets this mode, pages per view and direction, unless the series or its source has its own.', { library: libraryName })}
                  </p>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <button onClick={() => { setAskLibrary(false); onLibraryDefault(); }} data-library-default-save
                      className="rounded-2xl border border-accent bg-accent-soft py-3 text-sm text-accent">{tr('Save for everyone')}</button>
                    <button onClick={() => setAskLibrary(false)}
                      className="rounded-2xl border border-ink-700 py-3 text-sm text-fog-300">{tr('Cancel')}</button>
                  </div>
                </div>
              )}
            </Row>
          )}
          {sourceName && onSourceDefault && (
            <Row label={tr('This source')}>
              <div className="grid gap-2">
                <button onClick={() => onSourceDefault(true)}
                  className="rounded-2xl border border-ink-700 py-3 text-sm text-fog-300" data-source-default>
                  {tr('Use this mode, pages per view and direction for everything from {source}', { source: sourceName })}
                </button>
                {sourceDefault && (
                  <button onClick={() => onSourceDefault(false)}
                    className="rounded-2xl border border-ink-700 py-2.5 text-sm text-fog-400">
                    {tr('Forget the default for {source}', { source: sourceName })}
                  </button>
                )}
              </div>
            </Row>
          )}
          {((libraryName && onLibraryDefault) || (sourceName && onSourceDefault)) && (
            <p className="-mt-1 pb-2 text-xs leading-snug text-fog-500" data-defaults-note>
              {tr('A series with its own look (one you have changed here) keeps it; Reset this series to my defaults hands it back.')}
            </p>
          )}
        </Section>
      </div>
    </div>
  );
}
