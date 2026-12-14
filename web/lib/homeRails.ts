// Home's rails, the reader's way round (Look settings, UI refresh phase 3): which of them Home shows, and in what order.
//
// HOME_RAILS is the owner's order -- the order Home has always drawn its rails in, and the one a reader who never opens
// Customize keeps. A reader's own arrangement is `settings.homeRails` on the account ({ order, hidden }, through GET/PUT
// /api/settings, which keeps any key a newer client writes), so it follows them to another device like the accent does.
//
// Lists are one rail here, "Your lists": WHICH lists Home shows, and their order among themselves, stay the Lists page's
// choice (`settings.homeCollections`, lib/lists.ts homeIdsOf). The Customize sheet places the lists among the other
// rails and sends the reader to that page to choose them; it is never a second place to pick lists.
//
// ⚠️ The keys are stored. Rename one and every reader who moved or hid that rail loses the choice for it, silently, as
// if they had never chosen. A new rail gets a new key: `orderRails` puts a key the saved order has never heard of where
// HOME_RAILS puts it, so a rail added in a later release turns up on everyone's Home, shown, in its own place.
//
// Pure, so the rules are unit-tested (test/homeRails.test.ts) rather than looked for in a browser.
import { keys, t as tr } from './i18n';

// 2026-12-02: `newEpisodes` is the followed series' new chapters now and says so; `favorites` is "Following" (Follow merged
// Favourite and Subscribe). The keys stay: they are stored.
// `rated` (2026-12-14): the fork's "Because you rated…" rail (db8e5e1e, lost in the 10-13 squash), last in LABELS so the
// indexes above stay where they were; HOME_RAILS puts it after Because you read.
const LABELS = keys('Keep reading', 'For you', 'Because you read…', 'New in series you follow', 'Following', 'Your lists',
  'Pick back up', 'Recently added', 'Most popular in your library', 'Hidden gems', 'Top 10 in your library', 'Because you rated…');

/** Every rail Home can draw, in the owner's order. `label` is a keys() entry: rendered as tr(label). */
export const HOME_RAILS = [
  { key: 'continue', label: LABELS[0] },
  { key: 'forYou', label: LABELS[1] },
  { key: 'because', label: LABELS[2] },
  { key: 'rated', label: LABELS[11] },
  { key: 'newEpisodes', label: LABELS[3] },
  { key: 'favorites', label: LABELS[4] },
  { key: 'lists', label: LABELS[5] },
  { key: 'pickUp', label: LABELS[6] },
  { key: 'recentlyAdded', label: LABELS[7] },
  { key: 'popular', label: LABELS[8] },
  { key: 'gems', label: LABELS[9] },
  { key: 'top10', label: LABELS[10] },
] as const;

export type HomeRailKey = (typeof HOME_RAILS)[number]['key'];

export const HOME_RAIL_KEYS: ReadonlyArray<HomeRailKey> = HOME_RAILS.map((r) => r.key);

/** The rail Customize does not hide: the Lists page's choice of lists is what shows it or not (see above). */
export const LISTS_RAIL: HomeRailKey = 'lists';

/** One rail in a reader's arrangement. */
export interface RailSlot<K extends string = HomeRailKey> { key: K; hidden: boolean }

/** `settings.homeRails` as it is stored. */
export interface HomeRailsSetting { order: string[]; hidden: string[] }

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/**
 * A reader's arrangement: every default rail exactly once, in the saved order, each saying whether it is hidden.
 *
 * Tolerant of whatever the account holds, because it is free-form JSON that an older or a newer app may have written:
 *  - nothing saved, or something that is not an object: the defaults, all shown;
 *  - a key the defaults do not have (a rail since removed, a typo, a number): dropped, and so is a second copy of one;
 *  - a default the saved order does not have (a rail added since the reader chose): put back after the nearest rail that
 *    comes before it in the defaults and is placed already -- at the front when none is -- and shown.
 */
export function orderRails<K extends string>(saved: unknown, defaults: ReadonlyArray<K>): RailSlot<K>[] {
  const known = new Set<string>(defaults);
  const obj = saved && typeof saved === 'object' && !Array.isArray(saved) ? (saved as Record<string, unknown>) : {};
  const order: K[] = [];
  for (const k of strings(obj.order)) if (known.has(k) && !order.includes(k as K)) order.push(k as K);
  defaults.forEach((k, i) => {
    if (order.includes(k)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const p = order.indexOf(defaults[j]);
      if (p >= 0) { at = p + 1; break; }
    }
    order.splice(at, 0, k);
  });
  const hidden = new Set(strings(obj.hidden).filter((k) => known.has(k)));
  return order.map((key) => ({ key, hidden: hidden.has(key) }));
}

/** The keys Home draws, in order: the arrangement without its hidden rails. */
export function shownRails<K extends string>(saved: unknown, defaults: ReadonlyArray<K>): K[] {
  return orderRails(saved, defaults).filter((s) => !s.hidden).map((s) => s.key);
}

/** One rail a place earlier (`-1`) or later (`1`); the same arrangement at either end. */
export function moveRail<K extends string>(slots: ReadonlyArray<RailSlot<K>>, key: K, by: -1 | 1): RailSlot<K>[] {
  const next = [...slots];
  const from = next.findIndex((s) => s.key === key);
  const to = from + by;
  if (from < 0 || to < 0 || to >= next.length) return next;
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** One rail shown or hidden. */
export function setRailHidden<K extends string>(slots: ReadonlyArray<RailSlot<K>>, key: K, hidden: boolean): RailSlot<K>[] {
  return slots.map((s) => (s.key === key ? { ...s, hidden } : s));
}

/**
 * What to store for an arrangement: its whole order and its hidden rails, or `null` when it is exactly the defaults --
 * so a reader who puts everything back is a reader who never chose, and a rail added later lands in its own place
 * rather than wherever an old saved order would leave it.
 */
export function railsSetting<K extends string>(slots: ReadonlyArray<RailSlot<K>>, defaults: ReadonlyArray<K>): HomeRailsSetting | null {
  const plain = slots.length === defaults.length && slots.every((s, i) => s.key === defaults[i] && !s.hidden);
  if (plain) return null;
  return { order: slots.map((s) => s.key), hidden: slots.filter((s) => s.hidden).map((s) => s.key) };
}

// How many cards Keep reading draws (`settings.keepReadingLimit` on the account). The server answers with up to 60
// part-read series, newest first; a row that long is a scroll nobody finishes, so Home shows the first few and the reader
// chooses how many. 0 means every one the server sends. Anything else stored (a number from a newer client, a string, a
// negative) falls back to the default rather than to "all", so a bad value never brings the long row back.
export const KEEP_READING_DEFAULT = 8;
export const KEEP_READING_CHOICES = [4, 6, 8, 12, 20, 0] as const;

/** The reader's Keep reading size: one of KEEP_READING_CHOICES, KEEP_READING_DEFAULT when unset or unreadable. */
export function keepReadingLimit(saved: unknown): number {
  return typeof saved === 'number' && (KEEP_READING_CHOICES as ReadonlyArray<number>).includes(saved) ? saved : KEEP_READING_DEFAULT;
}

/** The cards Keep reading draws: the first `limit` of them, or all when `limit` is 0. */
export function keepReadingCards<T>(cards: ReadonlyArray<T>, limit: number): T[] {
  return limit > 0 ? cards.slice(0, limit) : [...cards];
}

/** The series GET /api/ratings/loved names (the last one given 4 or 5 stars), as Because you rated's seed. */
export interface LovedSeries { id: string; name: string; stars: number }

/**
 * Because you rated's seed: the loved series, unless it is the one Because you read is already about (`readSeedId`) --
 * two rails of the same similar series under two titles is one rail too many.
 */
export function ratedSeed(loved: LovedSeries | null | undefined, readSeedId: string | null | undefined): LovedSeries | null {
  return loved && loved.id !== readSeedId ? loved : null;
}

/** "Because you rated X 5 stars", or 4. */
export function ratedTitle(seed: LovedSeries): string {
  const title = `\u2068${seed.name}\u2069`;
  return seed.stars >= 5 ? tr('Because you rated {title} 5 stars', { title }) : tr('Because you rated {title} 4 stars', { title });
}
