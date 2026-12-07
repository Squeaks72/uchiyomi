// Health, attention first (2026-12-02, Tim: "plain words, easy navigation, used a lot on a phone").
//
// The page drew all of its cards in the server's order, so a phone scrolled past seventeen green cards to reach the one
// that needed a look. These are the rules that decide what the page shows first and how each card leads, apart from
// React so a test can hold each one:
// - cards that need a look come first, worst first (problem, then warn, then info-only), and among equals the ones
//   that need YOU before the ones tonight's repair will fix;
// - every ok card folds into one row ("17 checks OK"), every snoozed card into another ("Snoozed");
// - a card leads with what the problem means for the library, how long it has lasted, and which way it is going.
//
// Every field read here is new (bff health_history, 2026-12-02) and absent from an older server: each rule then falls
// back to what the page did before -- no "since", no trend, nothing snoozed, no "will be fixed".
import { keys, t as tr } from './i18n';
import { durationText, relativeTime } from './format';
import { checkTitle } from './healthCopy';
import type { HealthCheck, HealthHistoryRow } from './types';

/** How bad a card is, for the order: a problem, a warning, a card whose findings are all for reference. */
export type Level = 'problem' | 'warn' | 'info' | 'ok';

export function levelOf(c: Pick<HealthCheck, 'status' | 'items'>): Level {
  if (c.status === 'ok') return 'ok';
  // A not-ok card whose every row is for reference only (info) is a note, not a finding.
  if (c.items.length && c.items.every((it) => it.info)) return 'info';
  return c.status;
}

const RANK: Record<Level, number> = { problem: 0, warn: 1, info: 2, ok: 3 };

/** Snoozed now: a time in the future. A past one (the snooze ran out) is not snoozed. */
export function isSnoozed(c: Pick<HealthCheck, 'snoozedUntil'>, now = Date.now()): boolean {
  if (!c.snoozedUntil) return false;
  const at = Date.parse(c.snoozedUntil);
  return Number.isFinite(at) && at > now;
}

/** The card's own status, also while snoozed whole (the server then reads it `ok` and keeps it in `snoozedStatus`). */
export const ownStatus = (c: Pick<HealthCheck, 'status' | 'snoozedStatus'>): HealthCheck['status'] => c.snoozedStatus ?? c.status;

/** Needs a look: not ok and not snoozed. What the header count, Overview and the order go by. */
export const needsLook = (c: Pick<HealthCheck, 'status' | 'snoozedUntil'>, now = Date.now()): boolean =>
  c.status !== 'ok' && !isSnoozed(c, now);

export interface Triage {
  /** The cards to show open on the page, worst first. */
  attention: HealthCheck[];
  /** Folded into "N checks OK". */
  ok: HealthCheck[];
  /** Folded into "Snoozed". */
  snoozed: HealthCheck[];
}

/**
 * The page's order. Stable: among cards of one level and one kind, the server's order stays (it already puts the
 * heavier checks first). A card tonight's repair will fix goes after the ones that need a person.
 */
export function triage(checks: readonly HealthCheck[], now = Date.now()): Triage {
  const attention: Array<{ c: HealthCheck; i: number }> = [];
  const ok: HealthCheck[] = [];
  const snoozed: HealthCheck[] = [];
  checks.forEach((c, i) => {
    // Snoozed first: the server reads a card snoozed whole as `ok` (its own status kept in `snoozedStatus`), and it
    // belongs in the Snoozed row, where it can be unsnoozed, not among the green ones.
    if (isSnoozed(c, now)) snoozed.push(c);
    else if (c.status === 'ok') ok.push(c);
    else attention.push({ c, i });
  });
  attention.sort((a, b) => (RANK[levelOf(a.c)] - RANK[levelOf(b.c)])
    || (Number(!!a.c.nightlyFixes) - Number(!!b.c.nightlyFixes))
    || (a.i - b.i));
  return { attention: attention.map((x) => x.c), ok, snoozed };
}

/** The folded row of green cards. */
export const okRowText = (n: number): string => (n === 1 ? tr('1 check OK') : tr('{n} checks OK', { n }));
/** The folded row of snoozed cards. */
export const snoozedRowText = (n: number): string => (n === 1 ? tr('1 check snoozed') : tr('{n} checks snoozed', { n }));

// ---- what it means ----------------------------------------------------------------------------------------------------

/**
 * One line per check: what the finding means for the library, in plain words. Declared through keys() so the locale
 * files carry them. A check this build does not know (a newer server's) leads with its own summary instead.
 */
const IMPACT_KEYS = keys(
  'Readers will find chapters missing in these series.',
  'Some chapters are missing pages.',
  'These chapters could not be downloaded.',
  'These series will not get new chapters.',
  'Series on these sources will not get new chapters.',
  'The same series is in the library more than once.',
  'Chapter numbers look wrong, so reading order may jump.',
  'Sources behind Cloudflare cannot be reached.',
  'A newer version of Uchiyomi is out.',
  'Some extensions cannot add more sources.',
  'New files in the library are not being picked up.',
  'Downloaded chapters are not showing in the library.',
  'Sources that use extensions cannot be reached.',
  'Chapter numbers wait for you to choose.',
  'The same chapter takes up space twice.',
  'Some folders are scanned twice, so series show up twice.',
  'The server is running out of room or cannot reach a folder.',
  'Reading progress is not reaching a tracker.',
  'Some chapter files are empty or broken.',
  'The server cannot write to some series folders.',
  'If the database were lost, recent changes could not be restored.',
  'The database disk is running out of room.',
  'Some of the server\u2019s work is failing behind the scenes.',
  'Scheduled work is not running on time.',
  'Problems may not reach you as notifications.',
  'Reading progress is not syncing with BookOrbit.',
  'Some chapters in the library have lost their files.',
);

export const IMPACT: Readonly<Record<string, (typeof IMPACT_KEYS)[number]>> = {
  'chapter-gaps': IMPACT_KEYS[0],
  'short-chapters': IMPACT_KEYS[1],
  'chapter-failures': IMPACT_KEYS[2],
  'frozen-series': IMPACT_KEYS[3],
  sources: IMPACT_KEYS[4],
  duplicates: IMPACT_KEYS[5],
  outliers: IMPACT_KEYS[6],
  solver: IMPACT_KEYS[7],
  update: IMPACT_KEYS[8],
  'extension-cap': IMPACT_KEYS[9],
  'library-scan': IMPACT_KEYS[10],
  'downloads-missing': IMPACT_KEYS[11],
  'extension-engine': IMPACT_KEYS[12],
  numbering: IMPACT_KEYS[13],
  'saved-twice': IMPACT_KEYS[14],
  'folders-twice': IMPACT_KEYS[15],
  disk: IMPACT_KEYS[16],
  trackers: IMPACT_KEYS[17],
  files: IMPACT_KEYS[18],
  permissions: IMPACT_KEYS[19],
  // The server's newer cards (bff lib/healthExtra.ts, 2026-12-02); an older server never sends them.
  backups: IMPACT_KEYS[20],
  'db-disk': IMPACT_KEYS[21],
  'db-errors': IMPACT_KEYS[22],
  jobs: IMPACT_KEYS[23],
  alerts: IMPACT_KEYS[24],
  bookorbit: IMPACT_KEYS[25],
  'files-present': IMPACT_KEYS[26],
};

export function impactLine(c: Pick<HealthCheck, 'id' | 'status'>): string | null {
  if (c.status === 'ok') return null;
  const k = IMPACT[c.id];
  return k ? tr(k) : null;
}

// ---- how long, and which way ---------------------------------------------------------------------------------------

/** "Since 3d ago"; nothing without a start (an older server, or an ok card). */
export function sinceText(c: Pick<HealthCheck, 'since' | 'status'>): string | null {
  if (c.status === 'ok' || !c.since || !Number.isFinite(Date.parse(c.since))) return null;
  return tr('Since {when}', { when: relativeTime(c.since) });
}

/** The trend chip: an arrow AND a word, never colour alone. Nothing for "same" or no history. */
export function trendChip(c: Pick<HealthCheck, 'trend' | 'status'>): { arrow: string; text: string; tone: 'problem' | 'ok' } | null {
  if (c.status === 'ok') return null;
  if (c.trend === 'worse') return { arrow: '↑', text: tr('Getting worse'), tone: 'problem' };
  if (c.trend === 'better') return { arrow: '↓', text: tr('Getting better'), tone: 'ok' };
  return null;
}

/** "Caused by Extension engine": the card to look at instead, by its id. */
export function rootCauseOf(c: Pick<HealthCheck, 'rootCause'>, checks: readonly Pick<HealthCheck, 'id' | 'title'>[]): { check: string; title: string; text: string } | null {
  const r = c.rootCause;
  if (!r || typeof r.check !== 'string' || !r.check) return null;
  const other = checks.find((x) => x.id === r.check);
  return { check: r.check, title: checkTitle(other ?? { id: r.check, title: r.check }), text: typeof r.text === 'string' ? r.text : '' };
}

/** "Snoozed until Fri 4 Dec": the day the card comes back, in the reader's language. */
export function snoozedUntilText(iso: string | null | undefined): string {
  const at = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(at)) return '';
  let day: string;
  try { day = new Date(at).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }); } catch { day = new Date(at).toDateString(); }
  return tr('Snoozed until {day}', { day });
}

/** The snooze lengths offered, in days. */
export const SNOOZE_DAYS = [1, 7, 30] as const;
export const snoozeLabel = (d: number): string => (d === 1 ? tr('1 day') : tr('{n} days', { n: d }));

// ---- the report's age -------------------------------------------------------------------------------------------------

/** A report older than this is stale: the summary job runs every 6 h, so 7 h means it missed a turn. */
export const STALE_MS = 7 * 3_600_000;

/** Stale by the server's word, or (an older server) by its own clock. */
export function isStale(r: { generatedAt?: string; at?: string; stale?: boolean } | null | undefined, now = Date.now()): boolean {
  if (!r) return false;
  if (typeof r.stale === 'boolean') return r.stale;
  const at = Date.parse(r.generatedAt ?? r.at ?? '');
  return Number.isFinite(at) && now - at > STALE_MS;
}

/** "Health hasn't been checked for 9 hours". */
export function staleText(iso: string | null | undefined, now = Date.now()): string {
  const at = iso ? Date.parse(iso) : NaN;
  const h = Number.isFinite(at) ? Math.max(1, Math.floor((now - at) / 3_600_000)) : 0;
  if (h >= 48) {
    const d = Math.floor(h / 24);
    return d === 1 ? tr('Health hasn’t been checked for 1 day') : tr('Health hasn’t been checked for {n} days', { n: d });
  }
  return h === 1 ? tr('Health hasn’t been checked for 1 hour') : tr('Health hasn’t been checked for {n} hours', { n: h });
}

// ---- history -------------------------------------------------------------------------------------------------------

/**
 * One card's history in a line a phone can read: "Was 12 a week ago". A sparkline 80 px wide held thirty points two
 * pixels apart and a count nobody could read at 390 px, so the page says it in words. Nothing when the history does
 * not reach back three days, or the count then was the count now.
 */
export function historyLine(rows: readonly HealthHistoryRow[] | undefined, check: string, nowCount: number, now = Date.now()): string | null {
  const mine = (rows ?? []).filter((r) => r.check === check && Number.isFinite(Date.parse(r.at)))
    .map((r) => ({ t: Date.parse(r.at), n: Math.max(0, Math.round(r.count)) }))
    .sort((a, b) => a.t - b.t);
  if (!mine.length) return null;
  const weekAgo = now - 7 * 86_400_000;
  const old = mine.filter((r) => r.t <= now - 3 * 86_400_000);
  if (!old.length) return null;
  // The run nearest a week ago (the oldest there is when the history is younger).
  const ref = old.reduce((best, r) => (Math.abs(r.t - weekAgo) < Math.abs(best.t - weekAgo) ? r : best));
  const most = Math.max(...mine.map((r) => r.n));
  const parts: string[] = [];
  if (ref.n !== nowCount) {
    const days = Math.round((now - ref.t) / 86_400_000);
    parts.push(days === 7 ? tr('Was {n} a week ago', { n: ref.n }) : tr('Was {n} {d} days ago', { n: ref.n, d: days }));
  }
  if (most > Math.max(nowCount, ref.n)) parts.push(tr('most in 30 days: {n}', { n: most }));
  return parts.length ? parts.join(' · ') : null;
}

/** A card's finding count, the number its history is in: rows that are findings, not notes. */
export const findingCount = (c: Pick<HealthCheck, 'items'>): number => c.items.filter((it) => !it.info).length;

// ---- last night ------------------------------------------------------------------------------------------------------

/** What the strip needs of a kept run (lib/repairRun.ts RepairRunRecord). */
export interface NightRun { id: string; kind: string; origin: string; status: string; startedAt: number; finishedAt: number | null; ms: number | null; result?: any }

/**
 * The newest nightly's runs: the newest run the nightly started, and the nightly runs that began within three hours of
 * it (Fix everything, then the plain repair after it). Null before any nightly ran.
 */
export function lastNight<T extends NightRun>(runs: readonly T[] | undefined): T[] | null {
  const nightly = (runs ?? []).filter((r) => r.origin === 'nightly' && r.status !== 'running' && Number.isFinite(r.startedAt));
  if (!nightly.length) return null;
  const newest = Math.max(...nightly.map((r) => r.startedAt));
  return nightly.filter((r) => newest - r.startedAt <= 3 * 3_600_000).sort((a, b) => a.startedAt - b.startedAt);
}

/** How long the night's runs took together, start of the first to end of the last. */
export function nightSpanMs(runs: readonly NightRun[]): number | null {
  if (!runs.length) return null;
  const end = Math.max(...runs.map((r) => r.finishedAt ?? (r.ms != null ? r.startedAt + r.ms : r.startedAt)));
  const ms = end - runs[0].startedAt;
  return ms > 0 ? ms : null;
}

/**
 * The nightly ran Safe repair instead of Fix everything because the newest backup was too old to risk the merges and
 * deletes. The server's word for it, in whichever of these the record carries; nothing from a server without the gate.
 */
export function backupGated(runs: readonly NightRun[]): boolean {
  return runs.some((r) => {
    const x = r.result ?? {};
    return x.gate === 'backup' || x.gated === 'backup' || x.gatedBy === 'backup' || x.backupGate === true
      || x.downgraded === 'backup' || x.reason === 'backup' || x.reason === 'backup_old' || x.reason === 'no_recent_backup';
  });
}

/** No nightly for over 30 hours: the 11-18 night nobody noticed. */
export function nightMissed(runs: readonly NightRun[] | null, now = Date.now()): boolean {
  if (!runs?.length) return false;
  return now - runs[runs.length - 1].startedAt > 30 * 3_600_000;
}

/** "04:00 · took 2 min". */
export function nightWhenText(runs: readonly NightRun[]): string {
  if (!runs.length) return '';
  const start = new Date(runs[0].startedAt);
  let clock: string;
  try { clock = start.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }); } catch { clock = start.toTimeString().slice(0, 5); }
  const span = nightSpanMs(runs);
  const when = relativeTime(start.toISOString());
  return [tr('Ran at {clock} ({when})', { clock, when }), span ? tr('took {d}', { d: durationText(span) }) : ''].filter(Boolean).join(' · ');
}
