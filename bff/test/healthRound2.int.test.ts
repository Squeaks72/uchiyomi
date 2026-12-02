// Health round 2 (2026-12-02) against a database: history, since and trend, snoozes and their routes, the summary's
// fingerprint, the "got worse" / nightly / engine pushes, the persisted scan result, the nightly's repair_last_run, and
// the seven new cards. The pure rules are in healthRound2.test.ts.
//
// Skipped unless TEST_DATABASE_URL is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const DSN = process.env.TEST_DATABASE_URL;
const BACKUPS = mkdtempSync(join(tmpdir(), 'h2-backups-'));
if (DSN) {
  process.env.DATABASE_URL = DSN;
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-16-chars';
  process.env.CONFIG_DIR = process.env.CONFIG_DIR || '/tmp/uchiyomi-test-config';
  process.env.LIBRARY_BACKEND = 'owned';
  process.env.BACKUP_DIR = BACKUPS;
}
const skip = DSN ? false : 'set TEST_DATABASE_URL to run';
test.after(() => rmSync(BACKUPS, { recursive: true, force: true }));

async function setup() {
  const { migrate } = await import('../src/lib/migrate');
  await migrate();
  const { q } = await import('../src/lib/db');
  await q('UPDATE server_settings SET update_check = false WHERE id = 1');
  return { q };
}

const card = (id: string, status: 'ok' | 'warn' | 'problem', keys: string[] = []) =>
  ({ id, title: id.toUpperCase(), status, summary: `${id} ${status}`, items: keys.map((k) => ({ title: k, detail: k, key: k })) });
const report = (at: string, ...checks: any[]) => ({ generatedAt: at, checks });

test('history, since and trend; the summary\'s fingerprint follows new findings; snoozes and their routes', { skip }, async () => {
  const { q } = await setup();
  const hs = await import('../src/lib/healthSummary');
  const { setHealthAlertSender } = await import('../src/lib/healthAlerts');
  const { decorateReport } = await import('../src/lib/healthHistory');
  const sent: Array<{ title: string; body: string; tag: string }> = [];
  setHealthAlertSender(async (title, body, _url, tag) => { sent.push({ title, body, tag }); });
  await q('DELETE FROM health_history');
  try {
    const H = 3600_000;
    const t0 = Date.now() - 30 * H;
    const iso = (t: number) => new Date(t).toISOString();
    // Thirty hours ago all fine, then sources turned amber with one source, then a second.
    await hs.storeHealthSummary(report(iso(t0), card('sources', 'ok'), card('disk', 'ok')) as any);
    const s1 = await hs.storeHealthSummary(report(iso(t0 + 2 * H), card('sources', 'warn', ['source:a']), card('disk', 'ok')) as any);
    assert.deepEqual(sent.map((s) => s.tag), ['health'], 'ok -> warn is news');
    assert.match(sent[0].title, /Health got worse: SOURCES/);
    const s2 = await hs.storeHealthSummary(report(iso(t0 + 3 * H), card('sources', 'warn', ['source:a']), card('disk', 'ok')) as any);
    assert.equal(s2.key, s1.key, 'the same findings: the same key');
    const s3 = await hs.storeHealthSummary(report(iso(t0 + 4 * H), card('sources', 'warn', ['source:a', 'source:b']), card('disk', 'ok')) as any);
    assert.notEqual(s3.key, s1.key, 'a new finding inside an amber card brings the banner back');
    assert.equal(s3.fingerprint, s3.key);
    assert.equal(s3.checks[0].count, 2);
    assert.equal(sent.length, 1, 'one more finding is not "clearly more", and the card is within its cooldown');

    const now = report(iso(Date.now()), card('sources', 'warn', ['source:a', 'source:b', 'source:c']), card('disk', 'ok'));
    await hs.storeHealthSummary(now as any);
    const d = await decorateReport(now as any);
    const src = d.checks.find((c) => c.id === 'sources')!;
    assert.equal(src.since, iso(t0 + 2 * H), 'since: the first non-ok report after the last ok one');
    assert.equal(src.trend, 'worse', 'three findings against two in the latest report at least 20 hours older');
    assert.equal(src.rootCause, null);
    assert.equal(src.nightlyFixes, false, 'the safe repair (the default nightly) does not act on sources');
    const fails = await decorateReport(report(iso(Date.now()), card('chapter-failures', 'warn', ['source:a'])) as any);
    assert.equal(fails.checks[0].nightlyFixes, true, 'it retries failed chapters');
  } catch (e) {
    throw e;
  } finally {
    setHealthAlertSender();
  }
});

test('the routes: history, snooze, the summary\'s stale and generatedAt', { skip }, async () => {
  const { q } = await setup();
  const Fastify = (await import('fastify')).default;
  const jwt = (await import('@fastify/jwt')).default;
  const { setHealthAlertSender } = await import('../src/lib/healthAlerts');
  setHealthAlertSender(async () => {});
  const app = Fastify();
  await app.register(jwt, { secret: process.env.JWT_SECRET! });
  await app.register((await import('../src/routes/admin')).default);
  await app.ready();
  await q(`DELETE FROM users WHERE username = 'h2-admin'`);
  const admin = (await q<{ id: string }>(`INSERT INTO users (username, display_name, password_hash, role, auth_kind)
                                           VALUES ('h2-admin','h2-admin','x','admin','password') RETURNING id`))[0].id;
  const as = { authorization: `Bearer ${app.jwt.sign({ sub: admin, role: 'admin' })}` };
  try {
    const hs = await import('../src/lib/healthSummary');
    // A stored report eight hours old, with a red disk card.
    const old = new Date(Date.now() - 8 * 3600_000).toISOString();
    await hs.storeHealthSummary(report(old, card('disk', 'problem', ['space:downloads', 'folder:library'])) as any);
    const h = (await app.inject({ method: 'GET', url: '/api/admin/health', headers: as })).json();
    assert.equal(h.generatedAt, old);
    assert.equal(h.stale, true, 'more than 7 hours old');
    assert.ok(h.fingerprint);
    const disk = h.checks.find((c: any) => c.id === 'disk');
    for (const f of ['since', 'trend', 'snoozedUntil', 'nightlyFixes', 'rootCause', 'fingerprint']) assert.ok(f in disk, `check without ${f}`);
    const sum = (await app.inject({ method: 'GET', url: '/api/admin/health/summary', headers: as })).json().summary;
    assert.deepEqual([sum.generatedAt, sum.stale, sum.count, sum.checks[0].count], [old, true, 1, 2]);

    // Snooze one finding: the card stays red. Snooze the other: it reads ok, and the banner has nothing.
    let r = await app.inject({ method: 'POST', url: '/api/admin/health/disk/snooze', headers: as, payload: { days: 7, findings: ['space:downloads'] } });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().findings[0].key, 'space:downloads');
    assert.equal((await app.inject({ method: 'GET', url: '/api/admin/health', headers: as })).json().checks.find((c: any) => c.id === 'disk').status, 'problem');
    r = await app.inject({ method: 'POST', url: '/api/admin/health/disk/snooze', headers: as, payload: { days: 1 } });
    assert.ok(r.json().snoozedUntil);
    const snoozed = (await app.inject({ method: 'GET', url: '/api/admin/health', headers: as })).json().checks.find((c: any) => c.id === 'disk');
    assert.deepEqual([snoozed.status, snoozed.snoozedStatus, !!snoozed.snoozedUntil], ['ok', 'problem', true]);
    const quiet = (await app.inject({ method: 'GET', url: '/api/admin/health/summary', headers: as })).json().summary;
    assert.deepEqual([quiet.count, quiet.key], [0, ''], 'a snoozed card is no banner');
    assert.equal((await app.inject({ method: 'POST', url: '/api/admin/health/disk/snooze', headers: as, payload: { days: 3 } })).statusCode, 400);
    // Ended: back at once, without running the checks.
    r = await app.inject({ method: 'DELETE', url: '/api/admin/health/disk/snooze', headers: as });
    assert.equal(r.json().ended, 2);
    assert.equal((await app.inject({ method: 'GET', url: '/api/admin/health/summary', headers: as })).json().summary.count, 1);
    // A snooze that ran out while stored: the summary is made again when read.
    await q(`INSERT INTO health_snooze (check_id, finding, until) VALUES ('disk', '', now() + interval '1 second')`);
    await hs.restoreHealthSummary();
    assert.equal((await hs.readHealthSummary())!.count, 0);
    await new Promise((res) => setTimeout(res, 1200));
    assert.equal((await hs.readHealthSummary())!.count, 1, 'an ended snooze counts again on the next read');

    const hist = (await app.inject({ method: 'GET', url: '/api/admin/health/history?days=30', headers: as })).json();
    assert.ok(hist.content.some((x: any) => x.check === 'disk' && x.status === 'problem' && x.count === 2), JSON.stringify(hist));
    assert.equal((await app.inject({ method: 'GET', url: '/api/admin/health/history?days=900', headers: as })).statusCode, 400);
  } finally {
    setHealthAlertSender();
    await app.close();
    await q(`DELETE FROM users WHERE username = 'h2-admin'`).catch(() => {});
  }
});

test('nightly alerts: a failed, an interrupted and a gated run are each told once; an overdue nightly once per stretch', { skip }, async () => {
  const { q } = await setup();
  const { checkNightly, setHealthAlertSender } = await import('../src/lib/healthAlerts');
  const sent: string[] = [];
  setHealthAlertSender(async (title, _b, _u, tag) => { sent.push(`${tag}:${title}`); });
  try {
    await q(`UPDATE server_settings SET health_alerts = '{}'::jsonb WHERE id = 1`);
    await q(`INSERT INTO repair_runs (origin, kind, status, finished_at, result) VALUES
      ('nightly', 'autofix', 'failed', now() - interval '2 hours', NULL),
      ('nightly', 'autofix', 'interrupted', now() - interval '1 hour', NULL),
      ('nightly', 'repair', 'done', now() - interval '30 minutes', '{"gate":"backup","gateReason":"no backup"}'),
      ('nightly', 'repair', 'done', now() - interval '20 minutes', '{"counted":0}'),
      ('manual', 'repair', 'failed', now() - interval '10 minutes', NULL)`);
    const H = 3600_000;
    const clock = { lastEnd: Date.now() - 40 * H, everyMs: 24 * H, running: false };
    await checkNightly(clock);
    assert.deepEqual(sent, [
      'nightly:The nightly Fix everything failed', 'nightly:The nightly Fix everything was interrupted',
      'nightly:The nightly ran the safe repair instead of Fix everything', 'nightly:The nightly repair is overdue',
    ]);
    await checkNightly(clock);
    assert.equal(sent.length, 4, 'nothing twice');
  } finally {
    setHealthAlertSender();
  }
});

test('the engine watch pushes a change, and the first look when already down', { skip }, async () => {
  await setup();
  const { engineWatchTick, resetEngineWatch, setHealthAlertSender } = await import('../src/lib/healthAlerts');
  const sent: string[] = [];
  setHealthAlertSender(async (title, _b, _u, tag) => { sent.push(`${tag}:${title}`); });
  try {
    resetEngineWatch();
    assert.equal(await engineWatchTick('unreachable', 'x'), 'down', 'down at the first look');
    assert.equal(await engineWatchTick('unreachable', 'x'), null);
    assert.equal(await engineWatchTick('up', 'x'), 'back');
    assert.equal(await engineWatchTick('incompatible', 'x'), 'down');
    resetEngineWatch();
    assert.equal(await engineWatchTick('up', 'x'), null, 'a first look that is fine says nothing');
    assert.deepEqual(sent, ['engine:Extension engine needs attention', 'engine:Extension engine is back', 'engine:Extension engine needs attention']);
  } finally {
    setHealthAlertSender();
  }
});

test('the library scan card reads the stored failure after a restart', { skip }, async () => {
  const { q } = await setup();
  const { recheckCheck } = await import('../src/lib/health');
  await q(`UPDATE server_settings SET scan_last_result = $1::jsonb, scan_last_failure = $2::jsonb WHERE id = 1`, [
    JSON.stringify({ at: '2026-12-01T00:00:00.000Z', startedAt: '2026-12-01T00:00:00.000Z', series: 3, books: 9, ms: 1, skipped: [], skippedTotal: 0, walk: [], walkTotal: 0, walkProblems: 0, sharedIds: 0, removed: 0 }),
    JSON.stringify({ at: '2026-12-02T00:00:00.000Z', message: 'EIO: the disk said no' }),
  ]);
  let c = await recheckCheck('library-scan');
  assert.equal(c!.status, 'problem');
  assert.match(c!.items[0].detail, /EIO: the disk said no/);
  await q(`UPDATE server_settings SET scan_last_failure = NULL WHERE id = 1`);
  c = await recheckCheck('library-scan');
  assert.equal(c!.status, 'ok');
  assert.match(c!.summary, /indexed 3 series, 9 chapters/, 'the stored report, not "no scan since the server started"');
});

test('a nightly Fix everything writes repair_last_run with its result', { skip }, async () => {
  const { q } = await setup();
  const { recordNightlyEnd } = await import('../src/lib/repair');
  await q(`UPDATE server_settings SET repair_last_run = '2026-10-18T00:00:00Z', repair_last_result = NULL WHERE id = 1`);
  await recordNightlyEnd({ ok: true, ms: 5, counted: 0 } as any, { runId: 'r1', status: 'done' });
  const r = (await q<{ at: Date; res: any }>('SELECT repair_last_run AS at, repair_last_result AS res FROM server_settings WHERE id = 1'))[0];
  assert.ok(Date.now() - new Date(r.at).getTime() < 60_000);
  assert.deepEqual(r.res.autofix, { runId: 'r1', status: 'done' });
  assert.equal(r.res.counted, 0);
});

test('a new chapter failure asks for a Health refresh; a retry of the same one does not', { skip }, async () => {
  const { q } = await setup();
  const hs = await import('../src/lib/healthSummary');
  const { noteChapterFailure } = await import('../src/lib/chapterFailures');
  let runs = 0;
  hs.setSummaryRefresh(async () => { runs++; }, { everyMs: 50 });
  try {
    await q(`DELETE FROM lib_series WHERE id = 'h2-fail'`);
    await q(`INSERT INTO lib_series (id, source, title, folder) VALUES ('h2-fail','test','H2 Fail','h2-fail')`);
    await noteChapterFailure({ seriesId: 'h2-fail', title: 'H2 Fail', number: 1, sourceId: 'test', err: new Error('boom') });
    for (let i = 0; i < 40 && !runs; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(runs, 1);
    await new Promise((r) => setTimeout(r, 120));
    await noteChapterFailure({ seriesId: 'h2-fail', title: 'H2 Fail', number: 1, sourceId: 'test', err: new Error('boom') });
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(runs, 1, 'a second attempt at the same chapter is no news');
  } finally {
    hs.setSummaryRefresh();
  }
});

test('the new cards: backups, database errors, jobs, alerts, BookOrbit, files on disk, the database disk', { skip }, async () => {
  const { q } = await setup();
  const { recheckCheck } = await import('../src/lib/health');
  const { setExtraFs, forgetDbDataDir } = await import('../src/lib/healthExtra');
  const { mkdirSync } = await import('fs');

  // Backups: none yet is fine; a failed last attempt is critical; a good one a day old is fine, three days old critical.
  await q(`UPDATE server_settings SET backup_enabled = true, backup_last_run = NULL, backup_last_result = NULL WHERE id = 1`);
  assert.equal((await recheckCheck('backups' as any))!.status, 'ok');
  await q(`UPDATE server_settings SET backup_last_run = now(), backup_last_result = '{"failed":true,"error":"pg_dump: no space"}' WHERE id = 1`);
  let c = (await recheckCheck('backups' as any))!;
  assert.equal(c.status, 'problem');
  assert.match(c.items[0].detail, /pg_dump: no space/);
  await q(`UPDATE server_settings SET backup_last_result = '{"bytes":1}' WHERE id = 1`);
  const { listBackups } = await import('../src/lib/backup');
  // A run folder as the task names it (lib/backup.ts stamp: YYYYMMDD-HHMMSS, UTC).
  const name = (t: Date) => t.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
  mkdirSync(join(BACKUPS, name(new Date(Date.now() - 72 * 3600_000))), { recursive: true });
  assert.equal((await listBackups()).runs.length, 1, 'PREMISE: the listing reads the planted run');
  {
    assert.equal((await recheckCheck('backups' as any))!.status, 'problem', 'three days old');
    mkdirSync(join(BACKUPS, name(new Date(Date.now() - 3600_000))), { recursive: true });
    assert.equal((await recheckCheck('backups' as any))!.status, 'ok');
  }

  // Database errors: a query naming a column that is not there.
  const { q: qq, clearDbErrorRing } = await import('../src/lib/db');
  clearDbErrorRing();
  await q('DELETE FROM db_errors');
  await qq('SELECT no_such_column FROM users').catch(() => {});
  await qq('SELECT no_such_column FROM users').catch(() => {});
  c = (await recheckCheck('db-errors' as any))!;
  assert.equal(c.status, 'problem');
  assert.match(c.items[0].detail, /no_such_column.*2 times/);
  assert.equal(c.items[0].title, 'Missing column');
  await q('SELECT 1/0').catch(() => {});
  assert.equal((await recheckCheck('db-errors' as any))!.items.length, 1, 'only errors of the schema kind');

  // Jobs: a sweep five intervals late is critical.
  await q(`UPDATE server_settings SET updater_hours = 6, updater_last_run = now() - interval '31 hours' WHERE id = 1`);
  c = (await recheckCheck('jobs' as any))!;
  assert.equal(c.status, 'problem');
  assert.ok(c.items.some((i) => i.title === 'Chapter sweep' && !i.info));
  await q(`UPDATE server_settings SET updater_last_run = now() WHERE id = 1`);
  assert.ok((await recheckCheck('jobs' as any))!.items.find((i) => i.title === 'Chapter sweep')!.info);

  // Alerts: no device and no target is a warning; a target taking Health clears it.
  await q(`DELETE FROM notify_targets`);
  c = (await recheckCheck('alerts' as any))!;
  assert.equal(c.status, 'warn');
  assert.match(c.summary, /can't reach you/);
  await q(`INSERT INTO notify_targets (kind, name, config, events, enabled) VALUES ('webhook', 'h2', '{}'::jsonb, ARRAY['health'], true)`);
  assert.equal((await recheckCheck('alerts' as any))!.status, 'ok');
  await q(`DELETE FROM notify_targets`);

  // BookOrbit: no link, no card; a link whose last sync failed is a warning.
  await q('DELETE FROM bookorbit_link');
  assert.equal(await recheckCheck('bookorbit' as any), null);
  const uid = (await q<{ id: string }>(`INSERT INTO users (username, display_name, password_hash, role, auth_kind) VALUES ('h2-bo','h2-bo','x','admin','password') RETURNING id`))[0].id;
  await q(`INSERT INTO bookorbit_link (user_id, enabled, last_run, last_error) VALUES ($1, true, now(), 'login refused')`, [uid]);
  c = (await recheckCheck('bookorbit' as any))!;
  assert.equal(c.status, 'warn');
  assert.match(c.items[0].detail, /login refused/);
  await q(`UPDATE bookorbit_link SET last_error = NULL WHERE user_id = $1`, [uid]);
  assert.equal((await recheckCheck('bookorbit' as any))!.status, 'ok');
  await q(`UPDATE bookorbit_link SET last_run = now() - interval '3 hours' WHERE user_id = $1`, [uid]);
  assert.equal((await recheckCheck('bookorbit' as any))!.status, 'warn', 'no successful sync for two hours');
  await q('DELETE FROM bookorbit_link');
  await q(`DELETE FROM users WHERE id = $1`, [uid]);

  // Files on disk: a chapter whose file is gone is one finding, with the file listed under it.
  await q(`DELETE FROM lib_series WHERE id = 'h2-files'`);
  await q(`INSERT INTO lib_series (id, source, title, folder) VALUES ('h2-files','test','H2 Files','h2-files')`);
  await q(`INSERT INTO lib_books (id, series_id, source, file, number, root) VALUES ('h2-b1','h2-files','test','nowhere/ch1.cbz',1,$1)`, [BACKUPS]);
  c = (await recheckCheck('files-present' as any))!;
  assert.equal(c.status, 'warn');
  assert.equal(c.items.filter((i) => !i.info).length, 1, 'one finding, whatever the sample found');
  assert.ok(c.items.some((i) => i.bookId === 'h2-b1' && i.info));
  await q(`DELETE FROM lib_series WHERE id = 'h2-files'`);

  // The database disk, through a stand-in disk: 4 GB free of 100 is critical.
  const GB = 2 ** 30;
  setExtraFs({
    stat: async () => ({ dev: 7 }),
    statfs: async () => ({ bavail: 4 * GB / 4096, bsize: 4096, blocks: 100 * GB / 4096 }),
  });
  forgetDbDataDir();
  try {
    c = (await recheckCheck('db-disk' as any))!;
    assert.equal(c.status, 'problem');
    assert.match(c.items[0].detail, /4\.0 GB free of 100\.0 GB/);
  } finally {
    setExtraFs();
    forgetDbDataDir();
  }
});
