/**
 * A search's wall in two parts (2026-12-21 review #12): the cards of its first answer, in the order they came, and then
 * "More from slow sources", appended as later answers land. The wall used to be laid out again on every poll, in
 * provider order, so a source answering 30 s later pushed cards in between the ones already being read, for more than
 * 50 s. A card that gains a provider later keeps its place; only works nobody had shown go below.
 */
export interface Rounds {
  /** The search these rounds belong to: another term, source or filter starts over. */
  key: string;
  /** The first answer's cards, by key, in the order shown; null until an answer with any card (or a finished one). */
  first: string[] | null;
  /** Cards that came after the first answer, in the order they came. */
  late: string[];
}

export const noRounds = (key: string): Rounds => ({ key, first: null, late: [] });

/** Places `hits` into the rounds `r` (a copy is returned when anything new was seen; `r` itself is never changed). */
export function placeRounds<T>(r: Rounds, hits: readonly T[], keyOf: (t: T) => string, finished: boolean): { first: T[]; late: T[]; rounds: Rounds } {
  let rounds = r;
  if (!rounds.first) {
    if (!hits.length && !finished) return { first: [], late: [], rounds };
    rounds = { ...rounds, first: hits.map(keyOf) };
  } else {
    const known = new Set([...rounds.first, ...rounds.late]);
    const fresh = hits.map(keyOf).filter((k) => !known.has(k));
    if (fresh.length) rounds = { ...rounds, late: [...rounds.late, ...fresh] };
  }
  const byKey = new Map<string, T>();
  for (const h of hits) { const k = keyOf(h); if (!byKey.has(k)) byKey.set(k, h); }
  const pick = (keys: readonly string[]) => keys.map((k) => byKey.get(k)).filter((t): t is T => t !== undefined);
  return { first: pick(rounds.first!), late: pick(rounds.late), rounds };
}
