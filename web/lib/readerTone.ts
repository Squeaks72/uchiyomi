// Page tone (2026-12-02): ONE row in the reader for what used to be two -- Theme (Original / Paper / Sepia / Gray, the
// account's and the series' look, lib/readerPrefs.ts `theme`) and Colour filter (None / Invert / Grayscale / E-ink, this
// device's, lib/readerDevice.ts `colorFilter`). Grayscale and Gray said the same thing twice, and a page could be both
// sepia and inverted at once, which nobody wanted.
//
// Nothing stored changes shape, so no setting is lost and an older build reads this one's rows:
//  - Original, Paper, Sepia and Gray are still the `theme`: synced, a title's look (pinned to the series in the reader).
//  - Invert and E-ink are still the device's `colorFilter`: an e-ink tablet wants E-ink, the phone beside it does not.
//    While one is on, the theme is not drawn under it: the row is one choice, and the page shows that choice.
//  - A device left on the old Grayscale filter shows as Gray here and keeps drawing as it did, until another tone is chosen.
import type { ReaderTheme } from './readerPrefs';
import type { ColorFilter } from './readerDevice';

export type PageTone = 'original' | 'paper' | 'sepia' | 'gray' | 'invert' | 'eink';
export const PAGE_TONES: readonly PageTone[] = ['original', 'paper', 'sepia', 'gray', 'invert', 'eink'];
export const PAGE_TONE_LABEL: Record<PageTone, string> = {
  original: 'Original', paper: 'Paper', sepia: 'Sepia', gray: 'Gray', invert: 'Invert', eink: 'E-ink',
};

/** The tones kept on this device (the colour filter); the rest follow the account and the series. */
export function isDeviceTone(t: PageTone): t is 'invert' | 'eink' {
  return t === 'invert' || t === 'eink';
}

/** The tone the row shows for a theme and this device's filter. */
export function pageToneOf(theme: ReaderTheme, filter: ColorFilter): PageTone {
  if (filter === 'invert' || filter === 'eink') return filter;
  if (filter === 'grayscale') return 'gray';
  return theme === 'amoled' ? 'original' : theme;
}

/** The theme actually drawn: none under a device filter, so the row's one choice is what the page shows. */
export function drawnTheme(theme: ReaderTheme, filter: ColorFilter): ReaderTheme {
  return filter === 'none' ? theme : 'amoled';
}

/**
 * What choosing tone `t` writes: Invert and E-ink the device's filter (the theme is left as it is, for the other devices and
 * for the day the filter is taken off); any other tone the theme, with this device's filter taken off.
 */
export function toneChange(t: PageTone, filter: ColorFilter): { theme?: ReaderTheme; colorFilter?: ColorFilter } {
  if (isDeviceTone(t)) return { colorFilter: t };
  return { theme: t === 'original' ? 'amoled' : t, ...(filter !== 'none' ? { colorFilter: 'none' as const } : {}) };
}
