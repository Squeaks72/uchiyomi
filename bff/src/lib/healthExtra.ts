// Health, round 2 (2026-12-02, the Health review's N1-N8): seven cards for what went wrong on this server without Health
// noticing.
//
//  backups        the last good backup's age, a failed last attempt, and whether it sits on the database's own disk
//  db-disk        free space where the database and /config live -- the disk card measures the downloads disk only, and
//                 the pool that filled up on 2026-12-01 was the one holding databases
//  db-errors      SQL errors that mean code and schema disagree (lib/db.ts noteDbError): spread_marks.pages was missing
//                 for weeks with Health green
//  jobs           the scheduled jobs against their cadence: no nightly ran on 2026-11-18 and nothing said so
//  alerts         no admin has a push device and no notification target takes Health: nothing here can reach anyone
//  bookorbit      an enabled BookOrbit link that keeps failing or has not synced for two hours
//  files-present  up to 200 random chapters' files, stat()ed: a share unmounted or a mover rename shows as files gone
//
// Each is a few queries or stat calls -- never a walk -- because the report runs every six hours and after every change.
// Their sentences go out as the `text` code (lib/said.ts): English the web shows as sent, so no web word list had to
// change with them.
import { stat as fsStat, statfs as fsStatfs } from 'fs/promises';
import path from 'path';
import { q, one, recentDbErrors } from './db';
import { env } from '../env';
import { visibleToAll } from './visibility';
import { listBackups } from './backup';
import { isDesktop } from './desktop';
import { OWNED } from './backend';
import { lastRun } from './jobClock';
import { pushEnabled } from './push';
import { LIBRARY_ROOT } from './library';
import { runtime } from './runtime';
import { detailOf, say, summaryOf, noteOf } from './said';
import type { HealthCheck, HealthItem, HealthStatus } from './health';

import { EXTRA_CHECKS } from './healthKit';
export { EXTRA_CHECKS };
export type ExtraCheck = typeof EXTRA_CHECKS[number];

const HOUR = 60 * 60 * 1000;
/**
 * lib/repair.ts REPAIR_HOURS, read the same way. Not imported: repair.ts reaches the updater as it loads, and this module
 * loads under lib/health.ts, which the updater's own imports reach -- a cycle that left a constant uninitialised.
 */
const REPAIR_HOURS = (() => {
  const n = Number(process.env.REPAIR_HOURS);
  return Number.isFinite(n) && n > 0 ? Math.min(168, Math.max(1, Math.floor(n))) : 24;
})();
const GB = 2 ** 30;
const text = (t: string) => say('text', { text: t });
const line = (t: string) => detailOf([text(t)]);
const summary = (t: string) => summaryOf([text(t)]);
const note = (t: string) => noteOf([text(t)]);
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
/** "3 h", "2 days": how long ago, roughly. */
export function ago(ms: number): string {
  const h = Math.max(0, ms) / HOUR;
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
  if (h < 48) return `${Math.round(h)} h`;
  return `${Math.round(h / 24)} days`;
}
const gb = (bytes: number) => `${(bytes / GB).toFixed(1)} GB`;

/** The disk calls the cards make. A test hands in its own. */
export interface ExtraFs {
  stat(p: string): Promise<{ dev: number | bigint }>;
  statfs(p: string): Promise<{ bavail: number | bigint; bsize: number | bigint; blocks: number | bigint }>;
}
let fsx: ExtraFs = { stat: fsStat, statfs: fsStatfs };
/** Tests: stand in for the disk; nothing puts it back. */
export function setExtraFs(f?: ExtraFs): void { fsx = f ?? { stat: fsStat, statfs: fsStatfs }; }

/**
 * Where Postgres keeps its data, when it is on this machine: `SHOW data_directory` (the all-in-one image's /data/pg), else
 * PGDATA. Null when neither names a folder this process can see (a database in another container). Asked once.
 */
let dataDir: Promise<string | null> | null = null;
export function dbDataDir(): Promise<string | null> {
  dataDir ??= (async () => {
    const r = await one<{ data_directory: string }>('SHOW data_directory').catch(() => null);
    for (const d of [r?.data_directory, process.env.PGDATA]) {
      if (d && await fsx.stat(d).then(() => true, () => false)) return d;
    }
    return null;
  })();
  return dataDir;
}
/** Tests: ask again. */
export function forgetDbDataDir(): void { dataDir = null; }

// ── backups ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export const BACKUP_WARN_H = 26;
export const BACKUP_PROBLEM_H = 50;

/** When the newest complete backup was made (ms), or null: its folder in BACKUP_DIR, which only a good run leaves. */
export async function lastGoodBackup(): Promise<number | null> {
  const { runs } = await listBackups().catch(() => ({ runs: [] as Array<{ at: string }> }));
  const t = runs.map((r) => Date.parse(r.at)).filter((x) => Number.isFinite(x)).sort((a, b) => b - a)[0];
  return t ?? null;
}

/** A backup succeeded within `hours`: what the nightly's safety gate asks before it runs Fix everything (server.ts). */
export async function backupWithin(hours: number, now = Date.now()): Promise<{ ok: boolean; lastGood: number | null }> {
  const lastGood = await lastGoodBackup();
  return { ok: lastGood !== null && now - lastGood <= hours * HOUR, lastGood };
}

async function backups(): Promise<HealthCheck> {
  const s = await one<{ enabled: boolean | null; last_run: Date | null; last_result: { failed?: boolean; error?: string } | null }>(
    'SELECT backup_enabled AS enabled, backup_last_run AS last_run, backup_last_result AS last_result FROM server_settings WHERE id = 1',
  ).catch(() => null);
  const base = { id: 'backups', title: 'Backups' };
  const now = Date.now();
  const lastGood = await lastGoodBackup();
  const failed = s?.last_result?.failed === true;
  const items: HealthItem[] = [];
  let status: HealthStatus = 'ok';
  let head: string;
  if (s?.enabled === false) {
    head = 'the nightly backup is switched off';
    items.push({ title: 'Nightly backup', ...line('Switched off in Admin → Settings. Run now under Tasks still backs up.'), info: true });
  } else if (failed) {
    status = 'problem';
    head = 'the last backup failed';
    items.push({
      title: 'Last backup',
      ...line(`Failed ${s?.last_run ? `${ago(now - new Date(s.last_run).getTime())} ago` : ''}: ${String(s?.last_result?.error ?? 'no reason recorded').slice(0, 300)}`),
      key: 'backup:failed',
    });
  } else if (lastGood === null && !s?.last_run) {
    head = 'no backup has run yet';
  } else {
    const age = lastGood === null ? Infinity : now - lastGood;
    status = age > BACKUP_PROBLEM_H * HOUR ? 'problem' : age > BACKUP_WARN_H * HOUR ? 'warn' : 'ok';
    head = lastGood === null ? 'no backup is in the backup folder' : `the last good backup is ${ago(age)} old`;
    if (status !== 'ok') {
      items.push({
        title: 'Last good backup',
        ...line(lastGood === null
          ? `The backup folder (${env.BACKUP_DIR}) holds no complete backup.`
          : `Made ${new Date(lastGood).toISOString().slice(0, 16).replace('T', ' ')} UTC, more than ${status === 'problem' ? BACKUP_PROBLEM_H : BACKUP_WARN_H} hours ago.`),
        key: 'backup:old',
      });
    }
  }
  // Same filesystem as the database: one dead disk takes both. A statement, never a finding.
  const data = await dbDataDir();
  if (data) {
    const [a, b] = await Promise.all([fsx.stat(env.BACKUP_DIR).catch(() => null), fsx.stat(data).catch(() => null)]);
    if (a && b && String(a.dev) === String(b.dev)) {
      items.push({ title: 'Where backups are kept', ...line('The backups are on the same disk as the database: a copy somewhere else (another disk, another machine) is what survives that disk failing.'), info: true });
    }
  }
  return {
    ...base, status, ...summary(head),
    ...note(`Warns when the newest backup is more than ${BACKUP_WARN_H} hours old, and is critical past ${BACKUP_PROBLEM_H} hours or when the last attempt failed. The nightly Fix everything runs only after a backup in the last ${BACKUP_WARN_H} hours.`),
    items,
  };
}

// ── the database's disk ──────────────────────────────────────────────────────────────────────────────────────────────

/** How a disk stands: critical under 5% or 5 GB free, a warning under 15% or 20 GB. Pure. */
export function dbSpaceLevel(free: number, total: number): HealthStatus {
  if (total <= 0) return 'ok';
  const pct = free / total;
  if (pct < 0.05 || free < 5 * GB) return 'problem';
  if (pct < 0.15 || free < 20 * GB) return 'warn';
  return 'ok';
}

async function dbDisk(): Promise<HealthCheck | null> {
  const dirs = [
    { label: 'Database', dir: await dbDataDir() },
    { label: 'Config', dir: env.CONFIG_DIR },
  ].filter((d): d is { label: string; dir: string } => !!d.dir);
  const seen = new Map<string, { labels: string[]; dir: string; free: number; total: number }>();
  for (const d of dirs) {
    const st = await fsx.stat(d.dir).catch(() => null);
    if (!st) continue;
    const fs = await fsx.statfs(d.dir).catch(() => null);
    if (!fs) continue;
    const key = String(st.dev);
    const got = seen.get(key);
    if (got) { got.labels.push(d.label); continue; }
    seen.set(key, { labels: [d.label], dir: d.dir, free: Number(fs.bavail) * Number(fs.bsize), total: Number(fs.blocks) * Number(fs.bsize) });
  }
  if (!seen.size) return null;
  const size = await one<{ n: number }>('SELECT pg_database_size(current_database())::bigint AS n').catch(() => null);
  const items: HealthItem[] = [];
  let worst: HealthStatus = 'ok';
  for (const d of seen.values()) {
    const level = dbSpaceLevel(d.free, d.total);
    if (level === 'problem' || (level === 'warn' && worst === 'ok')) worst = level;
    const pct = d.total ? Math.round((d.free / d.total) * 100) : 0;
    items.push({
      title: d.labels.join(' and '),
      ...line(`${gb(d.free)} free of ${gb(d.total)} (${pct}%) at ${d.dir}`),
      ...(level === 'ok' ? { info: true } : { key: `space:${d.labels.join('+').toLowerCase()}` }),
    });
  }
  if (size?.n) items.push({ title: 'Database size', ...line(`${gb(Number(size.n))}`), info: true });
  const live = items.filter((i) => !i.info).length;
  return {
    id: 'db-disk', title: 'Database and config disk', status: worst,
    ...summary(live ? `${live} ${plural(live, 'disk is', 'disks are')} running out of space` : 'enough free space for the database and config'),
    ...note('A full disk under the database stops every write: reading progress, downloads, logins. Warns under 15% or 20 GB free, critical under 5% or 5 GB.'),
    items,
  };
}

// ── database errors ───────────────────────────────────────────────────────────────────────────────────────────────────

const CODE_NAMES: Record<string, string> = {
  '42703': 'Missing column', '42P01': 'Missing table', '42883': 'Missing function', '23502': 'Required value missing',
};

async function dbErrors(): Promise<HealthCheck> {
  const rows = await recentDbErrors(new Date(Date.now() - 24 * HOUR));
  return {
    id: 'db-errors', title: 'Database errors', status: rows.length ? 'problem' : 'ok',
    ...summary(rows.length
      ? `${rows.length} kind${plural(rows.length, '', 's')} of database error in the last 24 hours`
      : 'no schema errors in the last 24 hours'),
    ...note('Errors that mean the code and the database disagree -- a column or table that is not there, a value a column requires. Something is broken until an update or a fix; a restart does not help. Counted per message.'),
    items: rows.slice(0, 20).map((r) => ({
      title: CODE_NAMES[r.code] ?? `Error ${r.code}`,
      ...line(`${r.message} — ${r.count} time${plural(r.count, '', 's')}, last ${r.lastAt.slice(0, 16).replace('T', ' ')} UTC${r.sample ? `. Query: ${r.sample.slice(0, 160)}` : ''}`),
      key: `db:${r.message.slice(0, 200)}`,
    })),
  };
}

// ── scheduled jobs ────────────────────────────────────────────────────────────────────────────────────────────────────

export interface JobClock { id: string; name: string; last: number | null; everyMs: number; running?: boolean }
/** How late a job is: a warning past 1.5x its interval, critical past 3x. Never run, or running now: fine. Pure. */
export function jobLevel(j: JobClock, now: number): HealthStatus {
  if (j.last === null || j.running) return 'ok';
  const late = now - j.last;
  if (late > 3 * j.everyMs) return 'problem';
  if (late > 1.5 * j.everyMs) return 'warn';
  return 'ok';
}

/** The nightly repair's last end, whichever it ran (server.ts lastRepairEnd's rule): ms, or null. */
export async function lastNightlyEnd(): Promise<number | null> {
  const r = await one<{ last: Date | null }>(
    `SELECT GREATEST(st.repair_last_run,
                     (SELECT max(r.finished_at) FROM repair_runs r WHERE r.kind = 'autofix' AND r.origin = 'nightly' AND r.status <> 'interrupted')) AS last
       FROM server_settings st WHERE st.id = 1`).catch(() => null);
  return r?.last ? new Date(r.last).getTime() : null;
}

export async function jobClocks(): Promise<JobClock[]> {
  const s = await one<{
    repair_enabled: boolean | null; repair_hour: number | null; backup_enabled: boolean | null; backup_last_run: Date | null;
    updater_hours: number | null; updater_last_run: Date | null;
  }>('SELECT repair_enabled, repair_hour, backup_enabled, backup_last_run, updater_hours, updater_last_run FROM server_settings WHERE id = 1')
    .catch(() => null);
  const out: JobClock[] = [];
  if (OWNED && s?.repair_enabled !== false) {
    out.push({
      id: 'repair', name: 'Nightly repair', last: await lastNightlyEnd(),
      everyMs: (s?.repair_hour != null ? 24 : REPAIR_HOURS) * HOUR, running: runtime.repairing || runtime.autofixing,
    });
  }
  if (s?.backup_enabled !== false) {
    out.push({ id: 'backup', name: 'Backup', last: s?.backup_last_run ? new Date(s.backup_last_run).getTime() : null, everyMs: 24 * HOUR, running: runtime.backingUp });
  }
  if (OWNED) {
    const hours = Math.min(168, Math.max(1, Number(s?.updater_hours) || 6));
    out.push({ id: 'sweep', name: 'Chapter sweep', last: s?.updater_last_run ? new Date(s.updater_last_run).getTime() : null, everyMs: hours * HOUR, running: runtime.updating });
  }
  out.push({ id: 'watchdog', name: 'Source check', last: await lastRun('watchdog', 'SELECT max(checked_at) AS at FROM source_health'), everyMs: 24 * HOUR });
  return out;
}

async function jobs(): Promise<HealthCheck | null> {
  // A desktop app is off for most of the day: every job is "late" by design there.
  if (isDesktop()) return null;
  const now = Date.now();
  const clocks = await jobClocks();
  let worst: HealthStatus = 'ok';
  const items: HealthItem[] = clocks.map((j) => {
    const level = jobLevel(j, now);
    if (level === 'problem' || (level === 'warn' && worst === 'ok')) worst = level;
    const every = ago(j.everyMs).replace(/^24 h$/, '1 day');
    return {
      title: j.name,
      ...line(j.running ? 'running now'
        : j.last === null ? 'has not run yet'
          : `last ran ${ago(now - j.last)} ago; it runs every ${every}`),
      ...(level === 'ok' ? { info: true } : { key: `job:${j.id}` }),
    };
  });
  const late = items.filter((i) => !i.info).length;
  return {
    id: 'jobs', title: 'Scheduled jobs', status: worst,
    ...summary(late ? `${late} scheduled job${plural(late, ' is', 's are')} overdue` : 'every scheduled job is on time'),
    ...note('Each job against its own interval: a warning when it is 1.5 times overdue, critical at 3 times. A job that stops running says nothing by itself; this is where it shows.'),
    items,
  };
}

// ── alert channel ─────────────────────────────────────────────────────────────────────────────────────────────────────

async function alerts(): Promise<HealthCheck> {
  const [push, targets] = await Promise.all([
    pushEnabled()
      ? one<{ n: number }>(`SELECT count(*)::int AS n FROM push_subscriptions p JOIN users u ON u.id = p.user_id WHERE u.role = 'admin' AND NOT u.disabled`).catch(() => null)
      : Promise.resolve({ n: 0 }),
    one<{ n: number; failing: number }>(
      `SELECT count(*)::int AS n, count(*) FILTER (WHERE COALESCE(t.consecutive_failures, 0) > 0)::int AS failing FROM notify_targets t
        WHERE t.enabled AND 'health' = ANY(t.events)
          AND (t.user_id IS NULL OR EXISTS (SELECT 1 FROM users u WHERE u.id = t.user_id AND u.role = 'admin'))`).catch(() => null),
  ]);
  const devices = push?.n ?? 0;
  const channels = targets?.n ?? 0;
  const none = !devices && !channels;
  const items: HealthItem[] = [
    {
      title: 'Admin devices with push',
      ...line(pushEnabled() ? `${devices}` : 'push is not set up on this server (no VAPID keys)'),
      ...(none ? { key: 'alerts:none' } : { info: true }),
    },
    { title: 'Notification targets taking Health', ...line(`${channels}${targets?.failing ? `, ${targets.failing} failing lately` : ''}`), info: true },
  ];
  return {
    id: 'alerts', title: 'Health alerts', status: none ? 'warn' : 'ok',
    ...summary(none ? "Health can't reach you" : `alerts go to ${devices} device${plural(devices, '', 's')} and ${channels} target${plural(channels, '', 's')}`),
    ...note('Turn on notifications on a device in Profile → Notifications, or add a notification target that takes Health in Admin → Settings → Notifications. Without either, a problem is only seen by opening this page.'),
    items,
  };
}

// ── BookOrbit sync ────────────────────────────────────────────────────────────────────────────────────────────────────

export const BOOKORBIT_STALE_MS = 2 * HOUR;

async function bookorbit(): Promise<HealthCheck | null> {
  const links = await q<{ user_id: string; username: string | null; last_run: Date | null; last_error: string | null }>(
    `SELECT b.user_id, u.username, b.last_run, b.last_error FROM bookorbit_link b LEFT JOIN users u ON u.id = b.user_id WHERE b.enabled`,
  ).catch(() => null);
  if (!links?.length) return null;
  const now = Date.now();
  const items: HealthItem[] = links.map((l) => {
    const last = l.last_run ? new Date(l.last_run).getTime() : null;
    const stale = last !== null && now - last > BOOKORBIT_STALE_MS;
    const bad = !!l.last_error || stale;
    return {
      title: `BookOrbit sync${l.username ? ` (${l.username})` : ''}`,
      ...line([
        l.last_error ? `the last sync failed: ${l.last_error.slice(0, 200)}` : null,
        last === null ? 'no successful sync yet' : `last successful sync ${ago(now - last)} ago`,
      ].filter(Boolean).join('; ')),
      ...(bad ? { key: `bookorbit:${l.user_id}` } : { info: true }),
    };
  });
  const bad = items.filter((i) => !i.info).length;
  return {
    id: 'bookorbit', title: 'BookOrbit sync', status: bad ? 'warn' : 'ok',
    ...summary(bad ? `${bad} BookOrbit link${plural(bad, ' is', 's are')} not syncing` : 'reading progress syncs with BookOrbit'),
    ...note('A sync runs every 30 seconds. Warns when the last one failed, or when none succeeded for two hours. Settings → BookOrbit has the link.'),
    items,
  };
}

// ── chapter files present ─────────────────────────────────────────────────────────────────────────────────────────────

export const FILES_SAMPLE = 200;

async function filesPresent(): Promise<HealthCheck | null> {
  if (!OWNED) return null;
  const rows = await q<{ id: string; series_id: string; title: string; number: number; root: string | null; file: string }>(
    `SELECT b.id, b.series_id, s.title, b.number, b.root, b.file FROM lib_books b JOIN lib_series s ON s.id = b.series_id
      WHERE b.pruned_at IS NULL AND ${visibleToAll('s')} ORDER BY random() LIMIT ${FILES_SAMPLE}`,
  ).catch(() => null);
  if (!rows?.length) return null;
  const missing: typeof rows = [];
  // A few at a time: a stat on a NAS share is a network round trip, and two hundred at once is a burst it notices.
  for (let i = 0; i < rows.length; i += 16) {
    await Promise.all(rows.slice(i, i + 16).map(async (r) => {
      const abs = path.join(r.root || LIBRARY_ROOT, r.file);
      const gone = await fsx.stat(abs).then(() => false, (e: NodeJS.ErrnoException) => e?.code === 'ENOENT' || e?.code === 'ENOTDIR');
      if (gone) missing.push(r);
    }));
  }
  const n = missing.length;
  const items: HealthItem[] = n
    ? [
      // ONE finding, whatever the sample found: the sample is random, and a finding per file would be a new finding (and
      // the banner back) on every run. The files are listed under it.
      { title: 'Chapter files missing', ...line(`${n} of ${rows.length} chapters sampled have no file on disk`), key: 'files:missing' },
      ...missing.slice(0, 50).map((r) => ({
        seriesId: r.series_id, title: r.title, bookId: r.id, number: Number(r.number),
        ...line(`chapter ${Number(r.number)}: ${path.join(r.root || LIBRARY_ROOT, r.file)} is not there`), info: true,
      })),
    ]
    : [];
  return {
    id: 'files-present', title: 'Chapter files on disk', status: n ? 'warn' : 'ok',
    ...summary(n ? `${n} of ${rows.length} sampled chapter files are missing` : `all ${rows.length} sampled chapter files are on disk`),
    ...note(`Each run looks for the files of up to ${FILES_SAMPLE} random chapters. Missing ones mean a share that is not mounted, files moved or renamed outside Uchiyomi, or a disk problem; a library scan drops chapters whose files are really gone.`),
    items,
  };
}

// ── the run ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const RUN: Record<ExtraCheck, () => Promise<HealthCheck | null>> = {
  backups, 'db-disk': dbDisk, 'db-errors': dbErrors, jobs, alerts, bookorbit, 'files-present': filesPresent,
};

/** Every extra card, each on its own: one that throws is left out, never the report. */
export function extraChecks(): Array<Promise<HealthCheck | null>> {
  return EXTRA_CHECKS.map((id) => RUN[id]().catch((e) => {
    console.warn(`[health] ${id}: ${(e as Error)?.message || e}`);
    return null;
  }));
}

/** One extra card again (the row's Recheck). */
export async function extraCheck(id: string): Promise<HealthCheck | null> {
  const run = RUN[id as ExtraCheck];
  return run ? run().catch(() => null) : null;
}
