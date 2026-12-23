// The older series' backfill (2026-12-21, lib/endorseBackfill.ts): imported chapters moved onto their main source's copies over
// nights, with the same keeps as a switch, inside the night window and the quiet gate, under a nightly and a per-source cap; each
// series a hand:switch run whose Undo puts the imported files back; a series on a source that is not usable waits.
//
// Skipped automatically unless TEST_DATABASE_URL is set.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DSN = process.env.TEST_DATABASE_URL;
let ROOT = '';
if (DSN) {
  ROOT = mkdtempSync(join(tmpdir(), 'yomi-ebf-'));
  process.env.DATABASE_URL = DSN;
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-16-chars';
  process.env.CONFIG_DIR = process.env.CONFIG_DIR || '/tmp/uchiyomi-test-config';
  process.env.LIBRARY_BACKEND = 'owned';
  process.env.DL_ROOT = ROOT;
  process.env.MIN_FREE_GB = '0';
  process.env.UCHIYOMI_PING_URL = '';
  process.env.ENDORSE_BACKFILL_HOURS = '23-7';
  // The rest between a source's batches is the pacing tests' own (below); the others run their batches back to back.
  process.env.ENDORSE_BACKFILL_REST_MIN = '0';
}
const skip = DSN ? false : 'set TEST_DATABASE_URL to run';
if (!DSN) process.env.DATABASE_URL ||= 'postgres://unused:unused@127.0.0.1:1/unused';

const LIB = 'lib_ebf';
const A = 'ebf-a', B = 'ebf-b', OTHER = 'ebf-other', C = 'ebf-c', D = 'ebf-d', E = 'ebf-e';
const W = 'ebf-w', X = 'ebf-x', G = 'ebf-g', R = 'ebf-r';
const S = {
  one: 's_ebf_one', two: 's_ebf_two', cool: 's_ebf_cool', fresh: 's_ebf_fresh', pc: 's_ebf_pc', pd: 's_ebf_pd', pe: 's_ebf_pe',
  w: 's_ebf_w', x: 's_ebf_x', g: 's_ebf_g', r: 's_ebf_r',
};
const ALL = Object.values(S);

function fake(id: string) {
  return {
    id, name: `Name ${id}`,
    async search() { return []; },
    async getSeries(sid: string) { return { sourceId: sid, source: id, title: sid }; },
    async listChapters() { return []; },
    async getPageUrls() { throw new Error('no pages here'); },
    async latest() { return []; },
  };
}

let q: any, bf: typeof import('../src/lib/endorseBackfill');

const copy = (source: string, n: number) =>
  ({ source, sourceId: `${source}:${n}`, groups: [], scanlator: null, lang: null, pages: null, publishedAt: null, title: `Chapter ${n}` });

/** A series on `main` whose chapters 1..n are imports (files on disk), the main listing the numbers in `listed`. */
async function seed(id: string, main: string, n: number, listed: number[]) {
  await q(`INSERT INTO lib_series (id, source, title, folder, books_count, library_id, source_id, source_series_id, auto_update)
           VALUES ($1,'T!ebf',$1,$1,0,$2,$3,$4,true)`, [id, LIB, main, `m|${id}`]);
  mkdirSync(join(ROOT, id), { recursive: true });
  for (let k = 1; k <= n; k++) {
    writeFileSync(join(ROOT, id, `Chapter ${k}.cbz`), `imported ${id} ${k}`);
    await q(`INSERT INTO lib_books (id, series_id, source, file, number, title, pages, root, source_id, scanlator)
             VALUES ($1,$2,'T!ebf',$3,$4,$5,20,$6,NULL,'old group')`, [`b_${id}_${k}`, id, `${id}/Chapter ${k}.cbz`, k, `Chapter ${k}`, ROOT]);
    const copies = [copy(OTHER, k), ...(listed.includes(k) ? [copy(main, k)] : [])];
    await q(`INSERT INTO series_listing (series_id, number, title, source_id, chosen, copies) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb)`,
      [id, k, `Chapter ${k}`, main, JSON.stringify({ ...copies[0], number: k }), JSON.stringify(copies)]);
  }
}

/** What runEndorse does to a chapter, without a source: the current file kept as a version, the main's copy in its place. */
const fakeRunner = async (_seriesId: string, steps: Array<{ bookId: string; source: string }>) => {
  const { keepCurrent } = await import('../src/lib/endorse');
  const landed: string[] = [];
  for (const t of steps) {
    const b = (await q('SELECT file FROM lib_books WHERE id = $1', [t.bookId]))[0];
    const abs = join(ROOT, b.file);
    await keepCurrent(t.bookId, abs);
    rmSync(abs);
    writeFileSync(abs, `main copy ${t.bookId}`);
    await q(`UPDATE lib_books SET source_id = $2, scanlator = 'main group', source_chapter_id = $3 WHERE id = $1`, [t.bookId, t.source, `${t.source}:x`]);
    landed.push(t.bookId);
  }
  return { landed, failed: [] };
};

const at = (h: number, day = 21) => new Date(2026, 11, day, h, 30);

before(async () => {
  if (!DSN) return;
  const { migrate } = await import('../src/lib/migrate');
  ({ q } = (await import('../src/lib/db')) as any);
  await migrate();
  const { registerAdapter } = await import('../src/lib/sources');
  for (const id of [A, B, OTHER, C, D, E, X, G, R]) registerAdapter(fake(id) as any);
  // A source with no pages, as Comics: its chapters are whole issues another engine fetches.
  registerAdapter({ ...fake(W), async wholeIssue() { return { ok: true, detail: '' }; } } as any);
  bf = await import('../src/lib/endorseBackfill');
  await q('DELETE FROM lib_series WHERE id = ANY($1)', [ALL]);
  await q('DELETE FROM endorse_backfill_state');
  await q('DELETE FROM endorse_backfill_night');
  await q(`INSERT INTO libraries (id, name, path) VALUES ($1,'Backfill',$2) ON CONFLICT (id) DO NOTHING`, [LIB, ROOT]);
  // one: imports 1-3 on A, A lists 1 and 2, and A's 2 is a version an admin ignored -> 1 moves, 1 kept, 3 not this job's.
  await seed(S.one, A, 3, [1, 2]);
  await q(`INSERT INTO chapter_version_blocks (series_id, source_id, number, chapter_id) VALUES ($1,$2,2,$3)`, [S.one, A, `${A}:2`]);
  // two: imports 1-2 on A, both listed.
  await seed(S.two, A, 2, [1, 2]);
  // ...and 3 and 4 downloaded from OTHER, both listed on A: 3 moves too (kept as OTHER's version); 4 an admin endorsed by hand.
  for (const k of [3, 4]) {
    writeFileSync(join(ROOT, S.two, `Chapter ${k}.cbz`), `other ${S.two} ${k}`);
    await q(`INSERT INTO lib_books (id, series_id, source, file, number, title, pages, root, source_id, scanlator)
             VALUES ($1,$2,'T!ebf',$3,$4,$5,20,$6,$7,'old group')`, [`b_${S.two}_${k}`, S.two, `${S.two}/Chapter ${k}.cbz`, k, `Chapter ${k}`, ROOT, OTHER]);
    const copies = [copy(OTHER, k), copy(A, k)];
    await q(`INSERT INTO series_listing (series_id, number, title, source_id, chosen, copies) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb)`,
      [S.two, k, `Chapter ${k}`, A, JSON.stringify({ ...copies[0], number: k }), JSON.stringify(copies)]);
  }
  await q(`INSERT INTO series_chapter_endorse (series_id, number, source_id) VALUES ($1, 4, $2)`, [S.two, OTHER]);
  // cool: one import on B, whose source asked for a break.
  await seed(S.cool, B, 1, [1]);
  await q(`INSERT INTO source_health (source_id, blocked_until) VALUES ($1, now() + interval '2 hours')
           ON CONFLICT (source_id) DO UPDATE SET blocked_until = EXCLUDED.blocked_until`, [B]);
  bf.setBatchRunner(fakeRunner as any);
});

after(async () => {
  bf?.setBatchRunner(null);
  bf?.setBackfillClock(null);
  if (ROOT) rmSync(ROOT, { recursive: true, force: true });
  if (!DSN) return;
  await q(`DELETE FROM repair_journal WHERE series_ids && $1::text[]`, [ALL]).catch(() => {});
  await q(`DELETE FROM repair_runs WHERE kind = 'hand:switch' AND target->>'seriesId' = ANY($1)`, [ALL]).catch(() => {});
  await q('DELETE FROM lib_series WHERE id = ANY($1)', [ALL]).catch(() => {});
  await q('DELETE FROM source_health WHERE source_id = ANY($1)', [[B, E, G, R]]).catch(() => {});
});

test('the night window, the night a moment belongs to and when the next one opens', () => {
  const w = { from: 23, to: 7 };
  assert.equal(bf.inNight(at(23), w), true);
  assert.equal(bf.inNight(at(3), w), true);
  assert.equal(bf.inNight(at(12), w), false);
  assert.equal(bf.nightOf(at(23), w), '2026-12-21');
  assert.equal(bf.nightOf(at(3, 22), w), '2026-12-21', 'after midnight is still the night that opened the day before');
  assert.equal(bf.nextOpen(at(12), w).getHours(), 23);
  assert.equal(bf.nextOpen(at(12), w).getDate(), 21);
});

test('seeded once: imports and other sources\' downloads the main source lists; a queue seeded with imports alone gets the rest once', { skip }, async () => {
  const r = await bf.seedBackfill();
  // Other series of the database may be counted too; ours are there with their planned counts (two: 2 imports + chapter 3).
  const rows = async () => (await q('SELECT series_id, source_id, planned, state FROM endorse_backfill WHERE series_id = ANY($1) ORDER BY series_id', [ALL]))
    .map((x: any) => [x.series_id, x.source_id, x.planned, x.state]);
  const want = [[S.cool, B, 1, 'queued'], [S.one, A, 2, 'queued'], [S.two, A, 3, 'queued']];
  assert.deepEqual(await rows(), want);
  assert.equal(r.seeded, true);
  const all = (await q('SELECT count(*)::int AS s, sum(planned)::int AS c FROM endorse_backfill'))[0];
  assert.deepEqual([r.series, r.chapters], [all.s, all.c]);

  // The queue as the first seed (imports alone) left it: the other sources' chapters join once, the totals with them.
  await q(`UPDATE endorse_backfill SET planned = 2 WHERE series_id = $1`, [S.two]);
  await q(`UPDATE endorse_backfill_state SET others_at = NULL, total_chapters = total_chapters - 1`);
  const topped = await bf.seedBackfill();
  assert.equal(topped.seeded, true);
  assert.deepEqual(await rows(), want, 'two takes its other source\'s chapter on top');
  const st = (await q('SELECT total_series, total_chapters, others_at FROM endorse_backfill_state'))[0];
  assert.deepEqual([st.total_series, st.total_chapters], [all.s, all.c]);
  assert.ok(st.others_at);
  const again = await bf.seedBackfill();
  assert.equal(again.seeded, false, 'a second call adds nothing');
  // A series added afterwards is not this job's.
  await seed(S.fresh, A, 1, [1]);
  await bf.seedBackfill();
  assert.equal((await q('SELECT count(*)::int AS n FROM endorse_backfill WHERE series_id = $1', [S.fresh]))[0].n, 0);
});

test('outside the window, and while the quiet gate is shut, nothing moves', { skip }, async () => {
  bf.setBackfillClock(() => at(12));
  assert.equal(await bf.backfillTick(undefined, { freeBytes: async () => 1e15 }), 0);
  const { runtime } = await import('../src/lib/runtime');
  bf.setBackfillClock(() => at(23));
  runtime.backingUp = true;
  try {
    assert.equal(await bf.backfillTick(undefined, { freeBytes: async () => 1e15 }), 0);
    assert.equal((await bf.backfillStatus()).why, 'backup');
  } finally { runtime.backingUp = false; }
  assert.equal(await bf.backfillTick(undefined, { freeBytes: async () => 1 }), 0, 'a nearly full disk stops it');
});

test('a night moves the imports with the same keeps, journals each series as a hand:switch run, and passes over a cooling source', { skip }, async () => {
  process.env.ENDORSE_BACKFILL_SOURCE_MAX = '2';
  try {
    bf.setBackfillClock(() => at(23));
    // Other series in the database are not ours: only ours are queued for this test.
    await q(`UPDATE endorse_backfill SET state = 'done' WHERE NOT (series_id = ANY($1))`, [ALL]);
    const moved = await bf.backfillTick(undefined, { freeBytes: async () => 1e15 });
    // The per-source cap of 2. one first (a tie on chapters left, by id): it moves chapter 1 and keeps 2 (its version is ignored;
    // 3 is not on A, so never this job's); then two takes the last chapter of A's share tonight.
    assert.equal(moved, 2);
    let rows = await q('SELECT series_id, moved, kept, state, last_why FROM endorse_backfill WHERE series_id = ANY($1) ORDER BY series_id', [ALL]);
    assert.deepEqual(rows.map((x: any) => [x.series_id, x.moved, x.kept, x.state, x.last_why]), [
      [S.cool, 0, 0, 'queued', 'source_cooling'], [S.one, 1, 1, 'done', 'kept_some'], [S.two, 1, 0, 'queued', null],
    ]);
    assert.equal((await q(`SELECT moved FROM endorse_backfill_night WHERE night = '2026-12-21' AND source_id = $1`, [A]))[0].moved, 2,
      'the night\'s count is kept, so a restart keeps the cap');
    assert.equal(await bf.backfillTick(undefined, { freeBytes: async () => 1e15 }), 0, 'tonight\'s share is taken');

    // The next night: two moves its last import and OTHER's chapter 3 (A's share of 2 again); 4 stays, endorsed by hand.
    bf.setBackfillClock(() => at(23, 22));
    assert.equal(await bf.backfillTick(undefined, { freeBytes: async () => 1e15 }), 2);
    rows = await q('SELECT series_id, moved, kept, state FROM endorse_backfill WHERE series_id = ANY($1) ORDER BY series_id', [ALL]);
    assert.deepEqual(rows.map((x: any) => [x.series_id, x.moved, x.kept, x.state]), [
      [S.cool, 0, 0, 'queued'], [S.one, 1, 1, 'done'], [S.two, 3, 0, 'queued'],
    ]);
    const two = await q('SELECT number::int AS n, source_id FROM lib_books WHERE series_id = $1 ORDER BY number', [S.two]);
    assert.deepEqual(two.map((b: any) => [b.n, b.source_id]), [[1, A], [2, A], [3, A], [4, OTHER]]);
    assert.deepEqual((await q(`SELECT source_id FROM lib_book_versions WHERE book_id = $1`, [`b_${S.two}_3`])).map((v: any) => v.source_id), [OTHER],
      'the other source\'s copy is kept as a version under its source');
    const books = await q('SELECT number::int AS n, source_id FROM lib_books WHERE series_id = $1 ORDER BY number', [S.one]);
    assert.deepEqual(books.map((b: any) => [b.n, b.source_id]), [[1, A], [2, null], [3, null]]);
    assert.equal(readFileSync(join(ROOT, S.one, 'Chapter 1.cbz'), 'utf8'), `main copy b_${S.one}_1`);
    const kept = await q(`SELECT source_id FROM lib_book_versions WHERE book_id = $1`, [`b_${S.one}_1`]);
    assert.deepEqual(kept.map((v: any) => v.source_id), ['@imported'], 'the imported file is kept as a version');

    const runs = await q(`SELECT DISTINCT r.kind, r.target->>'seriesId' AS sid, j.kind AS jkind FROM endorse_backfill b
                            JOIN repair_runs r ON r.id = b.run_id JOIN repair_journal j ON j.run_id = b.run_id
                           WHERE b.series_id = ANY($1) ORDER BY sid`, [[S.one, S.two]]);
    assert.deepEqual(runs.map((r: any) => [r.kind, r.sid, r.jkind]), [['hand:switch', S.one, 'endorse'], ['hand:switch', S.two, 'endorse']]);

    const st = await bf.backfillStatus();
    assert.equal(st.tonight.moved, 2);
    assert.ok(st.waiting.some((w) => w.seriesId === S.cool && w.why === 'source_cooling'));
    assert.equal(st.lastNight?.moved, 2);
  } finally { delete process.env.ENDORSE_BACKFILL_SOURCE_MAX; }
});

test('the source back: the waiting series moves once its retry time has passed', { skip }, async () => {
  await q('UPDATE source_health SET blocked_until = NULL WHERE source_id = $1', [B]);
  bf.setBackfillClock(() => at(23, 22));
  assert.equal(await bf.backfillTick(undefined, { freeBytes: async () => 1e15 }), 0, 'not before its retry time');
  bf.setBackfillClock(() => at(3, 23));
  assert.equal(await bf.backfillTick(undefined, { freeBytes: async () => 1e15 }), 1);
  // The night after, two is found finished: nothing left but the hand endorsement.
  bf.setBackfillClock(() => at(23, 23));
  assert.equal(await bf.backfillTick(undefined, { freeBytes: async () => 1e15 }), 0);
  assert.deepEqual((await q('SELECT moved, kept, state FROM endorse_backfill WHERE series_id = $1', [S.two]))[0], { moved: 3, kept: 0, state: 'done' });
});

test('Undo puts the imported files back and takes the series out of the backfill', { skip }, async () => {
  const runId = (await q('SELECT run_id::text AS id FROM endorse_backfill WHERE series_id = $1', [S.two]))[0].id;
  const { runJournal, undoEntry } = await import('../src/lib/repairJournal');
  const rows = await runJournal(runId);
  assert.ok(rows.length >= 1);
  for (const r of rows) {
    const out = await undoEntry(r, null);
    assert.ok('ok' in out, JSON.stringify(out));
  }
  const books = await q('SELECT number::int AS n, source_id, scanlator, source_chapter_id, mtime FROM lib_books WHERE series_id = $1 ORDER BY number', [S.two]);
  assert.deepEqual(books.map((b: any) => [b.n, b.source_id, b.scanlator, b.source_chapter_id]), [
    [1, null, 'old group', null], [2, null, 'old group', null], [3, OTHER, 'old group', null], [4, OTHER, 'old group', null],
  ]);
  assert.equal(readFileSync(join(ROOT, S.two, 'Chapter 3.cbz'), 'utf8'), `other ${S.two} 3`, 'the other source\'s download is back');
  assert.deepEqual((await q(`SELECT source_id FROM lib_book_versions WHERE book_id = $1`, [`b_${S.two}_3`])).map((v: any) => v.source_id), [A]);
  assert.equal(readFileSync(join(ROOT, S.two, 'Chapter 1.cbz'), 'utf8'), `imported ${S.two} 1`);
  const versions = await q(`SELECT v.source_id FROM lib_book_versions v WHERE v.book_id = $1`, [`b_${S.two}_1`]);
  assert.deepEqual(versions.map((v: any) => v.source_id), [A], 'the main\'s copy is kept as a version');
  assert.equal(readFileSync(join(ROOT, (await q(`SELECT file FROM lib_book_versions WHERE book_id = $1`, [`b_${S.two}_1`]))[0].file), 'utf8'),
    `main copy b_${S.two}_1`);
  assert.equal((await q('SELECT state FROM endorse_backfill WHERE series_id = $1', [S.two]))[0].state, 'undone');
  const st = await bf.backfillStatus();
  assert.equal(st.undone, 1);
});

/** Queue one of the pacing tests' series by hand (the seed ran once, before they existed). */
async function queue(id: string, source: string, planned: number) {
  const { randomUUID } = await import('node:crypto');
  await q(`INSERT INTO endorse_backfill (series_id, source_id, planned, run_id) VALUES ($1, $2, $3, $4::uuid)`, [id, source, planned, randomUUID()]);
}
const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

test('a back-off lasts 30 minutes, then two hours, then the rest of the night', () => {
  const w = { from: 23, to: 7 };
  const t = at(23, 21);
  assert.equal(bf.backoffUntil(1, t, w).getTime() - t.getTime(), 30 * 60_000);
  assert.equal(bf.backoffUntil(2, t, w).getTime() - t.getTime(), 2 * 3600_000);
  assert.equal(bf.backoffUntil(3, t, w).getTime(), new Date(2026, 11, 22, 7, 0).getTime());
  assert.equal(bf.backoffUntil(3, at(3, 22), w).getTime(), new Date(2026, 11, 22, 7, 0).getTime(), 'after midnight: this morning');
});

test('paced: three chapters a batch, a rest between a source\'s batches, two sources side by side', { skip }, async () => {
  process.env.ENDORSE_BACKFILL_REST_MIN = '6';
  try {
    await q(`UPDATE endorse_backfill SET state = 'done' WHERE state = 'queued'`);
    await seed(S.pc, C, 7, range(7));
    await seed(S.pd, D, 2, range(2));
    await queue(S.pc, C, 7);
    await queue(S.pd, D, 2);
    const start = at(23, 24).getTime();
    let now = start;
    bf.setBackfillClock(() => new Date(now));
    const calls: Array<[string, number, number]> = [];
    bf.setBatchRunner((async (sid: string, steps: any[]) => { calls.push([sid, steps.length, (now - start) / 60_000]); return fakeRunner(sid, steps); }) as any);
    const moved = await bf.backfillTick(undefined, { freeBytes: async () => 1e15, sleep: async (ms) => { now += ms; } });
    assert.equal(moved, 9);
    // d has fewer chapters left, so it goes first; both start at once. c then waits its rest before each batch.
    assert.deepEqual(calls, [[S.pd, 2, 0], [S.pc, 3, 0], [S.pc, 3, 6], [S.pc, 1, 12]]);
    const rows = await q('SELECT series_id, moved, state FROM endorse_backfill WHERE series_id = ANY($1) ORDER BY series_id', [[S.pc, S.pd]]);
    assert.deepEqual(rows.map((r: any) => [r.series_id, r.moved, r.state]), [[S.pc, 7, 'done'], [S.pd, 2, 'done']]);
  } finally {
    process.env.ENDORSE_BACKFILL_REST_MIN = '0';
    bf.setBatchRunner(fakeRunner as any);
  }
});

test('a backfill failure stays the backfill\'s: no cooldown for the updater, the source backed off for the backfill, its chapters waiting for that and not a day', { skip }, async () => {
  process.env.ENDORSE_BACKFILL_REST_MIN = '6';
  const { reportFail } = await import('../src/lib/sourceHealth');
  try {
    await q(`UPDATE endorse_backfill SET state = 'done' WHERE state = 'queued'`);
    await q('DELETE FROM source_health WHERE source_id = $1', [E]);
    await seed(S.pe, E, 4, range(4));
    await queue(S.pe, E, 4);
    const start = at(23, 25).getTime();
    let now = start;
    bf.setBackfillClock(() => new Date(now));
    const calls: Array<[number, number]> = [];
    bf.setBatchRunner((async (sid: string, steps: any[]) => {
      calls.push([steps.length, (now - start) / 60_000]);
      if (calls.length > 1) return fakeRunner(sid, steps);
      // The first batch: the site serves the first chapter, then half of the second -- what Zinmanga did on the first night.
      await reportFail(E, 'blocked', '40/48 pages downloaded (HTTP 424)');
      return fakeRunner(sid, steps.slice(0, 1));
    }) as any);
    let seen: any = null;
    const moved = await bf.backfillTick(undefined, {
      freeBytes: async () => 1e15,
      sleep: async (ms) => {
        if (!seen) {
          seen = {
            health: (await q('SELECT blocked_until, status FROM source_health WHERE source_id = $1', [E]))[0] ?? null,
            night: (await q(`SELECT backoff, rest_until, last_fail FROM endorse_backfill_night WHERE night = '2026-12-25' AND source_id = $1`, [E]))[0],
            row: (await q('SELECT moved, last_why, retry_after, failed FROM endorse_backfill WHERE series_id = $1', [S.pe]))[0],
          };
        }
        now += ms;
      },
    });
    assert.equal(seen.health, null, 'nothing in source_health: the updater and the reader are not turned away');
    assert.equal(seen.night.backoff, 1);
    assert.equal(new Date(seen.night.rest_until).getTime(), start + 30 * 60_000);
    assert.match(seen.night.last_fail, /blocked: 40\/48 pages downloaded \(HTTP 424\)/);
    assert.equal(seen.row.moved, 1);
    assert.equal(seen.row.last_why, 'source_backoff');
    assert.equal(seen.row.retry_after, null, 'the source\'s back-off holds it, not a retry time of its own');
    const failed = Object.values(seen.row.failed) as any[];
    assert.equal(failed.length, 2);
    assert.ok(failed.every((f) => f.n === 1 && f.after === start + 30 * 60_000), 'the chapters it did not land wait out the back-off, not a day');
    // After the back-off: one chapter a batch for the rest of the night, with the rest between them.
    assert.deepEqual(calls, [[3, 0], [1, 30], [1, 36], [1, 42]]);
    assert.equal(moved, 4);
    assert.equal((await q('SELECT state FROM endorse_backfill WHERE series_id = $1', [S.pe]))[0].state, 'done');
    // Outside the backfill the same failure still cools the source, as it always did.
    await reportFail(E, 'blocked', '40/48 pages downloaded (HTTP 424)');
    assert.ok((await q('SELECT blocked_until FROM source_health WHERE source_id = $1', [E]))[0].blocked_until);
  } finally {
    process.env.ENDORSE_BACKFILL_REST_MIN = '0';
    bf.setBatchRunner(fakeRunner as any);
  }
});

test('what never moves: a whole-issue main and an external link are never asked for, and the series is listed as left as it was', { skip }, async () => {
  await q(`UPDATE endorse_backfill SET state = 'done' WHERE state = 'queued'`);
  await seed(S.w, W, 2, range(2));
  await queue(S.w, W, 2);
  // MangaDex's external link (pages 0, Hunter x Hunter 417-420 on MangaPlus): chapter 1 is one, chapter 2 is hosted.
  await seed(S.x, X, 2, range(2));
  await q(`UPDATE series_listing SET copies = jsonb_set(copies, '{1,pages}', '0') WHERE series_id = $1 AND number = 1`, [S.x]);
  await queue(S.x, X, 2);
  bf.setBackfillClock(() => at(23, 26));
  const asked: string[][] = [];
  bf.setBatchRunner((async (sid: string, steps: any[]) => { asked.push(steps.map((t) => t.bookId)); return fakeRunner(sid, steps); }) as any);
  try {
    assert.equal(await bf.backfillTick(undefined, { freeBytes: async () => 1e15, sleep: async () => {} }), 1);
    assert.deepEqual(asked, [[`b_${S.x}_2`]], 'only the hosted chapter is asked for; nothing of the whole-issue series');
    const rows = await q('SELECT series_id, moved, kept, state, last_why FROM endorse_backfill WHERE series_id = ANY($1) ORDER BY series_id', [[S.w, S.x]]);
    assert.deepEqual(rows.map((r: any) => [r.series_id, r.moved, r.kept, r.state, r.last_why]), [
      [S.w, 0, 2, 'done', 'whole_issue'], [S.x, 1, 1, 'done', 'kept_some'],
    ]);
    const st = await bf.backfillStatus();
    assert.deepEqual(st.skipped.filter((k) => k.seriesId === S.w || k.seriesId === S.x).map((k) => [k.seriesId, k.why, k.kept]),
      [[S.w, 'whole_issue', 2], [S.x, 'kept_some', 1]]);
  } finally { bf.setBatchRunner(fakeRunner as any); }
});

test('a 404 is a chapter gone from the site: no back-off, no stage evidence, and a series none of which moved is not on its main', { skip }, async () => {
  // MangaYi no longer has The Witches of Adamas: its page lists answer 404. Reintroduce the back-off by dropping the NOT_FOUND
  // line in runLane's faulted: the night row reads a back-off. Drop it in noteStage: the source's pages stage reads failing.
  const { reportFail, noteStage } = await import('../src/lib/sourceHealth');
  await q(`UPDATE endorse_backfill SET state = 'done' WHERE state = 'queued'`);
  await q('DELETE FROM source_health WHERE source_id = $1', [G]);
  await seed(S.g, G, 4, range(4));
  await queue(S.g, G, 4);
  bf.setBackfillClock(() => at(23, 27));
  let batches = 0;
  bf.setBatchRunner((async (_sid: string, steps: any[]) => {
    batches++;
    const said = 'suwayomi: Exception while fetching data (/fetchChapterPages) : HTTP error 404';
    for (const _ of steps) { await reportFail(G, 'down', said); await noteStage(G, 'pages', 'fail', { error: said }); }
    return { landed: [], failed: steps.map((t) => t.bookId) };
  }) as any);
  try {
    assert.equal(await bf.backfillTick(undefined, { freeBytes: async () => 1e15, sleep: async () => {} }), 0);
    assert.equal(batches, 1, 'one batch: the series is finished, not asked again');
    const row = (await q('SELECT moved, kept, state, last_why FROM endorse_backfill WHERE series_id = $1', [S.g]))[0];
    assert.deepEqual(row, { moved: 0, kept: 4, state: 'done', last_why: 'not_on_source' });
    const night = (await q(`SELECT backoff FROM endorse_backfill_night WHERE night = '2026-12-27' AND source_id = $1`, [G]))[0];
    assert.equal(night.backoff, 0, 'the source is not backed off');
    const h = (await q('SELECT stages, blocked_until FROM source_health WHERE source_id = $1', [G]))[0];
    assert.equal(h?.stages?.pages?.failAt ?? null, null, 'no stage evidence from the backfill\'s 404s');
    // Outside the backfill a 404 is evidence as ever.
    await noteStage(G, 'pages', 'fail', { error: 'HTTP error 404' });
    assert.ok((await q('SELECT stages FROM source_health WHERE source_id = $1', [G]))[0].stages.pages.failAt);
  } finally { bf.setBatchRunner(fakeRunner as any); }
});

test('a source that refused the backfill two nights is given up on: its series left as they are', { skip }, async () => {
  // Zinmanga.net: "26/44 pages downloaded (HTTP 424)" every batch, night after night. Reintroduce by dropping giveUpIfRefusing
  // from runLane: the series is still queued, backed off for the night.
  const { reportFail } = await import('../src/lib/sourceHealth');
  process.env.ENDORSE_BACKFILL_REST_MIN = '6';
  await q(`UPDATE endorse_backfill SET state = 'done' WHERE state = 'queued'`);
  await seed(S.r, R, 5, range(5));
  await queue(S.r, R, 5);
  // The night before: backed off twice, nothing moved.
  await q(`INSERT INTO endorse_backfill_night (night, source_id, moved, backoff) VALUES ('2026-12-27', $1, 0, 2)`, [R]);
  const start = at(23, 28).getTime();
  let now = start;
  bf.setBackfillClock(() => new Date(now));
  let batches = 0;
  bf.setBatchRunner((async (_sid: string, steps: any[]) => {
    batches++;
    await reportFail(R, 'blocked', '26/44 pages downloaded (HTTP 424)');
    return { landed: [], failed: steps.map((t) => t.bookId) };
  }) as any);
  try {
    assert.equal(await bf.backfillTick(undefined, { freeBytes: async () => 1e15, sleep: async (ms) => { now += ms; } }), 0);
    assert.equal(batches, 2, 'a batch, then after its back-off one chapter, then given up');
    const row = (await q('SELECT moved, kept, state, last_why FROM endorse_backfill WHERE series_id = $1', [S.r]))[0];
    assert.deepEqual(row, { moved: 0, kept: 5, state: 'done', last_why: 'source_refuses' });
    assert.ok((await bf.backfillStatus()).skipped.some((k) => k.seriesId === S.r && k.why === 'source_refuses'));
  } finally {
    process.env.ENDORSE_BACKFILL_REST_MIN = '0';
    bf.setBatchRunner(fakeRunner as any);
  }
});
