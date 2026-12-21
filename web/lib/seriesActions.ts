// The series page's keys and its More, decided in one place (v0.60.0).
//
// Under the cover there were eight to twelve stacked buttons -- Start reading, Favourite, Save all offline, Add to
// collection, the notes link, the stars, the AniList line, Find missing chapters, Archive slowly, and an admin's Edit
// details, New banner, Rename folder and Remove from library -- and on a 768-px-tall screen an admin's column ran past
// the bottom with no way to reach its last keys. The owner chose four keys under the one reading button (Favourite,
// Offline, List, More) and everything else behind More, grouped. Who sees what is each item's old rule, unchanged, and
// it lives here so a test can hold it per role (test/seriesActions.test.ts) rather than finding it in JSX.
//
// More is a menu from lg up (components/ContextMenu.tsx) and a sheet below (components/SeriesKeys.tsx): both draw these
// groups, in this order.
import { t as tr } from './i18n';
import { archiveWhy } from './archive';

export type SeriesActionId =
  | 'notes' | 'markAllRead' | 'markAllUnread' | 'translateAhead'
  | 'chooseOffline' | 'findMissing' | 'hidden' | 'removed' | 'archive' | 'checkNew' | 'upload'
  | 'copyLink' | 'openTab'
  | 'edit' | 'cover' | 'move' | 'newBanner' | 'rename' | 'remove'
  // The fork's: the other sources' cull.
  | 'cull'
  // Panel detection's review (components/PanelReview.tsx).
  | 'panels';

export type SeriesActionGroupId = 'reading' | 'chapters' | 'share' | 'admin';

export interface SeriesAction {
  id: SeriesActionId;
  label: string;
  /** The destructive one: drawn in red, and it asks first (Remove from library's typed title). */
  danger?: boolean;
  /**
   * What a browser walk finds the item by, whatever the language: `data-menu-item` on the menu's item and on the sheet's
   * row, and on the row also as an attribute of its own (`data-archive-slowly`, `data-new-banner`), the names these two
   * keys had under the cover.
   */
  hook?: string;
  /** A line saying what the item is for (Archive slowly: never hits a source with a burst), under it in the sheet, a tooltip in the menu. */
  why?: string;
  /** Shown, not hidden, while the server cannot be reached: greyed, as a series card's menu does it. */
  disabled?: boolean;
}

export interface SeriesActionGroup {
  id: SeriesActionGroupId;
  heading: string;
  items: SeriesAction[];
}

export interface SeriesActionsInput {
  isAdmin: boolean;
  /** `canDownload(user)`: Find missing chapters and the slow archive. */
  mayDownload: boolean;
  /** Admin or an explicitly permitted uploader; enforced again by the upload route. */
  mayUpload?: boolean;
  booksCount: number;
  /** The page's own `mayArchive` (something to archive, no archive on it yet). */
  mayArchive: boolean;
  /** The hero is the automatic banner (`series.autoHero`): New banner makes another. */
  autoHero: boolean;
  /** `series.folder`, sent to admins only: Rename folder. */
  hasFolder: boolean;
  offline?: boolean;
  /** Fork: chapters from sources other than the primary one exist (Remove chapters from other sources). */
  hasForeign?: boolean;
  /**
   * The Offline key is drawn (offlineKeyShown): Choose chapters to save offline, the picker beside the key's one-tap
   * Save all offline. Never on desktop, where the chapters are already on this computer.
   */
  mayChooseOffline?: boolean;
  /** `series.hiddenChapters`, sent to admins only (#240): how many chapter numbers are hidden, for Show hidden chapters. */
  hiddenChapters?: number;
  /** `series.removedChapters`, sent to admins only (fork): how many chapter numbers were removed, for Removed chapters. */
  removedChapters?: number;
  /**
   * Items whose work this page already has running -- a Check for new chapters, an archive being queued, a banner being
   * made: greyed until it ends, as their keys were under the cover.
   */
  busy?: Partial<Record<SeriesActionId, boolean>>;
  /** This series' saved pages and notes, once asked for (More asks when it opens); null before. */
  notes?: { moments: number; notes: number } | null;
  /**
   * #519: the server offers Translate pages (an admin downloaded the engine and turned it on) and the series has unread
   * chapters with pages: Translate next unread chapters. Absent or false: the item is not there at all.
   */
  mayTranslate?: boolean;
}

/**
 * The Moments door's words (2026-12-02): "Moments (n)" -- every saved page, starred chapter and note of this series
 * together, since the Moments page shows all three -- else "Add a note" when there is none, since that page is where the
 * series' first note is written. Plain "Moments" until the counts arrive: they are asked for only when More opens. It
 * said "N saved pages" before, counting starred chapters as pages and leaving notes out whenever there was one.
 */
export function notesLabel(counts: { moments: number; notes: number } | null | undefined): string {
  if (!counts) return tr('Moments');
  const n = counts.moments + counts.notes;
  return n > 0 ? tr('Moments ({n})', { n }) : tr('Add a note');
}

/** More's groups for this viewer, each with its items in order; a group with nothing in it is left out. */
export function seriesActionGroups(x: SeriesActionsInput): SeriesActionGroup[] {
  const offline = !!x.offline;
  const some = x.booksCount > 0;
  const reading: SeriesAction[] = [
    { id: 'notes', label: notesLabel(x.notes), hook: 'notes' },
    // Nothing to mark on a "Nothing yet" series: Mark all read would say "Everything is already read".
    ...(some ? [
      { id: 'markAllRead' as const, label: tr('Mark all read'), disabled: offline },
      { id: 'markAllUnread' as const, label: tr('Mark all unread'), disabled: offline },
    ] : []),
    ...(some && x.mayTranslate ? [{ id: 'translateAhead' as const, label: tr('Translate next unread chapters'), hook: 'translate-ahead', disabled: offline }] : []),
  ];
  const chapters: SeriesAction[] = [
    // Not greyed while the server is unreachable: the choice is queued on this device and saved once it answers.
    ...(some && x.mayChooseOffline ? [{ id: 'chooseOffline' as const, label: tr('Choose chapters to save offline'), hook: 'choose-offline' }] : []),
    ...(x.mayUpload ? [{ id: 'upload' as const, label: tr('Upload chapters'), hook: 'upload-chapters', disabled: offline }] : []),
    // Refused below three chapters by the route itself, so not offered there.
    ...(x.mayDownload && x.booksCount >= 3 ? [{ id: 'findMissing' as const, label: tr('Find missing chapters'), disabled: offline }] : []),
    // #240: an admin's way back to the numbers hidden from this series, only while there is one -- a series with nothing
    // hidden has no use for it.
    ...(x.isAdmin && (x.hiddenChapters ?? 0) > 0
      ? [{ id: 'hidden' as const, label: tr('Show hidden chapters ({n})', { n: x.hiddenChapters ?? 0 }), hook: 'hidden-chapters', disabled: offline }] : []),
    // Fork: the way back from Remove from series (hidden AND the files deleted), apart from the hidden-only ones above.
    ...(x.isAdmin && (x.removedChapters ?? 0) > 0
      ? [{ id: 'removed' as const, label: tr('Removed chapters ({n})', { n: x.removedChapters ?? 0 }), hook: 'removed-chapters', disabled: offline }] : []),
    ...(x.mayArchive ? [{ id: 'archive' as const, label: tr('Archive slowly'), hook: 'archive-slowly', disabled: offline }] : []),
    ...(x.isAdmin ? [{ id: 'checkNew' as const, label: tr('Check for new chapters'), disabled: offline }] : []),
  ];
  const share: SeriesAction[] = [
    { id: 'copyLink', label: tr('Copy link') },
    { id: 'openTab', label: tr('Open in a new tab') },
  ];
  const admin: SeriesAction[] = x.isAdmin ? [
    { id: 'edit', label: tr('Edit details'), hook: 'edit-details', disabled: offline },
    // #242: a cover from one of the sources the series uses, or an upload. Here rather than a key under the art, where a
    // phone reads Continue first (v0.67.0); a desktop's poster opens it too.
    { id: 'cover' as const, label: tr('Change cover'), hook: 'change-cover', disabled: offline },
    // Files it under another library (the Library's Select mode does the same for many): nothing on disk moves.
    { id: 'move' as const, label: tr('Move library'), hook: 'move-library', disabled: offline },
    // Finding the panels of a series' pages with a neural network, and reviewing what it found (components/PanelReview.tsx).
    { id: 'panels' as const, label: tr('Panel detection'), hook: 'panel-detection', disabled: offline },
    // Only while the hero is an automatic one: a real banner is changed in Edit details, and Shuffle answers 409 for it.
    ...(x.autoHero ? [{ id: 'newBanner' as const, label: tr('New banner'), hook: 'new-banner', disabled: offline }] : []),
    ...(x.hasFolder ? [{ id: 'rename' as const, label: tr('Rename folder'), disabled: offline }] : []),
    ...(x.hasForeign ? [{ id: 'cull' as const, label: tr('Remove chapters from other sources…'), hook: 'cull-sources-open', danger: true, disabled: offline }] : []),
    { id: 'remove', label: tr('Remove from library'), danger: true, hook: 'remove-series', disabled: offline },
  ] : [];
  const groups: SeriesActionGroup[] = [
    { id: 'reading', heading: tr('Reading'), items: reading },
    { id: 'chapters', heading: tr('Chapters'), items: chapters },
    { id: 'share', heading: tr('Share'), items: share },
    { id: 'admin', heading: tr('Admin'), items: admin },
  ];
  const busy = (it: SeriesAction): SeriesAction => (x.busy?.[it.id] ? { ...it, disabled: true } : it);
  return groups.filter((g) => g.items.length > 0).map((g) => ({ ...g, items: g.items.map(busy) }));
}

/**
 * Whether the Offline key (Save all offline) is drawn: not on a series with nothing to save, and never in Uchiyomi
 * Desktop, where the chapters are already files on this computer (lib/desktop.ts) and a copy in the window's storage
 * would store every one twice.
 */
export const offlineKeyShown = (x: { nothingYet: boolean; desktop: boolean }): boolean => !x.nothingYet && !x.desktop;
