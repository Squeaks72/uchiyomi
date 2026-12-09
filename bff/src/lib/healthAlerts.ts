// Health alerts that reach the admins (2026-12-02, the Health review's C4 and N5).
//
// Before this, a check turning red pushed nothing: the six-hourly report only logged, a nightly run that failed or was cut
// off sent nothing, and only the solver had a watch of its own. Each push here goes through notifyAdmins, so each admin's
// own Health alert switches (Profile -> Notifications, app_settings.data.healthPushOff) decide as they do for the others,
// under three new tags, all on by default:
//   'health'   a check got worse: ok -> warn/problem, warn -> problem, or its findings rose by max(3, 20%). Edge-triggered,
//              against the last stored report; one push per report, naming every check that got worse, and at most one
//              per check per 12 hours. Snoozed checks and findings never count (they are ok in the report compared).
//   'nightly'  the nightly repair or Fix everything failed or was interrupted, ran the safe repair because no backup was
//              recent enough (the safety gate), or is overdue. Each run is told about once.
//   'engine'   the extension engine stopped answering or refuses Uchiyomi, and when it is back: state changes only, and
//              the first look after a boot counts as a change when it is already down (as the solver watch does).
// What was already told is kept in server_settings.health_alerts, so a restart does not tell it again.
import { q, one } from './db';
import { notifyAdmins } from './push';
import type { HealthReport, HealthStatus } from './health';
import { countOf, type HistoryRow } from './healthHistory';

const HOUR = 60 * 60 * 1000;
export const WORSE_COOLDOWN_MS = 12 * HOUR;
const HEALTH_URL = '/admin/?tab=Health';
const RANK: Record<HealthStatus, number> = { problem: 0, warn: 1, ok: 2 };

type Sender = (title: string, body: string, url: string, tag: string) => Promise<void>;
let send: Sender = (title, body, url, tag) => notifyAdmins(title, body, url, tag);
/** Tests: catch the pushes instead of sending them. Nothing puts the real one back but calling with no argument. */
export function setHealthAlertSender(fn?: Sender): void {
  send = fn ?? ((title, body, url, tag) => notifyAdmins(title, body, url, tag));
}

interface AlertState {
  /** check id -> when its last "got worse" push went (ISO). */
  worse?: Record<string, string>;
  /** The nightly runs already told about (repair_runs ids), newest last, a few kept. */
  nightlyTold?: string[];
  /** The nightly's last end when an overdue push went (ISO; 'never' for none): one push per overdue stretch. */
  overdueFor?: string;
}
async function readState(): Promise<AlertState> {
  const r = await one<{ s: AlertState | null }>('SELECT health_alerts AS s FROM server_settings WHERE id = 1').catch(() => null);
  return r?.s ?? {};
}
async function writeState(patch: AlertState): Promise<void> {
  await q(`UPDATE server_settings SET health_alerts = COALESCE(health_alerts, '{}'::jsonb) || $1::jsonb WHERE id = 1`, [JSON.stringify(patch)]).catch(() => {});
}

// ── 'health': a check got worse ───────────────────────────────────────────────────────────────────────────────────────

export interface Worse { check: string; title: string; from: HealthStatus; to: HealthStatus; was: number; now: number }

/** The count rose enough to be news: by at least 3, and by at least 20%. */
export const roseEnough = (was: number, now: number): boolean => now - was >= Math.max(3, Math.ceil(was * 0.2));

/** The checks that got worse between the last stored report and this one. Pure. A check with no earlier row is not news. */
export function gotWorse(before: ReadonlyMap<string, Pick<HistoryRow, 'status' | 'count'>>, report: HealthReport): Worse[] {
  const out: Worse[] = [];
  for (const c of report.checks) {
    const prev = before.get(c.id);
    if (!prev || c.status === 'ok') continue;
    const now = countOf(c);
    const worseStatus = RANK[c.status] < RANK[prev.status];
    const sameStatusMore = c.status === prev.status && roseEnough(prev.count, now);
    if (worseStatus || sameStatusMore) out.push({ check: c.id, title: c.title, from: prev.status, to: c.status, was: prev.count, now });
  }
  return out;
}

const word = (s: HealthStatus) => (s === 'problem' ? 'critical' : s === 'warn' ? 'warning' : 'ok');

/** Push what got worse, past each check's cooldown. One push for the lot. */
export async function alertIfWorse(before: ReadonlyMap<string, Pick<HistoryRow, 'status' | 'count'>>, report: HealthReport, now = Date.now()): Promise<Worse[]> {
  const worse = gotWorse(before, report);
  if (!worse.length) return [];
  const state = await readState();
  const told = state.worse ?? {};
  const due = worse.filter((w) => !told[w.check] || now - Date.parse(told[w.check]) >= WORSE_COOLDOWN_MS);
  if (!due.length) return [];
  const lines = due.map((w) => (w.from !== w.to
    ? `${w.title}: ${word(w.from)} → ${word(w.to)}${w.now ? ` (${w.now})` : ''}`
    : `${w.title}: ${w.was} → ${w.now}`));
  const at = new Date(now).toISOString();
  await writeState({ worse: { ...told, ...Object.fromEntries(due.map((w) => [w.check, at])) } });
  await send(due.length === 1 ? `Health got worse: ${due[0].title}` : `Health got worse: ${due.length} checks`, lines.join('\n'), HEALTH_URL, 'health');
  return due;
}

// ── 'nightly': changes waiting for an OK (2026-12-08, lib/repairProposals.ts) ─────────────────────────────────────────

/** Where the proposals are: Health's "Last night" strip. */
export const PROPOSALS_URL = '/admin/?tab=Health#proposals';

/**
 * A nightly Fix everything left `n` changes it would not make on its own (merges, deletes, renumbers): one push for the
 * lot, under the 'nightly' tag, by count alone (a push can land on a lock screen, and a title could be 18+).
 */
export async function alertProposals(n: number): Promise<void> {
  if (n <= 0) return;
  await send(n === 1 ? 'Last night’s repair has 1 change waiting for your OK' : `Last night’s repair has ${n} changes waiting for your OK`,
    'It would not merge, delete or renumber on its own. Open Admin → Health to approve or dismiss.', PROPOSALS_URL, 'nightly')
    .catch(() => {});
}

// ── 'nightly': failed, interrupted, gated, overdue ────────────────────────────────────────────────────────────────────

interface NightlyRow { id: string; kind: string; status: string; finished_at: Date | null; result: { gate?: string; gateReason?: string } | null }

/**
 * Tell about nightly runs that did not end well, each once: failed, interrupted, or the safe repair run in place of Fix
 * everything by the backup gate. And a nightly that is overdue -- more than 1.5 of its intervals since the last one ended
 * -- once per overdue stretch. `lastEnd`/`everyMs`: the nightly's clock (lib/healthExtra.ts jobClocks), null when it is
 * switched off. Called after each nightly tick and with every scheduled Health refresh. Never throws.
 */
export async function checkNightly(clock: { lastEnd: number | null; everyMs: number; running: boolean } | null, now = Date.now()): Promise<string[]> {
  const sent: string[] = [];
  try {
    const state = await readState();
    const told = new Set(state.nightlyTold ?? []);
    const rows = await q<NightlyRow>(
      `SELECT id::text AS id, kind, status, finished_at, result FROM repair_runs
        WHERE origin = 'nightly' AND finished_at IS NOT NULL AND finished_at > now() - interval '3 days'
        ORDER BY finished_at DESC LIMIT 10`).catch(() => [] as NightlyRow[]);
    const fresh: string[] = [];
    for (const r of rows.reverse()) {
      if (told.has(r.id)) continue;
      const name = r.kind === 'autofix' ? 'Fix everything' : 'repair';
      if (r.status === 'failed' || r.status === 'interrupted') {
        await send(`The nightly ${name} ${r.status === 'failed' ? 'failed' : 'was interrupted'}`,
          r.status === 'failed' ? 'It stopped with an error. Open Health or Admin → Tasks to see what it got done.'
            : 'The server stopped or restarted while it ran. The next nightly picks up what it did not reach.',
          HEALTH_URL, 'nightly');
        sent.push(r.id);
      } else if (r.result?.gate) {
        await send('The nightly ran the safe repair instead of Fix everything',
          'No backup succeeded in the last 26 hours, so nothing that cannot be undone ran. Check Backups on the Health page.',
          HEALTH_URL, 'nightly');
        sent.push(r.id);
      }
      fresh.push(r.id);
    }
    const patch: AlertState = {};
    if (fresh.length) patch.nightlyTold = [...(state.nightlyTold ?? []), ...fresh].slice(-30);
    if (clock && !clock.running && clock.lastEnd !== null && now - clock.lastEnd > 1.5 * clock.everyMs) {
      const stretch = new Date(clock.lastEnd).toISOString();
      if (state.overdueFor !== stretch) {
        await send('The nightly repair is overdue',
          `It last finished ${Math.round((now - clock.lastEnd) / HOUR)} hours ago. Check Health → Scheduled jobs, and the server's log.`,
          HEALTH_URL, 'nightly');
        patch.overdueFor = stretch;
        sent.push('overdue');
      }
    }
    if (Object.keys(patch).length) await writeState(patch);
  } catch (e) {
    console.warn(`[health] nightly alert: ${(e as Error)?.message || e}`);
  }
  return sent;
}

// ── 'engine': the extension engine down, and back ─────────────────────────────────────────────────────────────────────

/** null: nothing known yet (the first look after a boot). */
let engineWasBad: boolean | null = null;
/** Tests: forget what the watch saw. */
export function resetEngineWatch(): void { engineWasBad = null; }

/**
 * One look at the engine's state (lib/sources/suwayomi/engineState.ts, after a probe). Pushes on a change -- down or back
 * -- and on the first look when it is already down, the solver watch's rule (server.ts). `state` null: no engine is set
 * up, nothing to watch. Returns what it sent, for the tests.
 */
export async function engineWatchTick(state: string | null, summary: string): Promise<'down' | 'back' | null> {
  if (state === null || state === 'off' || state === 'switched_off') { engineWasBad = null; return null; }
  const bad = state === 'unreachable' || state === 'incompatible';
  const change = engineWasBad === null ? bad : bad !== engineWasBad;
  engineWasBad = bad;
  if (!change) return null;
  await send(bad ? 'Extension engine needs attention' : 'Extension engine is back', summary, HEALTH_URL, 'engine');
  return bad ? 'down' : 'back';
}
