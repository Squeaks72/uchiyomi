// Re-endorsing on a main-source switch (2026-12-21, lib/endorse.ts endorseReview, lib/mainSource.ts, routes/admin.ts main-source).
//
// The owner switched Frieren's main source to MangaDot and most chapters kept the old main's label: they were IMPORTED files (no
// source stamp), which the endorse pass left alone. A switch made by hand now puts the new main's version on every chapter it has,
// imports included, and keeps another version where an admin endorsed one by hand, where the new main's version is one an admin
// ignored (lib/versionBlocks.ts), where it is a known-bad placeholder, and where the new main does not have the chapter. The
// notice says how many of each; the switch is undoable like the other hand actions. A run's switch leaves imports alone.
//
// Skipped automatically unless TEST_DATABASE_URL is set.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DSN = process.env.TEST_DATABASE_URL;
let ROOT = '';
if (DSN) {
  ROOT = mkdtempSync(join(tmpdir(), 'yomi-eos-'));
  process.env.DATABASE_URL = DSN;
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-16-chars';
  process.env.MAX_FOLLOWED_SOURCES = '2';
  process.env.CONFIG_DIR = process.env.CONFIG_DIR || '/tmp/uchiyomi-test-config';
  process.env.LIBRARY_BACKEND = 'owned';
  process.env.DL_ROOT = ROOT;
  process.env.MIN_FREE_GB = '0';
  process.env.UCHIYOMI_PING_URL = '';
}
const skip = DSN ? false : 'set TEST_DATABASE_URL to run';
if (!DSN) process.env.DATABASE_URL ||= 'postgres://unused:unused@127.0.0.1:1/unused';

const LIB = 'lib_eos', ADMIN = 'eos-admin';
const OLD = 'eos-old', NEW = 'eos-new';
const S = { hand: 's_eos_hand', run: 's_eos_run', drop: 's_eos_drop', attach: 's_eos_attach' };
const ALL = Object.values(S);

/** Every listing waits on this while set: the refresh the route starts after a switch must not rewrite what a test reads. */
let hold: Promise<void> | null = null;
let release: () => void = () => {};

function fake(id: string) {
  return {
    id, name: `Name ${id}`,
    async search() { return []; },
    async getSeries(sid: string) { return { sourceId: sid, source: id, title: sid }; },
    async listChapters() { if (hold) await hold; return []; },
    async getPageUrls() { throw new Error('no pages here'); },
    async latest() { return []; },
  };
}

let q: any, app: any, auth: Record<string, string> = {}, adminId = '';

/** A copy as the stored listing holds it. */
const copy = (source: string, n: number, extra: Record<string, unknown> = {}) =>
  ({ source, sourceId: `${source}:${n}`, groups: [], scanlator: null, lang: null, pages: null, publishedAt: null, title: `Chapter ${n}`, ...extra });

/**
 * Chapters 1-7 on OLD, following NEW:
 *   1  an import (no source stamp)               NEW has it        -> takes NEW's version (a switch by hand)
 *   2  OLD's file                                NEW has it        -> takes NEW's version
 *   3  OLD's file                                NEW lacks it      -> kept: missing
 *   4  OLD's file                                NEW's is ignored  -> kept: blocked
 *   5  OLD's file, endorsed by hand              NEW has it        -> kept: by hand
 *   6  OLD's file, 20 pages                      NEW lists 1 page  -> kept: a placeholder
 *   7  NEW's file already                                          -> nothing to do
 */
async function seed(id: string) {
  await q(`INSERT INTO lib_series (id, source, title, folder, books_count, library_id, source_id, source_series_id, auto_update)
           VALUES ($1,'T!eos',$1,$1,0,$2,$3,$4,true)`, [id, LIB, OLD, `old|${id}`]);
  await q(`INSERT INTO series_sources (series_id, source_id, source_series_id, title) VALUES ($1,$2,$3,$1)`, [id, NEW, `new|${id}`]);
  for (let n = 1; n <= 7; n++) {
    const src = n === 1 ? null : n === 7 ? NEW : OLD;
    await q(`INSERT INTO lib_books (id, series_id, source, file, number, title, pages, root, source_id)
             VALUES ($1,$2,'T!eos',$3,$4,$5,20,$6,$7)`, [`b_${id}_${n}`, id, `${id}/Chapter ${n}.cbz`, n, `Chapter ${n}`, ROOT, src]);
    const copies = [copy(OLD, n)];
    if (n !== 3) copies.push(copy(NEW, n, n === 6 ? { pages: 1 } : {}));
    await q(`INSERT INTO series_listing (series_id, number, title, source_id, chosen, copies) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb)`,
      [id, n, `Chapter ${n}`, OLD, JSON.stringify({ ...copies[0], number: n }), JSON.stringify(copies)]);
  }
  await q(`INSERT INTO chapter_version_blocks (series_id, source_id, number, chapter_id, pages) VALUES ($1,$2,4,$3,1)`, [id, NEW, `${NEW}:4`]);
  await q(`INSERT INTO series_chapter_endorse (series_id, number, source_id, set_by) VALUES ($1,5,$2,$3)`, [id, OLD, adminId]);
}

before(async () => {
  if (!DSN) return;
  const { migrate } = await import('../src/lib/migrate');
  ({ q } = (await import('../src/lib/db')) as any);
  await migrate();
  const { registerAdapter } = await import('../src/lib/sources');
  registerAdapter(fake(OLD) as any);
  registerAdapter(fake(NEW) as any);
  await q('DELETE FROM lib_series WHERE id = ANY($1)', [ALL]);
  await q('DELETE FROM users WHERE username = $1', [ADMIN]);
  adminId = (await q(`INSERT INTO users (username, display_name, password_hash, role, auth_kind)
                      VALUES ($1,$1,'x','admin','password') RETURNING id`, [ADMIN]))[0].id;
  await q(`INSERT INTO libraries (id, name, path) VALUES ($1,'Endorse',$2) ON CONFLICT (id) DO NOTHING`, [LIB, ROOT]);
  for (const id of ALL) await seed(id);
  const Fastify = (await import('fastify')).default;
  const jwt = (await import('@fastify/jwt')).default;
  app = Fastify();
  await app.register(jwt, { secret: process.env.JWT_SECRET! });
  await app.register((await import('../src/routes/admin')).default);
  await app.ready();
  auth = { authorization: `Bearer ${app.jwt.sign({ sub: adminId, role: 'admin' })}` };
});

after(async () => {
  release(); hold = null;
  if (ROOT) rmSync(ROOT, { recursive: true, force: true });
  if (!DSN) return;
  await app?.close();
  await q(`DELETE FROM repair_journal WHERE series_ids && $1::text[]`, [ALL]).catch(() => {});
  await q(`DELETE FROM repair_runs WHERE kind = 'hand:switch' AND target->>'seriesId' = ANY($1)`, [ALL]).catch(() => {});
  await q('DELETE FROM lib_series WHERE id = ANY($1)', [ALL]).catch(() => {});
  await q('DELETE FROM users WHERE username = $1', [ADMIN]).catch(() => {});
});

const planned = (steps: Array<{ number: number; source: string }>) => steps.map((s) => `${s.number}:${s.source}`).sort();

test('a switch by hand re-endorses every chapter the new main has, imports included, and says what it kept and why', { skip }, async () => {
  hold = new Promise<void>((r) => { release = r; });
  const r = await app.inject({ method: 'POST', url: `/api/admin/series/${S.hand}/main-source`, headers: auth, payload: { sourceId: NEW, old: 'keep' } });
  assert.equal(r.statusCode, 200, r.body);
  const j = r.json();
  assert.equal(j.to, NEW);
  assert.deepEqual(j.endorse, { chapters: 2, kept: { byHand: 1, blocked: 1, short: 1, missing: 1 } }, 'the notice\'s counts');
  const row = (await q('SELECT endorse_pending, endorse_imports, endorse_pending_at FROM lib_series WHERE id = $1', [S.hand]))[0];
  assert.equal(row.endorse_pending, true);
  assert.equal(row.endorse_imports, true, 'a switch by hand replaces imports');
  assert.ok(row.endorse_pending_at);

  // What the pending pass will put on the chapters: NEW's version on 1 (the import) and 2, nothing on 3-7.
  const { endorseReview } = await import('../src/lib/endorse');
  const review = await endorseReview(S.hand, { imports: true });
  assert.deepEqual(planned(review.steps), ['1:eos-new', '2:eos-new']);
  assert.deepEqual(review.kept, { byHand: 1, blocked: 1, short: 1, missing: 1 });
  assert.equal(review.steps.find((s) => s.number === 1)?.from, null, 'the import is replaced, kept as a version by runEndorse');

  // The hand endorsement still stands, and the blocked version is never the one planned.
  assert.equal((await q('SELECT source_id FROM series_chapter_endorse WHERE series_id = $1 AND number = 5', [S.hand]))[0]?.source_id, OLD);

  // Undoable like the other hand actions: a hand:switch run, its journal row, and Undo switches back.
  assert.match(j.undo?.runId ?? '', /^[0-9a-f-]{36}$/);
  const run = (await q('SELECT kind FROM repair_runs WHERE id = $1::uuid', [j.undo.runId]))[0];
  assert.equal(run?.kind, 'hand:switch');
  // The refresh the switch started is still inside the series (held): let it finish, or the undo's switch is refused as busy.
  release(); hold = null;
  const { runsInside } = await import('../src/lib/updater');
  for (const end = Date.now() + 5000; runsInside(S.hand) > 0;) {
    if (Date.now() > end) throw new Error('the refresh stayed inside the series');
    await new Promise((res) => setTimeout(res, 10));
  }
  const { undoRun } = await import('../src/lib/autofix');
  const u: any = await undoRun(j.undo.runId, adminId);
  assert.ok(u && !('busy' in u) && !('notFound' in u), JSON.stringify(u));
  assert.equal((await q('SELECT source_id FROM lib_series WHERE id = $1', [S.hand]))[0].source_id, OLD, 'Undo put the old main back');
  const back = (await q('SELECT endorse_pending, endorse_imports FROM lib_series WHERE id = $1', [S.hand]))[0];
  assert.equal(back.endorse_pending, true, 'and its versions are endorsed again');
  assert.equal(back.endorse_imports, false, 'an Undo leaves imports alone');
});

test('every switch re-endorses the same way, imports included: Replace, a review, Fix everything (2026-12-21)', { skip }, async () => {
  hold = new Promise<void>((r) => { release = r; });
  const { switchMainSource } = await import('../src/lib/mainSource');
  const { SYSTEM_CTX } = await import('../src/lib/visibility');
  const { handJournal } = await import('../src/lib/handUndo');
  const journal = await handJournal(null);
  const out: any = await switchMainSource(S.run, NEW, { old: 'keep', ctx: SYSTEM_CTX, userId: adminId, via: 'replace', runId: 'r1', journal });
  assert.equal(out.ok, true, JSON.stringify(out));
  const row = (await q('SELECT endorse_pending, endorse_imports FROM lib_series WHERE id = $1', [S.run]))[0];
  assert.deepEqual([row.endorse_pending, row.endorse_imports], [true, true], 'a run\'s switch replaces imports too');
  const { endorseReview } = await import('../src/lib/endorse');
  const review = await endorseReview(S.run, { imports: row.endorse_imports });
  assert.deepEqual(planned(review.steps), ['1:eos-new', '2:eos-new'], 'the import and the stamped chapter');
  assert.deepEqual(review.kept, { byHand: 1, blocked: 1, short: 1, missing: 1 }, 'the same keeps as Make main');
  // The same Undo: the switch is a journal row of the run.
  const j = await q(`SELECT kind FROM repair_journal WHERE run_id = $1::uuid`, [journal.runId]);
  assert.deepEqual(j.map((r: any) => r.kind), ['switch']);
  release(); hold = null;
});

test('One by one\'s move (attach as main) re-endorses and is undoable', { skip }, async () => {
  hold = new Promise<void>((r) => { release = r; });
  const r = await app.inject({ method: 'POST', url: `/api/admin/series/${S.attach}/attach-source`, headers: auth,
    payload: { source: NEW, sourceSeriesId: `new|${S.attach}`, as: 'main', old: 'drop', force: true } });
  assert.equal(r.statusCode, 200, r.body);
  const j = r.json();
  assert.equal(j.as, 'main');
  assert.match(j.undo?.runId ?? '', /^[0-9a-f-]{36}$/, 'the answer carries Undo');
  assert.equal((await q('SELECT kind FROM repair_runs WHERE id = $1::uuid', [j.undo.runId]))[0]?.kind, 'hand:switch');
  const row = (await q('SELECT source_id, endorse_pending, endorse_imports FROM lib_series WHERE id = $1', [S.attach]))[0];
  assert.deepEqual([row.source_id, row.endorse_pending, row.endorse_imports], [NEW, true, true]);
  release(); hold = null;
});

test('a review\'s Make main and a hand Replace run journal their switches under a hand run', () => {
  const read = (f: string) => readFileSync(join(__dirname, '..', 'src', f), 'utf8');
  const fs = read('routes/findSources.ts');
  assert.match(fs, /const journal = await handJournal\(null\);\n\s*const out = await promoteProposal\(runId, .*, journal\);/);
  assert.match(fs, /settleHand\(journal, \{ action: 'switch'/);
  const lib = read('lib/findSources.ts');
  assert.match(lib, /journal: o\.autofix \? \{ runId: o\.autofix \} : mode === 'replace' \? \{ runId: randomUUID\(\) \} : null,/);
  assert.match(lib, /settleHand\(a\.journal, \{ action: 'switch'/);
  // Only an Undo leaves imports alone.
  assert.match(read('lib/mainSource.ts'), /endorse_imports = \$2 WHERE id = \$1',\n\s*\[seriesId, opts\.via !== 'undo'\]\)/);
});

test('a missing chapter and a blocked version keep their copy; a lifted block lets the new main\'s version in', { skip }, async () => {
  const { endorseReview } = await import('../src/lib/endorse');
  // Planned as though NEW were the main (the route's preview), with the series still on OLD.
  const before = await endorseReview(S.drop, { imports: true, main: NEW });
  assert.ok(!before.steps.some((s) => s.number === 3), 'NEW does not have 3');
  assert.ok(!before.steps.some((s) => s.number === 4), 'NEW\'s 4 is ignored');
  await q(`UPDATE chapter_version_blocks SET lifted_at = now(), lifted_why = 'by_hand' WHERE series_id = $1 AND number = 4`, [S.drop]);
  const after = await endorseReview(S.drop, { imports: true, main: NEW });
  assert.ok(after.steps.some((s) => s.number === 4 && s.source === NEW), 'once lifted, NEW\'s 4 is endorsed');
  assert.equal(after.kept.blocked, 0);
  // An admin who names the placeholder chapter gets it: the hand decides (Endorse this version).
  assert.ok((await endorseReview(S.drop, { numbers: [6], main: NEW })).steps.some((s) => s.number === 6));
});

test('chapters whose listing a dropped old main took with it are unlisted, so the pending pass waits for the refresh', { skip }, async () => {
  const { endorseReview } = await import('../src/lib/endorse');
  await q('DELETE FROM series_listing WHERE series_id = $1 AND number IN (1, 2)', [S.drop]);
  const r = await endorseReview(S.drop, { imports: true, main: NEW });
  assert.equal(r.unlisted, 2);
  assert.ok(!r.steps.some((s) => s.number <= 2));
});
