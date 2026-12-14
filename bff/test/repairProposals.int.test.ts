// Repair proposals (2026-12-08, lib/repairProposals.ts): the unattended nightly Fix everything PROPOSES what cannot be
// undone -- a merge, a renumber, the deletes of chapters saved twice or numbered impossibly -- instead of doing it, and an
// admin approves (re-validated, then carried out through the run's own code), dismisses, or lets it go stale. Against a
// real scratch database, a real scratch disk and fake sources; a Fix everything a person starts is unchanged (it acts at
// once: autofix.int.test.ts holds every phase of it).
//
// Skipped automatically unless TEST_DATABASE_URL is set.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, utimesSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { istreveliaPosts, webtoonsNumbers } from './fixtures/fakeSuwayomi';

const DSN = process.env.TEST_DATABASE_URL;
let ROOT = '', DL = '';
if (DSN) {
  ROOT = mkdtempSync(join(tmpdir(), 'yomi-prop-'));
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
// The classification test needs no database, only the modules: a placeholder DSN lets them load.
if (!DSN) process.env.DATABASE_URL ||= 'postgres://unused:unused@127.0.0.1:1/unused';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const AdmZip = require('adm-zip');

// ── the fake sources: pr-main works and lists every series; pr-good works (the later copies came from it); pr-web lists
// Webtoons-shaped posts for the numbering series.
const MAIN = 'pr-main', GOOD = 'pr-good', WEB = 'pr-web';
const SOURCES = [MAIN, GOOD, WEB];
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
  id, name: `Prop ${id}`, lang: 'en',
  async search(term: string) {
    const hits = [...catalog.get(id)!.keys()].filter((t) => t.toLowerCase().includes(term.toLowerCase()));
    return hits.map((t) => ({ sourceId: `${id}::${t}`, source: id, title: t }));
  },
  async getSeries(sid: string) { return { sourceId: sid, source: id, title: sid.split('::')[1] ?? '' }; },
  async listChapters(sid: string) {
    if (id === WEB) return istListing();
    const title = sid.split('::')[1] ?? '';
    return (catalog.get(id)!.get(title) ?? []).map((n) => ({ sourceId: cid(id, title, n), number: n, title: `Chapter ${n}` }));
  },
  async getPageUrls(chapterId: string) { return [0, 1, 2].map((i) => `https://example.invalid/${encodeURIComponent(chapterId)}/${i}.png`); },
  async latest() { return []; },
});
const PIXEL = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(400, 9)]);
const realFetch = globalThis.fetch;

const LIB = 'lib_prop';
const S = {
  dupA: 's_pr_dupa', dupB: 's_pr_dupb', twice: 's_pr_twice', odd: 's_pr_odd', num: 's_pr_num', odd2: 's_pr_odd2',
};
const ALL = Object.values(S);
const T: Record<keyof typeof S, string> = {
  dupA: 'Prop Twin', dupB: 'Prop Twin', twice: 'Prop Twice', odd: 'Prop Odd', num: 'Istrevelia', odd2: 'Prop Odd Later',
};
const folderOf = (k: keyof typeof S) => `T!pr/${k}`;

let q: any, autofix: typeof import('../src/lib/autofix'), proposals: typeof import('../src/lib/repairProposals'), runtime: any, updater: any;
let alerts: typeof import('../src/lib/healthAlerts');
let adminId = '';
const pushes: Array<{ title: string; url: string; tag: string }> = [];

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
           VALUES ($1,'T!pr',$2,$3,0,$4,$5,$6,$7)`,
    [S[k], T[k], folderOf(k), LIB, source, source ? `${source}::${T[k]}` : null, o.auto ?? false]);
}
async function seedBook(k: keyof typeof S, n: number, o: { pages?: number; src?: string; mtime?: number } = {}) {
  const file = `${folderOf(k)}/Chapter ${n}.cbz`;
  cbz(join(DL, file), o.pages ?? 3, T[k]);
  await q(`INSERT INTO lib_books (id, series_id, source, file, number, title, pages, pages_checked_at, root, source_id, mtime)
           VALUES ($1,$2,'T!pr',$3,$4,$5,$6,now(),$7,$8,$9)`,
    [`b_${S[k]}_${n}`, S[k], file, n, `Chapter ${n}`, o.pages ?? 3, DL, o.src ?? MAIN, o.mtime ?? 1000]);
}
const book = async (id: string) => (await q('SELECT pruned_at, file FROM lib_books WHERE id = $1', [id]))[0];
const seriesRow = async (id: string) => (await q('SELECT merged_into, numbering, numbering_pending FROM lib_series WHERE id = $1', [id]))[0];
const pending = async () => q(`SELECT id::text AS id, kind, targets, run_id::text AS run_id, summary, details FROM repair_proposals WHERE status = 'pending' ORDER BY kind`);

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
  proposals = await import('../src/lib/repairProposals');
  alerts = await import('../src/lib/healthAlerts');
  ({ runtime } = await import('../src/lib/runtime'));
  updater = await import('../src/lib/updater');
  const find = await import('../src/lib/findSources');
  find.setFindTiming({ paceMs: 0, quietMs: 20, busyMs: 50, wallMs: 5000 });
  autofix.setAutofixTiming({ quietMs: 20 });
  alerts.setHealthAlertSender(async (title, _body, url, tag) => { pushes.push({ title, url, tag }); });
  await q(`DELETE FROM users WHERE username = 'pr-admin'`);
  adminId = (await q(`INSERT INTO users (username, display_name, password_hash, role, auth_kind)
                      VALUES ('pr-admin','pr-admin','x','admin','password') RETURNING id`))[0].id;
  await q(`INSERT INTO libraries (id, name, path) VALUES ($1,'Prop',$2) ON CONFLICT (id) DO NOTHING`, [LIB, DL]);

  // ---- the library: one of each irreversible thing.
  // Duplicates agreeing on title and AniList: B's main source is gone, so A (which still updates) is the copy kept.
  for (const k of ['dupA', 'dupB'] as const) catalog.get(MAIN)!.set(T[k], [1, 2, 3]);
  await seedSeries('dupA'); for (const n of [1, 2, 3]) await seedBook('dupA', n);
  await seedSeries('dupB', { source: 'pr-gone' }); for (const n of [1, 2, 3, 4]) await seedBook('dupB', n, { src: 'pr-gone' });
  await q(`INSERT INTO series_trackers (series_id, provider, external_id, checked_at) VALUES ($1,'anilist','pr-1', now()), ($2,'anilist','pr-1', now())`,
    [S.dupA, S.dupB]);
  // Saved twice: chapter 5 whole from pr-main (10 pages), then 5.1 and 5.2 from pr-good (4 + 4): the later copy may go.
  await seedSeries('twice');
  await seedBook('twice', 1, { mtime: 500 });
  await seedBook('twice', 5, { pages: 10, mtime: 1000 });
  for (const part of [0.1, 0.2]) {
    await q(`INSERT INTO lib_books (id, series_id, source, file, number, title, pages, pages_checked_at, root, source_id, mtime)
             VALUES ($1,$2,'T!pr',$3,$4,'part',4,now(),$5,$6,2000)`,
      [`b_${S.twice}_${5 + part}`, S.twice, `${folderOf('twice')}/Chapter ${5 + part}.cbz`, 5 + part, DL, GOOD]);
    cbz(join(DL, `${folderOf('twice')}/Chapter ${5 + part}.cbz`), 4, T.twice);
  }
  utimesSync(join(DL, `${folderOf('twice')}/Chapter 1.cbz`), 0.5, 0.5);
  utimesSync(join(DL, `${folderOf('twice')}/Chapter 5.cbz`), 1, 1);
  for (const part of [0.1, 0.2]) utimesSync(join(DL, `${folderOf('twice')}/Chapter ${5 + part}.cbz`), 2, 2);
  // An impossible chapter number.
  await seedSeries('odd'); for (const n of [1, 2, 3]) await seedBook('odd', n);
  await seedBook('odd', 9001);
  // A series held for a renumber review whose plan is clean (autofix.int.test.ts's Istrevelia).
  const { chapterName } = await import('../src/lib/naming');
  await seedSeries('num', { source: WEB });
  await q(`UPDATE lib_series SET source_series_id = 'istrevelia' WHERE id = $1`, [S.num]);
  for (const [raw, kk] of [[1, 1], [2, 21], [3, 46], [5, 85]] as const) {
    const file = `${folderOf('num')}/Chapter ${raw}.cbz`;
    cbz(join(DL, file), 3, T.num);
    await q(`INSERT INTO lib_books (id, series_id, source, file, number, title, pages, pages_checked_at, root, chapter_name, source_id)
             VALUES ($1,$2,'T!pr',$3,$4,$5,3,now(),$6,$7,$8)`,
      [`b_${S.num}_${raw}`, S.num, file, raw, `Chapter ${raw}`, DL, chapterName(post(kk).title, post(kk).number), WEB]);
  }
  const held = await updater.updateSeries(S.num, 0);
  assert.equal(held.outcome, 'renumber_pending', 'PREMISE: the numbering series is held for a renumber review');
});

after(async () => {
  globalThis.fetch = realFetch;
  alerts?.setHealthAlertSender();
  if (ROOT) rmSync(ROOT, { recursive: true, force: true });
  if (!DSN) return;
  await q('DELETE FROM lib_series WHERE id = ANY($1)', [ALL]).catch(() => {});
  await q('DELETE FROM repair_proposals').catch(() => {});
  await q(`DELETE FROM users WHERE username = 'pr-admin'`).catch(() => {});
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

// ── the classification ───────────────────────────────────────────────────────────────────────────────────────────

test('the classification: exactly the merges, renumbers and deletes are irreversible; each, and a Replace switch, becomes a proposal', () => {
  const p = require('../src/lib/repairProposals') as typeof import('../src/lib/repairProposals');
  const irreversible = Object.entries(p.ACTION_CLASS).filter(([, c]) => c === 'irreversible').map(([k]) => k).sort();
  assert.deepEqual(irreversible, ['deletedOdd', 'deletedTwice', 'merged', 'renumbered']);
  // 2026-12-14: and Replace's main-source switches (the owner: "deletes, merges, file removals, source switches").
  assert.deepEqual(Object.keys(p.PROPOSED_AS).sort(), [...irreversible, 'replaced'].sort(), 'every irreversible kind has its proposal, and a switch');
  assert.deepEqual([...new Set(Object.values(p.PROPOSED_AS))].sort(), [...p.PROPOSAL_KINDS].sort());
  assert.equal(p.ACTION_CLASS.resumedRenumber, 'completion', 'finishing a renumber a restart cut is the only safe state');
  for (const k of ['replaced', 'retired', 'installed', 'uninstalled', 'linked', 'shortFixed', 'groupsUpgraded', 'fetched'] as const) {
    assert.equal(p.ACTION_CLASS[k], 'reversible', k);
  }
  assert.ok(Object.values(p.REPAIR_STEP_CLASS).every((c) => c === 'reversible'), 'the repair never deletes, merges or renumbers');
  // Every place autofix.ts merges, deletes or renumbers is one of the shared actions -- the manual run's and an approved
  // proposal's one path -- and each caller in the run is behind `a.propose`.
  const src = readFileSync(join(__dirname, '..', 'src', 'lib', 'autofix.ts'), 'utf8');
  assert.equal(src.match(/await mergeSeries\(/g)?.length, 1, 'one merge: mergePair');
  assert.equal(src.match(/await deleteChapterFiles\(/g)?.length, 2, 'two deletes: deleteTwice and deleteOdd');
  // One renumber, renumberNow (2026-12-14: snapshotted and journaled), for the manual numbering phase and an approved proposal.
  assert.equal(src.match(/await updateSeries\([^)]*confirmRenumber: 'clean'/g)?.length, 1, 'one renumber: renumberNow');
  assert.equal(src.split('renumberNow(').length - 2, 2, 'renumberNow is called by the run (behind a.propose) and by carryOut');
  for (const fn of ['mergePair(', 'deleteTwice(', 'deleteOdd(']) {
    const callers = src.split(fn).length - 2; // minus the definition
    assert.equal(callers, 2, `${fn} is called by the run (behind a.propose) and by carryOut`);
  }
  assert.equal(p.targetKey({ seriesId: 's', bookIds: ['b', 'a'] }), p.targetKey({ bookIds: ['a', 'b'], seriesId: 's' }), 'the dedupe key ignores order');
});

// ── the nightly ──────────────────────────────────────────────────────────────────────────────────────────────────

let nightId = '';

test('the nightly proposes its merge, renumber and deletes, and does none of them', { skip }, async () => {
  pushes.length = 0;
  const started = autofix.startAutofix(null, { origin: 'nightly' });
  assert.ok('runId' in started);
  nightId = (started as any).runId;
  await autofix.autofixSettled();
  const run = await autofix.autofixRun(nightId);
  assert.equal(run?.status, 'done');

  // Nothing irreversible happened.
  assert.equal((await seriesRow(S.dupB)).merged_into, null, 'not merged');
  assert.equal((await book(`b_${S.odd}_9001`)).pruned_at, null, 'the impossible number is still there');
  assert.ok(existsSync(join(DL, `${folderOf('odd')}/Chapter 9001.cbz`)));
  assert.equal((await book(`b_${S.twice}_5.1`)).pruned_at, null, 'the later copy is still there');
  assert.ok(existsSync(join(DL, `${folderOf('twice')}/Chapter 5.1.cbz`)));
  assert.ok((await seriesRow(S.num)).numbering_pending, 'still held for its review: nothing renamed');
  assert.ok(existsSync(join(DL, `${folderOf('num')}/Chapter 5.cbz`)));
  assert.equal(run?.summary?.done.some((d) => ['merged', 'renumbered', 'deletedTwice', 'deletedOdd'].includes(d.kind)), false);

  // Each is a proposal instead, with its run, its targets and a plain sentence.
  const rows = await pending();
  assert.deepEqual(rows.map((r: any) => r.kind), ['delete_odd', 'delete_twice', 'merge', 'renumber']);
  for (const r of rows) assert.equal(r.run_id, nightId);
  const by = Object.fromEntries(rows.map((r: any) => [r.kind, r]));
  assert.deepEqual(by.merge.targets, { from: S.dupB, into: S.dupA });
  assert.equal(by.merge.summary, 'Merge “Prop Twin” into “Prop Twin”: its chapters move over and “Prop Twin” is removed');
  assert.deepEqual(by.delete_odd.targets, { seriesId: S.odd, bookIds: [`b_${S.odd}_9001`] });
  assert.deepEqual([...by.delete_twice.targets.bookIds].sort(), [`b_${S.twice}_5.1`, `b_${S.twice}_5.2`]);
  assert.match(by.delete_twice.summary, /later copy of 1 chapter saved twice in “Prop Twice”/);
  assert.deepEqual(by.renumber.targets, { seriesId: S.num });
  assert.match(by.renumber.summary, /^Renumber “Istrevelia”: new numbers for \d+ chapters?$/);
  assert.equal(by.renumber.details.said.code, 'proposal.renumber', 'the sentence as a code the web words');

  // Needs you leads with them, and one push says how many wait -- under the 'nightly' tag, linking to Health.
  assert.equal(run?.summary?.needsYou[0]?.check, 'proposals');
  assert.deepEqual(run?.summary?.needsYou[0]?.said, { code: 'autofix.needs.proposals', params: { n: 4 } });
  assert.deepEqual(run?.summary?.needsYou[0]?.action, { kind: 'open', href: '/admin/?tab=Health#proposals' });
  assert.ok(run?.log?.some((l) => l.code === 'autofix.item.proposed'), 'and the log says so');
  await new Promise((r) => setTimeout(r, 50));
  const mine = pushes.filter((p) => /waiting for your OK/.test(p.title));
  assert.equal(mine.length, 1, 'one push for the lot');
  assert.equal(mine[0].title, 'Last night’s repair has 4 changes waiting for your OK');
  assert.equal(mine[0].tag, 'nightly');
  assert.equal(mine[0].url, '/admin/?tab=Health#proposals');
});

test('a second nightly finds the same things and keeps the one pending row of each (dedupe by kind + targets)', { skip }, async () => {
  const before = (await pending()).map((r: any) => r.id).sort();
  const started = autofix.startAutofix(null, { origin: 'nightly' });
  assert.ok('runId' in started);
  await autofix.autofixSettled();
  const after = (await pending()).map((r: any) => r.id).sort();
  assert.deepEqual(after, before, 'no new rows');
  const n = (await q(`SELECT count(*)::int AS n FROM repair_proposals`))[0].n;
  assert.equal(n, 4);
  const run = await autofix.autofixRun((started as any).runId);
  assert.deepEqual(run?.summary?.needsYou[0]?.said, { code: 'autofix.needs.proposals', params: { n: 4 } }, 'still said: they still wait');
});

// ── deciding ─────────────────────────────────────────────────────────────────────────────────────────────────────

test('the routes: list, approve (applied, audited with the run and the proposal), dismiss, approve-all, 404 and 409', { skip }, async () => {
  const { app, auth } = await adminApp();
  try {
    const list = await app.inject({ method: 'GET', url: '/api/admin/repair/proposals?status=pending', headers: auth });
    assert.equal(list.statusCode, 200, list.body);
    const content = list.json().content;
    assert.equal(content.length, 4);
    const merge = content.find((p: any) => p.kind === 'merge');
    assert.equal(merge.status, 'pending');
    assert.equal(merge.runId, nightId);
    assert.equal(merge.summarySaid.code, 'proposal.merge');
    assert.equal((await app.inject({ method: 'GET', url: '/api/admin/repair/proposals?status=nonsense', headers: auth })).statusCode, 400);

    // Approve the merge: carried out through the run's own merge, audited with the run and the proposal.
    const ok = await app.inject({ method: 'POST', url: `/api/admin/repair/proposals/${merge.id}/approve`, headers: auth, payload: {} });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal(ok.json().proposal.status, 'applied');
    assert.equal(ok.json().proposal.decidedBy, 'pr-admin');
    assert.equal((await seriesRow(S.dupB)).merged_into, S.dupA, 'merged');
    const audit = (await q(`SELECT detail FROM audit_log WHERE event = 'repair.proposal' ORDER BY at DESC LIMIT 1`))[0].detail;
    assert.equal(audit.proposalId, merge.id);
    assert.equal(audit.runId, nightId);
    assert.equal(audit.decision, 'approve');
    const mergeAudit = (await q(`SELECT detail FROM audit_log WHERE event = 'series.merge' ORDER BY at DESC LIMIT 1`))[0].detail;
    assert.equal(mergeAudit.proposalId, merge.id);
    assert.equal(mergeAudit.runId, nightId);
    // Twice: decided already.
    const again = await app.inject({ method: 'POST', url: `/api/admin/repair/proposals/${merge.id}/approve`, headers: auth, payload: {} });
    assert.equal(again.statusCode, 409);
    assert.equal(again.json().error, 'decided');
    assert.equal((await app.inject({ method: 'POST', url: '/api/admin/repair/proposals/00000000-0000-0000-0000-000000000000/approve', headers: auth, payload: {} })).statusCode, 404);
    assert.equal((await app.inject({ method: 'POST', url: '/api/admin/repair/proposals/nope/dismiss', headers: auth, payload: {} })).statusCode, 404);

    // Approve-all over the impossible number by id: applied, the file gone.
    const odd = content.find((p: any) => p.kind === 'delete_odd');
    const all = await app.inject({ method: 'POST', url: '/api/admin/repair/proposals/approve-all', headers: auth, payload: { ids: [odd.id] } });
    assert.equal(all.statusCode, 200, all.body);
    assert.deepEqual(all.json(), { ok: true, results: [{ id: odd.id, status: 'applied' }] });
    assert.notEqual((await book(`b_${S.odd}_9001`)).pruned_at, null, 'deleted');
    assert.equal(existsSync(join(DL, `${folderOf('odd')}/Chapter 9001.cbz`)), false);
    assert.equal((await q(`SELECT detail FROM audit_log WHERE event = 'series.chapters_delete' ORDER BY at DESC LIMIT 1`))[0].detail.proposalId, odd.id);
  } finally { await app.close(); }
});

test('an approve beside a running job is refused busy, and the proposal stays pending', { skip }, async () => {
  const renum = (await pending()).find((r: any) => r.kind === 'renumber');
  runtime.repairing = true;
  try {
    const r = await autofix.applyProposal(renum.id, adminId);
    assert.deepEqual(r, { busy: 'repair' });
  } finally { runtime.repairing = false; }
  assert.ok((await pending()).some((r: any) => r.id === renum.id), 'still pending');
});

test('a clean renumber, approved, is applied through the same confirmation the run used', { skip }, async () => {
  const renum = (await pending()).find((r: any) => r.kind === 'renumber');
  const r = await autofix.applyProposal(renum.id, adminId);
  assert.ok('ok' in r, JSON.stringify(r));
  assert.equal((r as any).proposal.status, 'applied', JSON.stringify((r as any).proposal.result));
  assert.equal((await seriesRow(S.num)).numbering_pending, null, 'no longer held');
});

test('re-validation: a proposal whose situation moved turns stale, and nothing is done', { skip }, async () => {
  // The saved-twice delete: the earlier copy lost pages since -- the kept copy is no longer complete.
  const twice = (await pending()).find((r: any) => r.kind === 'delete_twice');
  await q(`UPDATE lib_books SET missing_pages = '{2}' WHERE id = $1`, [`b_${S.twice}_5`]);
  const r = await autofix.applyProposal(twice.id, adminId);
  assert.ok('ok' in r);
  assert.equal((r as any).proposal.status, 'stale');
  assert.equal((r as any).proposal.result.why, 'changed');
  assert.equal((await book(`b_${S.twice}_5.1`)).pruned_at, null, 'nothing deleted');
  assert.ok(existsSync(join(DL, `${folderOf('twice')}/Chapter 5.1.cbz`)));
  await q(`UPDATE lib_books SET missing_pages = NULL WHERE id = $1`, [`b_${S.twice}_5`]);

  // A merge whose absorbed copy is gone, and a delete of chapters that no longer qualify.
  const gone = await proposals.propose({ runId: null, check: 'duplicates', kind: 'merge', targets: { from: 's_pr_nowhere', into: S.dupA }, summary: 'x' });
  const r2 = await autofix.applyProposal(gone!.id, adminId);
  assert.equal((r2 as any).proposal.status, 'stale');
  assert.equal((r2 as any).proposal.result.why, 'gone');
  const notOdd = await proposals.propose({ runId: null, check: 'outliers', kind: 'delete_odd', targets: { seriesId: S.odd, bookIds: [`b_${S.odd}_2`] }, summary: 'x' });
  const r3 = await autofix.applyProposal(notOdd!.id, adminId);
  assert.equal((r3 as any).proposal.status, 'stale', 'the impossible number was already fixed');
  assert.equal((await book(`b_${S.odd}_2`)).pruned_at, null, 'chapter 2 untouched');
});

test('dismiss: nothing is done, and the same thing is not proposed again for a while', { skip }, async () => {
  const { app, auth } = await adminApp();
  try {
    const p = await proposals.propose({ runId: null, check: 'outliers', kind: 'delete_odd', targets: { seriesId: S.odd, bookIds: [`b_${S.odd}_3`] }, summary: 'x' });
    assert.ok(p?.fresh);
    const d = await app.inject({ method: 'POST', url: `/api/admin/repair/proposals/${p!.id}/dismiss`, headers: auth, payload: {} });
    assert.equal(d.statusCode, 200, d.body);
    assert.equal(d.json().proposal.status, 'dismissed');
    assert.equal((await book(`b_${S.odd}_3`)).pruned_at, null);
    assert.equal(await proposals.propose({ runId: null, check: 'outliers', kind: 'delete_odd', targets: { seriesId: S.odd, bookIds: [`b_${S.odd}_3`] }, summary: 'x' }), null,
      'not proposed again');
    const again = await app.inject({ method: 'POST', url: `/api/admin/repair/proposals/${p!.id}/approve`, headers: auth, payload: {} });
    assert.equal(again.statusCode, 409, 'a dismissed proposal cannot be approved');
  } finally { await app.close(); }
});

test('a proposal undecided for 14 days turns stale, and the next nightly may propose it again', { skip }, async () => {
  const p = await proposals.propose({ runId: null, check: 'outliers', kind: 'delete_odd', targets: { seriesId: S.odd, bookIds: [`b_${S.odd}_1`] }, summary: 'x' });
  await q(`UPDATE repair_proposals SET created_at = now() - interval '15 days' WHERE id = $1`, [p!.id]);
  const list = await proposals.listProposals('pending');
  assert.ok(!list.some((r) => r.id === p!.id), 'no longer pending');
  const row = await proposals.getProposal(p!.id);
  assert.equal(row?.status, 'stale');
  assert.deepEqual(row?.result, { why: 'expired' });
  const again = await proposals.propose({ runId: null, check: 'outliers', kind: 'delete_odd', targets: { seriesId: S.odd, bookIds: [`b_${S.odd}_1`] }, summary: 'x' });
  assert.ok(again?.fresh && again.id !== p!.id, 'a new row');
  await q(`DELETE FROM repair_proposals WHERE id = $1`, [again!.id]);
});

test('a Fix everything a person starts still acts at once, and proposes nothing', { skip }, async () => {
  await seedSeries('odd2'); for (const n of [1, 2, 3]) await seedBook('odd2', n);
  await seedBook('odd2', 8888);
  const before = (await q(`SELECT count(*)::int AS n FROM repair_proposals`))[0].n;
  pushes.length = 0;
  const started = autofix.startAutofix(adminId, { origin: 'manual' });
  assert.ok('runId' in started);
  await autofix.autofixSettled();
  assert.notEqual((await book(`b_${S.odd2}_8888`)).pruned_at, null, 'deleted by the run itself');
  assert.equal((await q(`SELECT count(*)::int AS n FROM repair_proposals`))[0].n, before, 'no proposal');
  const run = await autofix.autofixRun((started as any).runId);
  assert.ok(!run?.summary?.needsYou.some((n) => n.check === 'proposals'));
  assert.equal(pushes.filter((p) => /waiting for your OK/.test(p.title)).length, 0);
});
