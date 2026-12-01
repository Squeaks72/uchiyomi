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

/** `within`: a series id, to pick another from its library (read or unread alike) rather than from everywhere. `after`: a series just finished, never picked. */
export async function fetchShuffle({ within, after }: { within?: string; after?: string } = {}): Promise<ShufflePick | null> {
  const seen = shuffleSeen();
  const q = new URLSearchParams();
  const library = shuffleLibrary();
  if (library) q.set('library', library);
  if (seen.length) q.set('exclude', seen.join(','));
  if (within) q.set('within', within);
  if (after) q.set('after', after);
  const s = q.toString();
  return (await api<{ pick: ShufflePick | null }>(`/api/shuffle${s ? `?${s}` : ''}`)).pick;
}

// Which library the running shuffle read keeps to ('' is all of them), chosen when it starts: the tab's. The last choice is also
// kept for the browser, to be offered first next time.
const LIB_KEY = 'yomi_shuffle_library';
const LAST_KEY = 'yomi_shuffle_library_last';
export function shuffleLibrary(): string {
  try { return sessionStorage.getItem(LIB_KEY) || ''; } catch { return ''; }
}
export function lastShuffleLibrary(): string {
  try { return localStorage.getItem(LAST_KEY) || ''; } catch { return ''; }
}
export function chooseShuffleLibrary(id: string): void {
  try { sessionStorage.setItem(LIB_KEY, id); localStorage.setItem(LAST_KEY, id); } catch { /* storage off: all libraries */ }
}

const ON_KEY = 'yomi_shuffle_on';
export function shuffleOn(): boolean {
  try { return sessionStorage.getItem(ON_KEY) === '1'; } catch { return false; }
}
export function setShuffleOn(on: boolean): void {
  try { if (on) sessionStorage.setItem(ON_KEY, '1'); else sessionStorage.removeItem(ON_KEY); } catch { /* storage off: shuffle ends with the first series */ }
}
