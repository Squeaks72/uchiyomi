// Telling an admin the library needs attention, without them going to look (#101, @Squeaks72's proposal).
//
// Admin -> Health only speaks to somebody who has already decided to open it, and what it finds -- a source
// blocked for a week, chapters failing their retries, folders the scan cannot index -- is exactly what goes
// unnoticed because nothing announces it. So an admin's header carries a quiet marker while the last report
// is not clean, and a banner appears once when the SET of findings changes.
//
// The data is `GET /api/admin/health/summary`, which answers from a stored report and never runs the checks
// (bff lib/healthSummary.ts). Nothing here is for other accounts: the route is admin-only, its text names
// sources and folders, and there is nothing an ordinary reader could do about any of it.
import { checkTitle } from './healthCopy';
import { joinPart, saidWords, type Said } from './said';

export type HealthTone = 'warn' | 'problem';

export interface HealthSummary {
  at: string;
  worst: 'ok' | HealthTone;
  count: number;
  /** The worst check's "Title: summary", in the server's English: `checks[0]`'s. */
  headline: string | null;
  /** Changes only when WHICH checks found something changes, not when a count inside one moves. */
  key: string;
  /**
   * Worst first. `summarySaid` (v0.49.1): the summary as codes (lib/said.ts). `fingerprint` and `count` (2026-12-02):
   * the card's set of findings and how many -- absent from an older server.
   */
  checks: Array<{ id: string; title: string; status: 'ok' | HealthTone; summary: string; summarySaid?: Said[]; fingerprint?: string; count?: number }>;
  /** 2026-12-02: changes when any finding changes; absent from an older server. */
  fingerprint?: string;
  /** 2026-12-02: the stored report is more than 7 h old. Absent from an older server: the page reads `at` instead. */
  stale?: boolean;
}

/**
 * The banner's and the marker's sentence in the reader's language: the worst check's title and summary, which the
 * server's `headline` is the English of ("Source health: 1 source is failing or blocked" in every language, until
 * v0.49.1). A summary this build cannot word -- stored by an older server, with no codes, or with a newer server's
 * code in it -- leaves the whole line as it was stored: never a translated title beside an English summary.
 */
export function headlineText(s: Pick<HealthSummary, 'headline' | 'checks'> | null | undefined): string | null {
  if (!s?.headline) return null;
  const c = s.checks?.[0];
  const summary = c ? saidWords(c.summarySaid) : null;
  return c && summary !== null ? joinPart(checkTitle(c), summary, 'colon') : s.headline;
}

/** The marker's colour, or null for no marker at all: a clean report shows nothing. */
export function alertTone(s: HealthSummary | null | undefined): HealthTone | null {
  return s && s.count > 0 && s.worst !== 'ok' ? s.worst : null;
}

/** Critical, not just worth a look: something is missing from the library that only an admin can put right (bff SEVERITY). */
export function isCritical(s: HealthSummary | null | undefined): boolean {
  return alertTone(s) === 'problem';
}

/**
 * What a dismissal remembers (v0.48.3): which checks were finding something, and how badly -- not a hash of the
 * set. A hash changes when a check goes QUIET too (fixed, or its last finding ignored), and brought back a banner
 * the admin had already dismissed, over nothing new: the complaint Ignore exists to answer.
 *
 * Since 2026-12-02 (v3) also each card's `fingerprint` and count, where the server sends them: a check already amber
 * when dismissed that finds something NEW (a second frozen series, another failing source) changed nothing the v2 value
 * held, so the banner stayed away over a new problem (HEALTH-REVIEW C5). A changed fingerprint brings it back, unless
 * the count went down (a finding fixed, not a new one). The report's own fingerprint stands in for a server that sends
 * one only for the whole report. A server with neither is compared on checks and status, as before.
 */
export function seenValue(s: HealthSummary): string {
  const bad = s.checks.filter((c) => c.status !== 'ok');
  const fps: Record<string, string> = {};
  const ns: Record<string, number> = {};
  for (const c of bad) {
    if (typeof c.fingerprint === 'string' && c.fingerprint) fps[c.id] = c.fingerprint;
    if (typeof c.count === 'number') ns[c.id] = c.count;
  }
  const v3 = Object.keys(fps).length > 0 || (typeof s.fingerprint === 'string' && !!s.fingerprint);
  return JSON.stringify(v3
    ? { v: 3, checks: bad.map((c) => `${c.id}:${c.status}`), fps, ns, ...(s.fingerprint ? { fp: s.fingerprint, n: s.count } : {}) }
    : { v: 2, checks: bad.map((c) => `${c.id}:${c.status}`) });
}
interface Seen { checks: Map<string, string>; fps: Record<string, string>; ns: Record<string, number>; fp?: string; n?: number }
function readSeenValue(seen: string | null): Seen | null {
  if (!seen || !seen.startsWith('{')) return null;
  try {
    const v = JSON.parse(seen);
    if (!Array.isArray(v?.checks)) return null;
    const obj = (x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, any> : {});
    return {
      checks: new Map(v.checks.map((x: string) => { const i = x.lastIndexOf(':'); return [x.slice(0, i), x.slice(i + 1)]; })),
      fps: obj(v.fps), ns: obj(v.ns),
      ...(typeof v.fp === 'string' ? { fp: v.fp } : {}),
      ...(typeof v.n === 'number' ? { n: v.n } : {}),
    };
  } catch { return null; }
}

/**
 * Whether the banner shows. Once per finding set: dismissed (or followed), it stays away until a check that was
 * NOT finding anything then is finding something now, or one gets worse (warn to problem), or (v3) a card finds
 * something new inside the same status -- and never on the admin console itself, where the Health tab is one click away
 * and saying it twice is noise. A check that goes quiet, or loses findings, brings nothing back. A dismissal stored by an
 * older version (the bare key) is compared as it always was.
 */
export function bannerWanted(s: HealthSummary | null | undefined, seen: string | null, path: string): boolean {
  if (!alertTone(s) || !s!.key) return false;
  if (path.startsWith('/admin')) return false;
  const was = readSeenValue(seen);
  if (!was) return s!.key !== seen;
  const bad = s!.checks.filter((c) => c.status !== 'ok');
  if (bad.some((c) => !was.checks.has(c.id) || (c.status === 'problem' && was.checks.get(c.id) !== 'problem'))) return true;
  // A card's fingerprint moved, and not because it lost findings. A dismissal that held no fingerprint for it (stored
  // before the server sent them) has nothing to compare: it is not news.
  const perCard = bad.some((c) => typeof c.fingerprint === 'string' && c.fingerprint);
  if (perCard) {
    return bad.some((c) => {
      const before = was.fps[c.id];
      if (!c.fingerprint || typeof before !== 'string' || before === c.fingerprint) return false;
      const n0 = was.ns[c.id];
      return !(typeof c.count === 'number' && typeof n0 === 'number' && c.count < n0);
    });
  }
  if (s!.fingerprint && was.fp && was.fp !== s!.fingerprint) return !(typeof was.n === 'number' && s!.count < was.n);
  return false;
}

/**
 * The dismissal to keep when the banner is NOT wanted: today's set, which is inside what was dismissed. Stored back
 * so a check that has gone quiet leaves it -- and is news again if it ever returns -- rather than staying
 * dismissed on this device for good. Null when nothing needs writing.
 */
export function prunedSeen(s: HealthSummary | null | undefined, seen: string | null): string | null {
  if (!s || !readSeenValue(seen)) return null;
  const next = seenValue(s);
  return next === seen ? null : next;
}

/**
 * The stale banner (2026-12-02): "Health hasn't been checked for 9 hours" while the stored report is old, once per
 * report -- dismissed, it stays away until a newer report goes stale in its turn. Never on the admin console, whose
 * Health and Overview say it themselves.
 */
export function staleWanted(s: Pick<HealthSummary, 'at' | 'stale'> | null | undefined, staleSeen: string | null, path: string, now = Date.now()): boolean {
  if (!s || path.startsWith('/admin')) return false;
  const old = typeof s.stale === 'boolean' ? s.stale : now - Date.parse(s.at) > 7 * 3_600_000;
  return old && staleSeen !== s.at;
}
const STALE_SEEN = 'uchiyomi.healthStaleSeen';
export function readStaleSeen(): string | null {
  try { return localStorage.getItem(STALE_SEEN); } catch { return null; }
}
export function writeStaleSeen(at: string): void {
  try { localStorage.setItem(STALE_SEEN, at); } catch { /* a private window */ }
}

const SEEN = 'uchiyomi.healthSeen';

/** Per device, like every dismissal in the app. Storage that throws reads as never dismissed. */
export function readSeen(): string | null {
  try { return localStorage.getItem(SEEN); } catch { return null; }
}
export function writeSeen(key: string): void {
  try { localStorage.setItem(SEEN, key); } catch { /* a private window: the banner comes back, which is harmless */ }
}
