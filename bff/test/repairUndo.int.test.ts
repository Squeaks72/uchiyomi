// Safe automatic fixing (2026-12-14, lib/repairJournal.ts): the nightly PROPOSES main-source switches as it does merges,
// deletes and renumbers; an approved proposal and a Fix everything a person starts act at once, but every change they
// make is journaled, deleted files are set aside in .uchiyomi-undo/ rather than unlinked, and "Undo this run" (or a
// proposal's Undo) puts it all back. Against a real scratch database, a real scratch disk and fake sources.
//
// Skipped automatically unless TEST_DATABASE_URL is set.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, utimesSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { istreveliaPosts, webtoonsNumbers } from './fixtures/fakeSuwayomi';

const DSN = process.env.TEST_DATABASE_URL;
let ROOT = '', DL = '';
if (DSN) {
  ROOT = mkdtempSync(join(tmpdir(), 'yomi-undo-'));
  DL = join(ROOT, 'dl');
  mkdirSync(DL, { recursive: true });
  mkdirSync(join(ROOT, 'lib'), { recursive: true });
  process.env.DL_ROOT = DL;
  process.env.LIBRARY_ROOT = join(ROOT, 'lib');
  process.env.CACHE_DIR = join(ROOT, 'cache');
  process.env.DATABASE_URL = DSN;
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-16-chars';
  process.env.CONFIG_DIR = process.env.CONFIG_DIR || '/tmp/uchiyomi-test-config';
  process.env.LIBRARY_BACKEND = 'owned';
  process.env.DOWNLOAD_MIN_GAP_MS = '0';
  process.env.DOWNLOAD_PAGE_GAP_MS = '0';
  process.env.DOWNLOAD_RESUME_WAIT_MS = '0,0,0';
  process.env.MIN_FREE_GB = '0';
  process.env.UPDATER_LIST_TIMEOUT_MS = '2000';
  process.env.REPAIR_PACE_MS = '0';
  process.env.SOURCE_TEST_TIMEOUT_MS = '3000';
  process.env.UCHIYOMI_PING_URL = '';
  delete process.env.SUWAYOMI_URL;
  delete process.env.FLARESOLVERR_URL;
}
const skip = DSN ? false : 'set TEST_DATABASE_URL to run';
if (!DSN) process.env.DATABASE_URL ||= 'postgres://unused:unused@127.0.0.1:1/unused';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const AdmZip = require('adm-zip');

// ── the fake sources: un-main works and lists every series; un-good works (the later copies came from it, and it is the
// follower Replace promotes); un-dead fails at its chapter lists and its searches; un-web lists Webtoons-shaped posts.
const MAIN = 'un-main', GOOD = 'un-good', DEAD = 'un-dead', WEB = 'un-web';
const SOURCES = [MAIN, GOOD, DEAD, WEB];
const BROKEN = new Set([DEAD]);
const catalog = new Map<string, Map<string, number[]>>();
const cid = (src: string, title: string, n: number) => `${src}::${title}::${n}`;
const POSTS = DSN ? istreveliaPosts() : [];
const NUMS = DSN ? webtoonsNumbers(POSTS, false) : [];
const post = (k: number) => ({
  sourceId: `ist-${k}`, number: NUMS[k - 1].chapterNumber, title: NUMS[k - 1].name,
  publishedAt: new Date(POSTS[k - 1].uploadDate).toISOString(), order: k, url: POSTS[k - 1].url, pages: 1,
});
const istListing = () => POSTS.map((_: unknown, i: number) => post(i + 1)).sort((a: any, b: any) => a.number - b.number || a.order - b.order);
const adapter = (id: string) => ({
  id, name: `Undo ${id}`, lang: 'en',
  async search(term: string) {
    if (BROKEN.has(id)) throw new Error('HTTP 500');
    const hits = [...catalog.get(id)!.keys()].filter((t) => t.toLowerCase().includes(term.toLowerCase()));
    return hits.map((t) => ({ sourceId: `${id}::${t}`, source: id, title: t }));
  },
  async getSeries(sid: string) {
    if (BROKEN.has(id)) throw new Error('HTTP 500');
    return { sourceId: sid, source: id, title: sid.split('::')[1] ?? '' };
  },
  async listChapters(sid: string) {
    if (id === WEB) return istListing();
    if (BROKEN.has(id)) throw new Error('HTTP 500');
    const title = sid.split('::')[1] ?? '';
    return (catalog.get(id)!.get(title) ?? []).map((n) => ({ sourceId: cid(id, title, n), number: n, title: `Chapter ${n}` }));
  },
  async getPageUrls(chapterId: string) {
    if (BROKEN.has(id)) throw new Error('HTTP 500');
    return [0, 1, 2].map((i) => `https://example.invalid/${encodeURIComponent(chapterId)}/${i}.png`);
  },
  async latest() { return []; },
});
const PIXEL = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(400, 9)]);
const realFetch = globalThis.fetch;
const failedAt = (stage: string) => JSON.stringify({ [stage]: { failAt: new Date().toISOString(), failBy: 'test', kind: 'error', error: 'HTTP 500' } });

const LIB = 'lib_undo';
const S = {
  repl: 's_un_repl', fol: 's_un_fol', dupA: 's_un_dupa', dupB: 's_un_dupb', twice: 's_un_twice', odd: 's_un_odd', num: 's_un_num',
  moved: 's_un_moved',
};
const ALL = Object.values(S);
const T: Record<keyof typeof S, string> = {
  repl: 'Undo Replace', fol: 'Undo Follower', dupA: 'Undo Twin', dupB: 'Undo Twin', twice: 'Undo Twice', odd: 'Undo Odd', num: 'Istrevelia',
  moved: 'Undo Moved',
};
const folderOf = (k: keyof typeof S) => `T!un/${k}`;

let q: any, autofix: typeof import('../src/lib/autofix'), journalLib: typeof import('../src/lib/repairJournal'), runtime: any, updater: any;
let adminId = '';

function cbz(abs: string, n: number, series?: string): void {
  const z = new AdmZip();
  for (let i = 0; i < n; i++) z.addFile(`${String(i + 1).padStart(4, '0')}.png`, PIXEL);
  if (series) z.addFile('ComicInfo.xml', Buffer.from(`<?xml version="1.0"?><ComicInfo><Series>${series}</Series></ComicInfo>`));
  mkdirSync(join(abs, '..'), { recursive: true });
  writeFileSync(abs, z.toBuffer());
}
async function seedSeries(k: keyof typeof S, o: { source?: string | null; auto?: boolean } = {}) {
  const source = o.source === undefined ? MAIN : o.source;
  await q(`INSERT INTO lib_series (id, source, title, folder, books_count, library_id, source_id, source_series_id, auto_update)
           VALUES ($1,'T!un',$2,$3,0,$4,$5,$6,$7)`,
    [S[k], T[k], folderOf(k), LIB, source, source ? `${source}::${T[k]}` : null, o.auto ?? false]);
}
async function seedBook(k: keyof typeof S, n: number, o: { pages?: number; src?: string; mtime?: number } = {}) {
  const file = `${folderOf(k)}/Chapter ${n}.cbz`;
  cbz(join(DL, file), o.pages ?? 3, T[k]);
  await q(`INSERT INTO lib_books (id, series_id, source, file, number, title, pages, pages_checked_at, root, source_id, mtime)
           VALUES ($1,$2,'T!un',$3,$4,$5,$6,now(),$7,$8,$9)`,
    [`b_${S[k]}_${n}`, S[k], file, n, `Chapter ${n}`, o.pages ?? 3, DL, o.src ?? MAIN, o.mtime ?? 1000]);
}
const follow = (k: keyof typeof S, src: string) =>
  q(`INSERT INTO series_sources (series_id, source_id, source_series_id, title) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [S[k], src, `${src}::${T[k]}`, T[k]]);
const book = async (id: string) => (await q('SELECT series_id, pruned_at, file, number::float8 AS number FROM lib_books WHERE id = $1', [id]))[0];
const seriesRow = async (id: string) =>
  (await q('SELECT source_id, merged_into, numbering, numbering_pending FROM lib_series WHERE id = $1', [id]))[0];
const follows = async (k: keyof typeof S) => (await q('SELECT source_id FROM series_sources WHERE series_id = $1 ORDER BY source_id', [S[k]])).map((r: any) => r.source_id);
const disabled = async (id: string) => !!(await q('SELECT disabled FROM source_health WHERE source_id = $1', [id]))[0]?.disabled;
const pending = async () => q(`SELECT id::text AS id, kind, targets, details FROM repair_proposals WHERE status = 'pending' ORDER BY kind`);
const journalOf = async (runId: string) => q(`SELECT id::text AS id, kind, state, proposal_id::text AS proposal_id, undo, result FROM repair_journal WHERE run_id = $1 ORDER BY id`, [runId]);
const asideFiles = (): string[] => {
  const base = join(DL, '.uchiyomi-undo');
  if (!existsSync(base)) return [];
  const out: string[] = [];
  const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(join(d, e.name)); else out.push(join(d, e.name)); } };
  walk(base);
  return out;
};

before(async () => {
  if (!DSN) return;
  globalThis.fetch = (async (u: any, init?: any) => {
    const url = String(u);
    if (url.includes('example.invalid')) return new Response(PIXEL, { status: 200, headers: { 'content-type': 'image/png' } });
    if (url.includes('127.0.0.1')) return realFetch(u, init);
    return new Response('', { status: 404 });
  }) as typeof fetch;
  const { migrate } = await import('../src/lib/migrate');
  await migrate();
  ({ q } = (await import('../src/lib/db')) as any);
  const sources = await import('../src/lib/sources');
  for (const id of SOURCES) { catalog.set(id, new Map()); sources.registerAdapter(adapter(id) as any); }
  autofix = await import('../src/lib/autofix');
  journalLib = await import('../src/lib/repairJournal');
  ({ runtime } = await import('../src/lib/runtime'));
  updater = await import('../src/lib/updater');
  const find = await import('../src/lib/findSources');
  find.setFindTiming({ paceMs: 0, quietMs: 20, busyMs: 50, wallMs: 5000 });
  autofix.setAutofixTiming({ quietMs: 20 });
  (await import('../src/lib/healthAlerts')).setHealthAlertSender(async () => {});
  await q(`DELETE FROM users WHERE username = 'un-admin'`);
  adminId = (await q(`INSERT INTO users (username, display_name, password_hash, role, auth_kind)
                      VALUES ('un-admin','un-admin','x','admin','password') RETURNING id`))[0].id;
  await q(`INSERT INTO libraries (id, name, path) VALUES ($1,'Undo',$2) ON CONFLICT (id) DO NOTHING`, [LIB, DL]);

  // ---- a main source failing at its chapter lists, its series following one that works; and a series that only follows it.
  await q(`INSERT INTO source_health (source_id, status, stages) VALUES ($1,'ok',$2::jsonb)`, [DEAD, failedAt('chapters')]);
  catalog.get(DEAD)!.set(T.repl, [1, 2, 3]);
  catalog.get(GOOD)!.set(T.repl, [1, 2, 3]);
  await seedSeries('repl', { source: DEAD }); for (const n of [1, 2, 3]) await seedBook('repl', n, { src: DEAD });
  await follow('repl', GOOD);
  catalog.get(MAIN)!.set(T.fol, [1, 2]);
  await seedSeries('fol'); for (const n of [1, 2]) await seedBook('fol', n);
  await follow('fol', DEAD);

  // ---- duplicates: B's main source is gone, so A is the copy kept; both hold chapters 1-3, so the merge keeps each once.
  for (const k of ['dupA', 'dupB'] as const) catalog.get(MAIN)!.set(T[k], [1, 2, 3]);
  await seedSeries('dupA'); for (const n of [1, 2, 3]) await seedBook('dupA', n);
  await seedSeries('dupB', { source: 'un-gone' }); for (const n of [1, 2, 3, 4]) await seedBook('dupB', n, { src: 'un-gone' });
  await q(`INSERT INTO series_trackers (series_id, provider, external_id, checked_at) VALUES ($1,'anilist','un-1', now()), ($2,'anilist','un-1', now())`,
    [S.dupA, S.dupB]);
  await q(`INSERT INTO favorites (user_id, series_id) VALUES ($1, $2)`, [adminId, S.dupB]);
  await q(`INSERT INTO read_progress (user_id, book_id, series_id, page, completed) VALUES ($1, $2, $3, 2, true)`, [adminId, `b_${S.dupB}_4`, S.dupB]);

  // ---- saved twice: chapter 5 whole (10 pages), then 5.1 and 5.2 from un-good: the later copy may go.
  await seedSeries('twice');
  await seedBook('twice', 1, { mtime: 500 });
  await seedBook('twice', 5, { pages: 10, mtime: 1000 });
  for (const part of [0.1, 0.2]) {
    await q(`INSERT INTO lib_books (id, series_id, source, file, number, title, pages, pages_checked_at, root, source_id, mtime)
             VALUES ($1,$2,'T!un',$3,$4,'part',4,now(),$5,$6,2000)`,
      [`b_${S.twice}_${5 + part}`, S.twice, `${folderOf('twice')}/Chapter ${5 + part}.cbz`, 5 + part, DL, GOOD]);
    cbz(join(DL, `${folderOf('twice')}/Chapter ${5 + part}.cbz`), 4, T.twice);
  }
  utimesSync(join(DL, `${folderOf('twice')}/Chapter 1.cbz`), 0.5, 0.5);
  utimesSync(join(DL, `${folderOf('twice')}/Chapter 5.cbz`), 1, 1);
  for (const part of [0.1, 0.2]) utimesSync(join(DL, `${folderOf('twice')}/Chapter ${5 + part}.cbz`), 2, 2);

  // ---- an impossible chapter number.
  await seedSeries('odd'); for (const n of [1, 2, 3]) await seedBook('odd', n);
  await seedBook('odd', 9001);

  // ---- a series held for a renumber review whose plan is clean (autofix.int.test.ts's Istrevelia).
  const { chapterName } = await import('../src/lib/naming');
  await seedSeries('num', { source: WEB });
  await q(`UPDATE lib_series SET source_series_id = 'istrevelia' WHERE id = $1`, [S.num]);
  for (const [raw, kk] of [[1, 1], [2, 21], [3, 46], [5, 85]] as const) {
    const file = `${folderOf('num')}/Chapter ${raw}.cbz`;
    cbz(join(DL, file), 3, T.num);
    await q(`INSERT INTO lib_books (id, series_id, source, file, number, title, pages, pages_checked_at, root, chapter_name, source_id)
             VALUES ($1,$2,'T!un',$3,$4,$5,3,now(),$6,$7,$8)`,
      [`b_${S.num}_${raw}`, S.num, file, raw, `Chapter ${raw}`, DL, chapterName(post(kk).title, post(kk).number), WEB]);
  }
  const held = await updater.updateSeries(S.num, 0);
  assert.equal(held.outcome, 'renumber_pending', 'PREMISE: the numbering series is held for a renumber review');
});

after(async () => {
  globalThis.fetch = realFetch;
  if (ROOT) rmSync(ROOT, { recursive: true, force: true });
  if (!DSN) return;
  await q('DELETE FROM lib_series WHERE id = ANY($1)', [ALL]).catch(() => {});
  await q('DELETE FROM repair_proposals').catch(() => {});
  await q('DELETE FROM repair_journal').catch(() => {});
  await q(`DELETE FROM users WHERE username = 'un-admin'`).catch(() => {});
});

async function adminApp() {
  const Fastify = (await import('fastify')).default;
  const jwt = (await import('@fastify/jwt')).default;
  const app = Fastify();
  await app.register(jwt, { secret: process.env.JWT_SECRET! });
  await app.register((await import('../src/routes/admin')).default);
  await app.ready();
  return { app, auth: { authorization: `Bearer ${app.jwt.sign({ sub: adminId, role: 'admin' })}` } };
}

// ── the nightly asks first: a source switch is a proposal too ─────────────────────────────────────────────────────

test('the nightly proposes its source switches and switches nothing', { skip }, async () => {
  const started = autofix.startAutofix(null, { origin: 'nightly' });
  assert.ok('runId' in started);
  await autofix.autofixSettled();
  assert.equal((await seriesRow(S.repl)).source_id, DEAD, 'still on its failing source: nothing switched');
  assert.equal(await disabled(DEAD), false, 'and the source is not turned off');
  assert.deepEqual(await follows('fol'), [DEAD], 'nothing it followed was dropped');
  const rows = await pending();
  const sw = rows.find((r: any) => r.kind === 'switch_source');
  assert.ok(sw, `a switch proposal: ${rows.map((r: any) => r.kind).join(', ')}`);
  assert.deepEqual(sw.targets, { seriesId: S.repl, from: DEAD, into: GOOD });
  assert.equal(sw.details.said.code, 'proposal.switch');
  assert.ok(sw.details.findRunId, 'it remembers the review it came from');
  assert.deepEqual(rows.map((r: any) => r.kind).sort(), ['delete_odd', 'delete_twice', 'merge', 'renumber', 'switch_source']);
  // The nightly's own changes: nothing it did needs undoing.
  assert.equal((await journalOf((started as any).runId)).length, 0);
});

test('an approved switch is applied and journaled with its proposal; its Undo switches back', { skip }, async () => {
  const { app, auth } = await adminApp();
  try {
    const sw = (await pending()).find((r: any) => r.kind === 'switch_source');
    const ok = await app.inject({ method: 'POST', url: `/api/admin/repair/proposals/${sw.id}/approve`, headers: auth, payload: {} });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal(ok.json().proposal.status, 'applied', JSON.stringify(ok.json().proposal.result));
    assert.equal((await seriesRow(S.repl)).source_id, GOOD, 'switched');
    const j = await q(`SELECT kind, state, run_id::text AS run_id FROM repair_journal WHERE proposal_id = $1`, [sw.id]);
    assert.deepEqual(j.map((r: any) => [r.kind, r.state]), [['switch', 'done']]);
    const listed = (await app.inject({ method: 'GET', url: '/api/admin/repair/proposals', headers: auth })).json().content.find((p: any) => p.id === sw.id);
    assert.deepEqual(listed.undo, { done: 1, undone: 0 }, 'the list says it can be undone');

    const undo = await app.inject({ method: 'POST', url: `/api/admin/repair/proposals/${sw.id}/undo`, headers: auth, payload: {} });
    assert.equal(undo.statusCode, 200, undo.body);
    assert.equal(undo.json().undone, 1);
    assert.equal((await seriesRow(S.repl)).source_id, DEAD, 'back on the source it was on');
    assert.ok((await follows('repl')).includes(GOOD), 'the source it was switched to stays a follower');
    const again = await app.inject({ method: 'POST', url: `/api/admin/repair/proposals/${sw.id}/undo`, headers: auth, payload: {} });
    assert.equal(again.json().undone, 0, 'each change is undone once');
    assert.equal((await app.inject({ method: 'POST', url: '/api/admin/repair/proposals/00000000-0000-0000-0000-000000000000/undo', headers: auth, payload: {} })).statusCode, 404);
  } finally { await app.close(); }
  // Undoing it is a no: the same switch is not proposed again for a while.
  const proposals = await import('../src/lib/repairProposals');
  assert.equal(await proposals.propose({ runId: null, check: 'frozen-series', kind: 'switch_source', targets: { seriesId: S.repl, from: DEAD, into: GOOD }, summary: 'x' }), null);
});

// ── a run a person starts acts at once, and can be undone ────────────────────────────────────────────────────────

let manualId = '';

test('a Fix everything a person starts acts at once, journals each change, and sets deleted files aside', { skip }, async () => {
  // The switch of repl was undone a moment ago: the run leaves it where the admin put it. Make it fair game again by
  // forgetting that undo, so this run moves it and its undo is tested below.
  await q(`DELETE FROM repair_journal`);
  await q(`DELETE FROM repair_proposals`);
  const started = autofix.startAutofix(adminId, { origin: 'manual' });
  assert.ok('runId' in started);
  manualId = (started as any).runId;
  await autofix.autofixSettled();
  const run = await autofix.autofixRun(manualId);
  assert.equal(run?.status, 'done');

  assert.equal((await seriesRow(S.repl)).source_id, GOOD, 'Replaced');
  assert.equal(await disabled(DEAD), true, 'and the replaced source turned off');
  assert.deepEqual(await follows('fol'), [], 'which dropped the follow on it');
  assert.equal((await seriesRow(S.dupB)).merged_into, S.dupA, 'merged');
  assert.notEqual((await book(`b_${S.odd}_9001`)).pruned_at, null, 'the impossible number deleted');
  assert.equal(existsSync(join(DL, `${folderOf('odd')}/Chapter 9001.cbz`)), false);
  assert.notEqual((await book(`b_${S.twice}_5.1`)).pruned_at, null, 'the later copy deleted');
  assert.equal((await seriesRow(S.num)).numbering_pending, null, 'renumbered');

  const j = await journalOf(manualId);
  const kinds = j.map((r: any) => r.kind);
  for (const k of ['switch', 'source_off', 'merge', 'delete', 'renumber']) assert.ok(kinds.includes(k), `${k} journaled: ${kinds.join(', ')}`);
  assert.ok(j.every((r: any) => r.state === 'done' && r.proposal_id === null));
  // Nothing was unlinked: every file the run took away waits under .uchiyomi-undo/<run>/.
  const aside = asideFiles();
  assert.ok(aside.some((f) => f.endsWith(`${folderOf('odd')}/Chapter 9001.cbz`)), aside.join('\n'));
  assert.ok(aside.some((f) => f.endsWith(`${folderOf('twice')}/Chapter 5.1.cbz`)));
  assert.ok(aside.every((f) => f.includes(`/.uchiyomi-undo/${manualId}/`)));
  const merge = j.find((r: any) => r.kind === 'merge');
  assert.ok(merge.undo.copies.length >= 1, 'the copies the merge kept once are journaled');
  assert.deepEqual(run?.undo, { done: j.length, undone: 0, total: j.length }, 'the run says what it can undo');
  // The scan never reads the set-aside folder as a series.
  const { persistScan } = await import('../src/lib/library');
  await persistScan();
  assert.equal((await q(`SELECT count(*)::int AS n FROM lib_series WHERE folder LIKE '.uchiyomi-undo%'`))[0].n, 0);
});

test('Undo this run puts every change back, newest first', { skip }, async () => {
  const { app, auth } = await adminApp();
  try {
    const list = await app.inject({ method: 'GET', url: `/api/admin/repair/runs/${manualId}/journal`, headers: auth });
    assert.equal(list.statusCode, 200, list.body);
    assert.ok(list.json().content.length >= 5);
    assert.equal(list.json().undoDays, 14);
    assert.ok(list.json().content.every((e: any) => e.state === 'done' && e.said?.code?.startsWith('journal.')));

    // Beside a running job it is refused, and nothing changes.
    runtime.repairing = true;
    try {
      const busy = await app.inject({ method: 'POST', url: `/api/admin/repair/runs/${manualId}/undo`, headers: auth, payload: {} });
      assert.equal(busy.statusCode, 409);
      assert.equal(busy.json().error, 'busy');
    } finally { runtime.repairing = false; }

    const r = await app.inject({ method: 'POST', url: `/api/admin/repair/runs/${manualId}/undo`, headers: auth, payload: {} });
    assert.equal(r.statusCode, 200, r.body);
    assert.deepEqual(r.json().failed, [], JSON.stringify(r.json()));
    assert.equal(r.json().undone, r.json().total);
    assert.equal((await app.inject({ method: 'POST', url: '/api/admin/repair/runs/00000000-0000-0000-0000-000000000000/undo', headers: auth, payload: {} })).statusCode, 404);
  } finally { await app.close(); }

  // The switch and the turn-off.
  assert.equal(await disabled(DEAD), false, 'the source is on again');
  assert.equal((await seriesRow(S.repl)).source_id, DEAD, 'the series is back on it');
  assert.deepEqual(await follows('fol'), [DEAD], 'and the follow the turn-off dropped is back');
  // The merge: B on its own again, its chapters, its favourite and its progress with it; the copies kept once are back.
  assert.equal((await seriesRow(S.dupB)).merged_into, null, 'unmerged');
  for (const n of [1, 2, 3, 4]) {
    const b = await book(`b_${S.dupB}_${n}`);
    assert.ok(b, `chapter ${n} of B exists`);
    assert.equal(b.series_id, S.dupB, `chapter ${n} is B's again`);
    assert.ok(existsSync(join(DL, b.file)), `its file is there: ${b.file}`);
  }
  for (const n of [1, 2, 3]) assert.equal((await book(`b_${S.dupA}_${n}`)).series_id, S.dupA);
  assert.deepEqual((await q(`SELECT series_id FROM favorites WHERE user_id = $1 AND series_id = ANY($2)`, [adminId, [S.dupA, S.dupB]])).map((r: any) => r.series_id), [S.dupB],
    'the favourite is on B again, not on A');
  assert.equal((await q(`SELECT series_id FROM read_progress WHERE book_id = $1`, [`b_${S.dupB}_4`]))[0]?.series_id, S.dupB, 'the progress is filed under B');
  assert.equal((await q(`SELECT count(*)::int AS n FROM series_trackers WHERE series_id = $1`, [S.dupB]))[0].n, 1, 'its tracker link');
  assert.equal((await q(`SELECT books_count FROM lib_series WHERE id = $1`, [S.dupB]))[0].books_count, 4);
  // The deletes.
  assert.equal((await book(`b_${S.odd}_9001`)).pruned_at, null, 'the impossible number is a live chapter again');
  assert.ok(existsSync(join(DL, `${folderOf('odd')}/Chapter 9001.cbz`)), 'with its file');
  for (const part of [0.1, 0.2]) {
    assert.equal((await book(`b_${S.twice}_${5 + part}`)).pruned_at, null);
    assert.ok(existsSync(join(DL, `${folderOf('twice')}/Chapter ${5 + part}.cbz`)));
  }
  // The renumber: the old numbers and file names, and held for its review again, as it was.
  assert.ok((await seriesRow(S.num)).numbering_pending, 'held for its review again');
  for (const raw of [1, 2, 3, 5]) {
    const b = await book(`b_${S.num}_${raw}`);
    assert.equal(b.number, raw, `chapter ${raw} has its old number`);
    assert.equal(b.file, `${folderOf('num')}/Chapter ${raw}.cbz`);
    assert.ok(existsSync(join(DL, b.file)), `and its file is at its old name: ${b.file}`);
  }
  assert.deepEqual(asideFiles(), [], 'nothing is left set aside');
  const j = await journalOf(manualId);
  assert.ok(j.every((r: any) => r.state === 'undone'), JSON.stringify(j.map((r: any) => [r.kind, r.state, r.result])));
  const audit = (await q(`SELECT detail FROM audit_log WHERE event = 'repair.undo' ORDER BY at DESC LIMIT 1`))[0].detail;
  assert.equal(audit.runId, manualId);
});

test('what was undone is not done again by itself', { skip }, async () => {
  const started = autofix.startAutofix(adminId, { origin: 'manual' });
  assert.ok('runId' in started);
  await autofix.autofixSettled();
  assert.equal((await seriesRow(S.repl)).source_id, DEAD, 'the series switched back stays where the admin put it');
  assert.equal((await seriesRow(S.dupB)).merged_into, null, 'not merged again');
  assert.equal((await book(`b_${S.odd}_9001`)).pruned_at, null, 'not deleted again');
  assert.equal((await book(`b_${S.twice}_5.1`)).pruned_at, null);
  assert.ok((await seriesRow(S.num)).numbering_pending, 'not renumbered again');
  const run = await autofix.autofixRun((started as any).runId);
  assert.ok(run?.log?.some((l) => l.code === 'autofix.item.undoneLately'), 'and the log says why');
  // Nor proposed by the nightly.
  const night = autofix.startAutofix(null, { origin: 'nightly' });
  assert.ok('runId' in night);
  await autofix.autofixSettled();
  const kinds = (await pending()).map((r: any) => r.kind);
  for (const k of ['merge', 'delete_odd', 'delete_twice', 'renumber']) assert.ok(!kinds.includes(k), `${k} not proposed again: ${kinds.join(', ')}`);
});

test('a change someone made by hand since is not undone: it says why, and the rest go on', { skip }, async () => {
  await q(`DELETE FROM repair_journal`);
  await q(`DELETE FROM repair_proposals`);
  catalog.get(DEAD)!.set(T.moved, [1, 2]);
  catalog.get(GOOD)!.set(T.moved, [1, 2]);
  await seedSeries('moved', { source: DEAD }); for (const n of [1, 2]) await seedBook('moved', n, { src: DEAD });
  await follow('moved', GOOD);
  await q(`UPDATE source_health SET disabled = false, stages = $2::jsonb WHERE source_id = $1`, [DEAD, failedAt('chapters')]);
  const started = autofix.startAutofix(adminId, { origin: 'manual' });
  assert.ok('runId' in started);
  const id = (started as any).runId;
  await autofix.autofixSettled();
  assert.equal((await seriesRow(S.moved)).source_id, GOOD, 'PREMISE: switched by the run');
  // An admin moves it to a third source by hand.
  await q(`UPDATE lib_series SET source_id = $2, source_series_id = $3 WHERE id = $1`, [S.moved, MAIN, `${MAIN}::${T.moved}`]);
  const r = await autofix.undoRun(id, adminId);
  assert.ok('undone' in r);
  const sw = (r as any).failed.find((f: any) => f.kind === 'switch');
  assert.ok(sw, JSON.stringify(r));
  assert.equal(sw.why, 'moved');
  assert.equal((await seriesRow(S.moved)).source_id, MAIN, 'left where the admin put it');
  assert.ok((r as any).undone >= 1, 'the rest was undone');
});

test('undo is kept for two weeks: then the change expires and its set-aside files go', { skip }, async () => {
  const bucket = '00000000-0000-4000-8000-000000000001';
  const rel = 'T!un/odd/expired.cbz';
  cbz(join(DL, rel), 1);
  const aside = await journalLib.moveAside(rel, bucket);
  assert.ok(aside && existsSync(join(DL, aside)));
  await journalLib.record({ runId: bucket }, 'delete', { seriesId: S.odd, items: [{ bookId: 'none', file: rel, aside }] });
  await q(`UPDATE repair_journal SET at = now() - interval '15 days' WHERE run_id = $1`, [bucket]);
  const r = await journalLib.purgeUndo();
  assert.ok(r.expired >= 1);
  assert.equal((await q(`SELECT state FROM repair_journal WHERE run_id = $1`, [bucket]))[0].state, 'expired');
  assert.equal(existsSync(join(DL, '.uchiyomi-undo', bucket)), false, 'its folder is gone');
});
