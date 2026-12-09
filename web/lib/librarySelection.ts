// Which libraries the Library shows (fork, restored 2026-12-08; first 99743efd, 2026-10-09, lost in the 10-29 squash
// onto v0.101.0, where upstream's single `lib` won).
//
// An admin marks each library "Visible by default in the library" (Admin -> Libraries; `defaultVisible` on
// GET /api/libraries, always true for the default library). The Library starts with the libraries marked so; the others
// show only once someone picks them in the Library filter, which takes several libraries at once.
//
// The `lib` URL param, the one place the choice lives (as every Library filter does, so it survives the back button and
// can be shared):
//   absent  -- the libraries visible by default (every library when none is switched off, or the server does not say);
//   `*`     -- every library, chosen on purpose while some are off by default;
//   `a,b`   -- those libraries. A single id is the address every older link and bookmark wrote, and still reads as it did.
//
// Pure, so it is unit-tested (test/librarySelection.test.ts) rather than looked for in a browser.
import type { LibraryRow } from '@/components/AdultToggle';

/** The `lib` param for "every library", when the defaults would otherwise narrow the shelf. */
export const ALL_LIBRARIES = '*';

/** The ids in a `lib` value, in order, once each; `*` and blanks are not ids. */
export function libraryIds(value: string | null | undefined): string[] {
  const out: string[] = [];
  for (const raw of (value ?? '').split(',')) {
    const id = raw.trim();
    if (id && id !== ALL_LIBRARIES && !out.includes(id)) out.push(id);
  }
  return out;
}

/**
 * What the Library starts with, as a selection: the libraries visible by default, or [] (every library) when that is all
 * of them -- one library, none switched off, or every one switched off (a shelf that starts empty helps nobody).
 */
export function defaultSelection(libs: Pick<LibraryRow, 'id' | 'defaultVisible'>[]): string[] {
  const on = libs.filter((l) => l.defaultVisible !== false).map((l) => l.id);
  return on.length && on.length < libs.length ? on : [];
}

/** The libraries a `lib` param selects; [] means every library. */
export function librarySelection(param: string | null, libs: Pick<LibraryRow, 'id' | 'defaultVisible'>[]): string[] {
  if (param === null || !param.trim()) return defaultSelection(libs);
  return libraryIds(param);
}

/**
 * The `lib` param for a selection ('' drops it). Nothing, or every library, is "every library": `*` while the defaults
 * narrow, else no param. The defaults themselves need no param, so picking your way back to them reads as the plain
 * Library again.
 */
export function libraryParamFor(next: string[], libs: Pick<LibraryRow, 'id' | 'defaultVisible'>[]): string {
  const ids = libraryIds(next.join(','));
  const defaults = defaultSelection(libs);
  const everything = !ids.length || (libs.length > 0 && libs.every((l) => ids.includes(l.id)));
  if (everything) return defaults.length ? ALL_LIBRARIES : '';
  if (defaults.length && ids.length === defaults.length && ids.every((id) => defaults.includes(id))) return '';
  return ids.join(',');
}

/** One library picked or unpicked. From every library, a pick narrows to that library alone. */
export function toggleLibrary(selection: string[], id: string): string[] {
  return selection.includes(id) ? selection.filter((x) => x !== id) : [...selection, id];
}

/**
 * Whether the `lib` param narrows the shelf on purpose -- what the Filters badge, the active row's chips and Clear all
 * count. The defaults are the Library's own starting point, not a filter someone set, and `*` widens rather than narrows.
 */
export const libraryFiltered = (param: string | null): boolean => libraryIds(param).length > 0;
