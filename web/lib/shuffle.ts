// Shuffle reading: a random series read to its end, then another (bff routes/shuffle.ts). The reader is in shuffle mode while this
// tab's flag says so: set by Home's Shuffle key, kept over a reload, cleared when the reader is left or on Stop. (A flag, not a part
// of the reader's address, so none of the places that rewrite the address has to carry it.) The series already shuffled to in this
// tab are remembered so the next pick is a fresh one.
import { api } from './api';

export interface ShufflePick { seriesId: string; bookId: string; title: string; restart: boolean }

const SEEN_KEY = 'yomi_shuffle_seen';
const SEEN_MAX = 60;

export function shuffleSeen(): string[] {
  try {
    const v = JSON.parse(sessionStorage.getItem(SEEN_KEY) || '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch { return []; }
}

export function noteShuffled(seriesId: string): void {
  try { sessionStorage.setItem(SEEN_KEY, JSON.stringify([...shuffleSeen().filter((x) => x !== seriesId), seriesId].slice(-SEEN_MAX))); } catch { /* storage off: repeats are possible */ }
}

/** `within`: a series id, to pick another from its library (read or unread alike) rather than from everywhere. */
export async function fetchShuffle(within?: string): Promise<ShufflePick | null> {
  const seen = shuffleSeen();
  const q = new URLSearchParams();
  if (seen.length) q.set('exclude', seen.join(','));
  if (within) q.set('within', within);
  const s = q.toString();
  return (await api<{ pick: ShufflePick | null }>(`/api/shuffle${s ? `?${s}` : ''}`)).pick;
}

const ON_KEY = 'yomi_shuffle_on';
export function shuffleOn(): boolean {
  try { return sessionStorage.getItem(ON_KEY) === '1'; } catch { return false; }
}
export function setShuffleOn(on: boolean): void {
  try { if (on) sessionStorage.setItem(ON_KEY, '1'); else sessionStorage.removeItem(ON_KEY); } catch { /* storage off: shuffle ends with the first series */ }
}
