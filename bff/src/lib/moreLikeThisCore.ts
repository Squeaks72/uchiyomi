// "More like this" ranking (fork, review 2026-12-21 #6): Home's "Because you read / rated" rails, the reader's "Because you
// finished this" and GET /api/series/:id/similar.
//
// It used to be the held AniList recommendations, then the library series carrying ANY of the seed's first three genres in
// the order the search returned them: by title. For Frieren and Dandadan alike (Action, Adventure, Drama...) that is the
// start of the alphabet, so every rail showed 20th Century Boys, ATM Uncle, Ajin, Another, Aria...
//
// Now each candidate is scored by how much of its genre list it shares with the seed's, weighted by how rare each genre is
// in the library (a shared "Youkai" or "Space" says more than a shared "Comedy"), as a cosine so a series tagged with
// everything does not win by volume. AniList's readers' recommendations already held (anilist_related, the tracker
// recommendation cache) lead or lift a candidate; one the viewer already started comes after one they have not. A rail
// with fewer than MIN_GOOD good matches is not shown at all: three weak cards are noise on Home.
//
// The pure ranking; the table reads are in lib/moreLikeThis.ts.

/** Most cards a rail shows. */
export const MAX_SIMILAR = 18;
/** Fewer good matches than this and the rail is left out. */
export const MIN_GOOD = 4;
/** A genre match is good from this cosine with at least MIN_SHARED genres in common. Calibrated on the live library
 *  (2026-12-21): Frieren's best are One Piece/Aria/Burn the Witch at 0.65-0.75, unrelated ones sit under 0.25. */
export const GOOD_SCORE = 0.3;
export const MIN_SHARED = 2;

/** Format and origin words some sources file as genres: they say nothing about what a story is like. */
const NOT_A_TASTE = new Set([
  'manga', 'manhwa', 'manhua', 'webtoon', 'webtoons', 'web comic', 'webcomic', 'japanese', 'korean', 'chinese', 'comic',
  'comics', 'full color', 'long strip', 'official colored', 'fan colored', '4-koma', 'oneshot', 'one shot', 'doujinshi',
]);
const norm = (g: string) => g.trim().toLowerCase();
export function tasteGenres(genres: readonly unknown[] | null | undefined): Set<string> {
  const out = new Set<string>();
  for (const g of genres ?? []) if (typeof g === 'string') { const k = norm(g); if (k && k.length <= 60 && !NOT_A_TASTE.has(k)) out.add(k); }
  return out;
}

/** A title without its edition words, so "Chainsaw Man (Color)" and "Chainsaw Man" are one card. */
export function editionKey(title: string): string {
  return title.toLowerCase().replace(/\((?:[^)]*\b(?:colou?r(?:ed)?|digital|official|fan|edition|remaster(?:ed)?|raw|webtoon)\b[^)]*)\)/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export interface Candidate { id: string; title?: string; genres: readonly unknown[]; workId?: string | null }
export interface Signals {
  /** Held series AniList's readers recommend after the seed, AniList's order. They lead. */
  recs: readonly string[];
  /** Held series that AniList's readers name as a recommendation the other way round, or a connected tracker's list does. */
  lifted: ReadonlySet<string>;
  /** Held series that are the seed's own AniList entry under another name (Sousou no Frieren beside Frieren). */
  same: ReadonlySet<string>;
  /** Series the viewer already started. */
  started: ReadonlySet<string>;
}
export const NO_SIGNALS: Signals = { recs: [], lifted: new Set(), same: new Set(), started: new Set() };

export interface Ranked { id: string; score: number; shared: number; good: boolean; rec: boolean }

/**
 * Pure. The candidates ranked for `seed`, best first, each series once (and one edition of a title), without the seed, its
 * other editions and its own AniList entry. Held recommendations first in AniList's order; then by the weighted genre
 * cosine, lifted by a reverse/tracker recommendation and lowered for a series the viewer already started. Candidates
 * sharing fewer than MIN_SHARED genres and no recommendation are dropped.
 */
export function rankMoreLikeThis(seed: Candidate, cands: readonly Candidate[], sig: Signals = NO_SIGNALS): Ranked[] {
  const mine = tasteGenres(seed.genres);
  const pool = [...new Map(cands.map((c) => [c.id, c])).values()];
  const df = new Map<string, number>();
  const sets = new Map<string, Set<string>>();
  for (const c of pool) {
    const g = tasteGenres(c.genres);
    sets.set(c.id, g);
    for (const x of g) df.set(x, (df.get(x) ?? 0) + 1);
  }
  const n = pool.length + 1;
  const idf2 = (g: string) => { const w = Math.log((n + 1) / ((df.get(g) ?? 0) + 1)) + 1; return w * w; };
  const len = (gs: Set<string>) => Math.sqrt([...gs].reduce((a, g) => a + idf2(g), 0)) || 1;
  const seedLen = len(mine);
  const recRank = new Map(sig.recs.map((id, i) => [id, i]));
  // A seed with one genre cannot share two: its one is enough.
  const need = Math.max(1, Math.min(MIN_SHARED, mine.size));
  const skip = (c: Candidate) => c.id === seed.id || sig.same.has(c.id) || (!!seed.workId && c.workId === seed.workId);

  const scored: Array<Ranked & { title: string; rr: number }> = [];
  for (const c of pool) {
    if (skip(c)) continue;
    const g = sets.get(c.id)!;
    let shared = 0;
    let dot = 0;
    for (const x of g) if (mine.has(x)) { shared++; dot += idf2(x); }
    const rec = recRank.has(c.id);
    const lifted = sig.lifted.has(c.id);
    if (!rec && !lifted && shared < need) continue;
    let score = mine.size ? dot / (seedLen * len(g)) : 0;
    if (lifted) score += 0.25;
    if (sig.started.has(c.id)) score *= 0.6;
    const good = rec || (shared >= need && score >= GOOD_SCORE) || (lifted && shared >= 1);
    scored.push({ id: c.id, score, shared, good, rec, title: c.title ?? '', rr: recRank.get(c.id) ?? Infinity });
  }
  scored.sort((a, b) => (a.rr - b.rr) || (b.score - a.score) || b.shared - a.shared || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  const seen = new Set<string>(seed.title ? [editionKey(seed.title)] : []);
  const out: Ranked[] = [];
  for (const { title, rr, ...r } of scored) {
    const k = title ? editionKey(title) : '';
    if (k) { if (seen.has(k)) continue; seen.add(k); }
    out.push(r);
  }
  return out;
}

/**
 * Pure. The ids a rail shows: the good matches, at most MAX_SIMILAR, or none at all when they weigh less than MIN_GOOD. A
 * held AniList recommendation weighs two (readers chose it, after this very series); a genre match one.
 */
export function railOf(ranked: readonly Ranked[], max = MAX_SIMILAR, minGood = MIN_GOOD): string[] {
  const good = ranked.filter((r) => r.good);
  const weight = good.reduce((a, r) => a + (r.rec ? 2 : 1), 0);
  return weight < minGood ? [] : good.slice(0, max).map((r) => r.id);
}

