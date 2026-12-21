// Health over time (2026-12-02, the Health review's "History and trend", "Snooze with expiry" and C5).
//
//  - health_history: one row per check each time a full report is stored -- what it said (status) and how many findings
//    (count), 90 days kept. From it each card's `since` (when its current non-ok streak began) and `trend` (against the
//    latest report at least 20 hours older), and the edge the "Health got worse" push fires on (lib/healthAlerts.ts).
//  - health_snooze: a card, or findings in it, set aside until a date. A snoozed finding is `info` (as an ignored one
//    is), a card whose findings are all snoozed -- or that is snoozed whole -- reads `ok`, and neither counts for the
//    banner, the header or a push until the snooze ends. The page still shows it, with `snoozedUntil`.
//  - fingerprints: a hash of a card's status and its findings' keys. The banner's dismissal follows the report's
//    fingerprint, so a NEW finding inside a card that was already amber brings the banner back; a count moving inside
//    the same findings (4 chapters instead of 3 of one source) does not.
//
// The report is stored as the checks said it (server_settings.health_report); snoozes and the rest are applied when it
// is read (decorateReport) and when the summary is made (lib/healthSummary.ts), so a snooze that ends takes effect
// without running the checks again.
import { createHash } from 'node:crypto';
import { q, one } from './db';
import { allRows, withAll, ALL_ROWS } from './healthKit';
import type { HealthCheck, HealthItem, HealthReport, HealthStatus } from './health';
import { backupWithin, BACKUP_WARN_H } from './healthExtra';

const HOUR = 60 * 60 * 1000;
export const HISTORY_DAYS = 90;
export const STALE_MS = 7 * HOUR;
export const TREND_GAP_MS = 20 * HOUR;
const RANK: Record<HealthStatus, number> = { problem: 0, warn: 1, ok: 2 };

/** The key a finding is snoozed and fingerprinted by: its Ignore key, else the series or source it is about, else its title. */
export function findingKey(i: HealthItem): string {
  return i.key ?? (i.seriesId ? `series:${i.seriesId}` : i.sourceId ? `source:${i.sourceId}` : `title:${i.title}`);
}

/** A card's findings: every row before the cut that is not listed for reference. */
export const findingsOf = (c: HealthCheck): HealthItem[] => allRows(c).filter((i) => !i.info);
/** How many findings a card has: what history keeps and a trend compares. */
export const countOf = (c: HealthCheck): number => (c.status === 'ok' ? 0 : findingsOf(c).length);

const sha = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 16);

/** The card's fingerprint: its status, how many findings and which. */
export function checkFingerprint(c: HealthCheck): string {
  const keys = c.status === 'ok' ? [] : [...new Set(findingsOf(c).map(findingKey))].sort();
  return sha(`${c.id}|${c.status}|${keys.length}|${keys.join('\u0000')}`);
}

/** The report's: every card that found something, by its fingerprint. '' when every card is ok. */
export function reportFingerprint(checks: readonly HealthCheck[]): string {
  const found = checks.filter((c) => c.status !== 'ok');
  return found.length ? sha(found.map((c) => `${c.id}:${checkFingerprint(c)}`).sort().join('|')) : '';
}

// ── snoozes ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Snoozes {
  /** Whole cards: check id -> until (ISO). */
  checks: Map<string, string>;
  /** Findings: check id -> finding key -> until (ISO). */
  findings: Map<string, Map<string, string>>;
  /** The earliest end among them, ms; null with none. */
  firstEnd: number | null;
}
export const noSnoozes = (): Snoozes => ({ checks: new Map(), findings: new Map(), firstEnd: null });

/** The snoozes in force now. Ended ones are deleted on the way. Never throws: a failed read snoozes nothing. */
export async function loadSnoozes(): Promise<Snoozes> {
  await q('DELETE FROM health_snooze WHERE until <= now()').catch(() => {});
  const rows = await q<{ check_id: string; finding: string; until: Date }>('SELECT check_id, finding, until FROM health_snooze').catch(() => []);
  const s = noSnoozes();
  for (const r of rows) {
    const until = new Date(r.until).toISOString();
    if (r.finding) {
      const m = s.findings.get(r.check_id) ?? new Map<string, string>();
      m.set(r.finding, until);
      s.findings.set(r.check_id, m);
    } else s.checks.set(r.check_id, until);
    const t = Date.parse(until);
    if (s.firstEnd === null || t < s.firstEnd) s.firstEnd = t;
  }
  return s;
}

/** One card with its snoozes applied. Never mutates `c`. */
export function snoozeCheck(c: HealthCheck, s: Snoozes): HealthCheck {
  const byKey = s.findings.get(c.id);
  let out: HealthCheck = c;
  if (byKey?.size) {
    const swap = new Map<HealthItem, HealthItem>();
    for (const i of [...allRows(c), ...c.items]) {
      if (i.info || swap.has(i)) continue;
      const until = byKey.get(findingKey(i));
      if (until) swap.set(i, { ...i, info: true, snoozedUntil: until });
    }
    if (swap.size) {
      const had = findingsOf(c).length;
      const all = allRows(c).map((i) => swap.get(i) ?? i);
      const items = c.items.map((i) => swap.get(i) ?? i);
      const left = all.filter((i) => !i.info).length;
      out = { ...c, items };
      delete out[ALL_ROWS];
      if (c[ALL_ROWS]) withAll(out, all);
      if (had && !left && c.status !== 'ok') out = { ...out, status: 'ok', snoozedStatus: c.status };
    }
  }
  const whole = s.checks.get(c.id);
  if (whole) out = { ...out, status: 'ok', snoozedUntil: whole, ...(out.status !== 'ok' ? { snoozedStatus: out.status } : {}) };
  return out;
}

export function applySnoozes(report: HealthReport, s: Snoozes): HealthReport {
  return { ...report, checks: report.checks.map((c) => snoozeCheck(c, s)) };
}

/** Snooze a card (no findings) or findings in it for `days`. The end, ISO. */
export async function snooze(check: string, days: number, findings: readonly string[] | undefined, by: string | null): Promise<string> {
  const keys = findings?.length ? [...new Set(findings)] : [''];
  const row = await one<{ until: Date }>('SELECT now() + make_interval(days => $1::int) AS until', [days]);
  const until = row!.until;
  for (const k of keys) {
    await q(
      `INSERT INTO health_snooze (check_id, finding, until, by_user, at) VALUES ($1, $2, $3, (SELECT id FROM users WHERE id::text = $4), now())
       ON CONFLICT (check_id, finding) DO UPDATE SET until = EXCLUDED.until, by_user = EXCLUDED.by_user, at = now()`,
      [check, k, until, by ?? ''],
    );
  }
  return new Date(until).toISOString();
}

/** End a card's snoozes: every one of it, or only these findings ('' is the whole-card snooze). How many ended. */
export async function unsnooze(check: string, findings?: readonly string[]): Promise<number> {
  const rows = findings?.length
    ? await q('DELETE FROM health_snooze WHERE check_id = $1 AND finding = ANY($2::text[]) RETURNING 1', [check, [...findings]])
    : await q('DELETE FROM health_snooze WHERE check_id = $1 RETURNING 1', [check]);
  return rows.length;
}

/** A card's snoozes now, for the route's answer. */
export async function snoozesOf(check: string): Promise<{ snoozedUntil: string | null; findings: Array<{ key: string; snoozedUntil: string }> }> {
  const rows = await q<{ finding: string; until: Date }>('SELECT finding, until FROM health_snooze WHERE check_id = $1 AND until > now() ORDER BY finding', [check]);
  const whole = rows.find((r) => r.finding === '');
  return {
    snoozedUntil: whole ? new Date(whole.until).toISOString() : null,
    findings: rows.filter((r) => r.finding !== '').map((r) => ({ key: r.finding, snoozedUntil: new Date(r.until).toISOString() })),
  };
}

// ── history ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface HistoryRow { at: string; check: string; status: HealthStatus; count: number }

/** The newest stored row of every check: what the next report is compared with. */
export async function latestHistory(): Promise<Map<string, HistoryRow>> {
  const rows = await q<{ at: Date; check_id: string; status: HealthStatus; count: number }>(
    'SELECT DISTINCT ON (check_id) at, check_id, status, count FROM health_history ORDER BY check_id, at DESC').catch(() => []);
  return new Map(rows.map((r) => [r.check_id, { at: new Date(r.at).toISOString(), check: r.check_id, status: r.status, count: r.count }]));
}

/** Keep what a report said (snoozes applied), one row per check, and let rows past HISTORY_DAYS go. Never throws. */
export async function recordHistory(report: HealthReport): Promise<void> {
  const ids = report.checks.map((c) => c.id);
  const statuses = report.checks.map((c) => c.status);
  const counts = report.checks.map(countOf);
  await q(
    `INSERT INTO health_history (at, check_id, status, count)
     SELECT $1::timestamptz, x.id, x.status, x.n FROM unnest($2::text[], $3::text[], $4::int[]) AS x(id, status, n)`,
    [report.generatedAt, ids, statuses, counts],
  ).catch((e) => console.warn(`[health] history: ${(e as Error)?.message || e}`));
  await q(`DELETE FROM health_history WHERE at < now() - make_interval(days => $1::int)`, [HISTORY_DAYS]).catch(() => {});
}

/** GET /api/admin/health/history: every row of the last `days`, oldest first. */
export async function readHistory(days: number): Promise<HistoryRow[]> {
  const rows = await q<{ at: Date; check_id: string; status: HealthStatus; count: number }>(
    `SELECT at, check_id, status, count FROM health_history WHERE at >= now() - make_interval(days => $1::int) ORDER BY at, check_id`, [days]);
  return rows.map((r) => ({ at: new Date(r.at).toISOString(), check: r.check_id, status: r.status, count: r.count }));
}

export type Trend = 'worse' | 'better' | 'same';
/** Now against then: a worse status is worse whatever the count; the same status compares the counts. Pure. */
export function trendOf(now: { status: HealthStatus; count: number }, then: { status: HealthStatus; count: number } | undefined): Trend | null {
  if (!then) return null;
  const r = RANK[then.status] - RANK[now.status];
  if (r > 0) return 'worse';
  if (r < 0) return 'better';
  return now.count > then.count ? 'worse' : now.count < then.count ? 'better' : 'same';
}

/** Per check: when its current non-ok streak began (the first row after its last ok one), and its row from >= 20 h earlier. */
async function sinceAndThen(at: string): Promise<{ since: Map<string, string>; then: Map<string, { status: HealthStatus; count: number }> }> {
  const since = await q<{ check_id: string; since: Date }>(
    // Each check's last ok row once, then joined: the correlated form looked it up again for EVERY row, and a check with no
    // ok row walked all of its own rows each time -- 10-11 s of one core per Health read on timnode's 24k rows (2026-12-21),
    // 30 ms like this, same answer.
    `WITH last_ok AS (
       SELECT check_id, max(at) AS ok_at FROM health_history WHERE status = 'ok' AND at <= $1::timestamptz GROUP BY check_id)
     SELECT h.check_id, min(h.at) AS since FROM health_history h LEFT JOIN last_ok l USING (check_id)
      WHERE h.at <= $1::timestamptz AND h.at > COALESCE(l.ok_at, '-infinity')
      GROUP BY h.check_id`, [at]).catch(() => []);
  const then = await q<{ check_id: string; status: HealthStatus; count: number }>(
    `SELECT DISTINCT ON (check_id) check_id, status, count FROM health_history
      WHERE at <= $1::timestamptz - make_interval(secs => $2::int) ORDER BY check_id, at DESC`, [at, Math.round(TREND_GAP_MS / 1000)]).catch(() => []);
  return {
    since: new Map(since.map((r) => [r.check_id, new Date(r.since).toISOString()])),
    then: new Map(then.map((r) => [r.check_id, { status: r.status, count: r.count }])),
  };
}

// ── what the nightly will do ──────────────────────────────────────────────────────────────────────────────────────────

/**
 * The cards whose every finding the nightly acts on, by mode. The safe repair (`repair`): it retries failed chapters,
 * replaces or confirms short ones and searches for gap chapters. Fix everything (`autofix`) also tests, unblocks,
 * replaces or retires troubled sources and deletes the later copy of a chapter saved twice. Not here, on purpose: cards
 * it acts on only in part (duplicates it merges only when the AniList entry, language and titles agree; numbering plans
 * only when clean; frozen series only with a working follower) and cards that are the operator's (the engine, the
 * solver, disks, folders).
 */
export const NIGHTLY_FIXES: Record<'repair' | 'autofix', ReadonlySet<string>> = {
  repair: new Set(['chapter-failures', 'short-chapters', 'chapter-gaps']),
  autofix: new Set(['chapter-failures', 'short-chapters', 'chapter-gaps', 'saved-twice', 'sources']),
};

/** The mode tonight's nightly will run: null when it is switched off; `repair` when Fix everything would be gated. */
export async function nightlyModeTonight(): Promise<'repair' | 'autofix' | null> {
  const s = await one<{ enabled: boolean | null; mode: string | null }>(
    'SELECT repair_enabled AS enabled, nightly_mode AS mode FROM server_settings WHERE id = 1').catch(() => null);
  if (!s || s.enabled === false) return null;
  if (s.mode !== 'autofix') return 'repair';
  // The safety gate (server.ts): Fix everything runs only after a recent backup.
  return (await backupWithin(BACKUP_WARN_H)).ok ? 'autofix' : 'repair';
}

// ── the report as the route sends it ─────────────────────────────────────────────────────────────────────────────────

export interface DecoratedReport extends HealthReport {
  stale: boolean;
  fingerprint: string;
}

/** The stored (or fresh) report with its snoozes, history, nightly and fingerprints: GET /api/admin/health. */
export async function decorateReport(report: HealthReport, now = Date.now()): Promise<DecoratedReport> {
  const eff = applySnoozes(report, await loadSnoozes());
  const [{ since, then }, mode] = await Promise.all([sinceAndThen(report.generatedAt), nightlyModeTonight().catch(() => null)]);
  const fixes = mode ? NIGHTLY_FIXES[mode] : new Set<string>();
  const checks = eff.checks.map((c) => {
    const count = countOf(c);
    return {
      ...c,
      since: c.status === 'ok' ? null : since.get(c.id) ?? null,
      trend: trendOf({ status: c.status, count }, then.get(c.id)),
      snoozedUntil: c.snoozedUntil ?? null,
      nightlyFixes: c.status !== 'ok' && fixes.has(c.id),
      rootCause: c.rootCause ?? null,
      fingerprint: checkFingerprint(c),
    };
  });
  return {
    ...eff,
    checks,
    stale: now - Date.parse(report.generatedAt) > STALE_MS,
    fingerprint: reportFingerprint(checks),
  };
}
