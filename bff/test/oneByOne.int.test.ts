// Short series in a Replace run, and the One by one step's two reads (2026-12-14, lib/shortMatch.ts, lib/oneByOne.ts).
//
// The owner's HentaiFox (EN) Replace ended `too_few` for all 34 of its series: a gallery source lists one chapter per entry,
// and every automatic match needs three numbers to line up. A Replace now searches for a short series all the same and
// moves it only on the sure rule; the rest end `unsure` and wait for a person, one by one.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const DSN = process.env.TEST_DATABASE_URL;
if (DSN) {
  process.env.DATABASE_URL = DSN;
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-16-chars';
  process.env.CONFIG_DIR = process.env.CONFIG_DIR || '/tmp/uchiyomi-test-config';
  process.env.LIBRARY_BACKEND = 'owned';
  process.env.SCAN_CONCURRENCY = '1';
  process.env.UCHIYOMI_PING_URL = '';
  process.env.MAX_FOLLOWED_SOURCES = '2';
}
const skip = DSN ? false : 'set TEST_DATABASE_URL to run';

const LIB = 'lib_ob';
const MAIN = 'ob-main';
const ADMIN = 'ob-admin';
const S = (k: string) => `s_ob_${k}`;
const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, '');

const KATASE = 'Katase Kachou wa Mazo doRei | Chief Katase, the Masochistic Slave';
const FOX = '(C90) Damashiuchi | Foul Play (THE IDOLM@STER CINDERELLA GIRLS) [English] =LWB=';
/** What each fake site carries: title, author and chapter numbers. */
const CATALOGUE: Record<string, Array<{ title: string; author?: string; nums: number[]; id?: string }>> = {
  'ob-a': [
    { title: KATASE, author: 'Katase Minami', nums: [1] },
    { title: 'Love Panic', nums: [1] },
    { title: 'Twice Told Tale Of The Same Name', nums: [1], id: 'one' },
    { title: 'Twice Told Tale Of The Same Name', nums: [1], id: 'two' },
    { title: 'Longer Work Of Many Chapters Here', author: 'Writer', nums: [1, 2, 3, 4] },
    { title: '[LWB Circle] Damashiuchi | Foul Play (THE IDOLM@STER) [English]', author: 'LWB Circle', nums: [1] },
  ],
  // Every language together: its one entry of a name may be another language's original.
  'ob-all': [{ title: KATASE, author: 'Katase Minami', nums: [1] }],
};

function fake(id: string) {
  const hits = (term: string) => {
    const k = norm(term);
    return CATALOGUE[id].filter((c) => norm(c.title).includes(k) || k.includes(norm(c.title)));
  };
  const find = (sid: string) => CATALOGUE[id].find((c) => `${id}|${c.title}|${c.id ?? ''}` === sid);
  return {
    id, name: `Name ${id}`, lang: id === 'ob-all' ? 'all' : 'en', preferredOrder: id === 'ob-all' ? 0 : 1,
    async search(term: string) {
      return hits(term).map((c) => ({ sourceId: `${id}|${c.title}|${c.id ?? ''}`, source: id, title: c.title, coverUrl: `https://${id}.example/${norm(c.title)}.jpg` }));
    },
    async getSeries(sid: string) { const c = find(sid); return c ? { sourceId: sid, source: id, title: c.title, author: c.author } : null; },
    async listChapters(sid: string) { return (find(sid)?.nums ?? []).map((n) => ({ sourceId: `${sid}#${n}`, number: n })); },
    async getPageUrls() { return []; },
  };
}

let q: any, app: any, auth: Record<string, string>, adminId = '';
let fsLib: typeof import('../src/lib/findSources');

/** A series of the down main source, listing `nums` there. */
async function series(key: string, title: string, nums: number[], author: string | null = null) {
  await q(`INSERT INTO lib_series (id, source, title, folder, books_count, library_id, source_id, source_series_id, auto_update, author)
           VALUES ($1,'T!ob',$2,$1,0,$3,$4,$5,true,$6)`, [S(key), title, LIB, MAIN, `${MAIN}|${title}`, author]);
  for (const n of nums) {
    await q(`INSERT INTO series_listing (series_id, number, source_id, chosen) VALUES ($1,$2,$3,$4::jsonb)`,
      [S(key), n, MAIN, JSON.stringify({ sourceId: `c${n}`, number: n, source: MAIN })]);
  }
}

before(async () => {
  if (!DSN) return;
  const { migrate } = await import('../src/lib/migrate');
  ({ q } = (await import('../src/lib/db')) as any);
  await migrate();
  const { registerAdapter } = await import('../src/lib/sources');
  const { siteOffline } = await import('../src/lib/sources/offline');
  registerAdapter({
    id: MAIN, name: 'Main Down', lang: 'en', preferredOrder: 0,
    async search() { throw siteOffline('Main Down is temporarily offline'); },
    async getSeries() { throw siteOffline('Main Down is temporarily offline'); },
    async listChapters() { throw siteOffline('Main Down is temporarily offline'); },
    async getPageUrls() { throw siteOffline('Main Down is temporarily offline'); },
  } as any);
  for (const id of Object.keys(CATALOGUE)) registerAdapter(fake(id) as any);
  fsLib = await import('../src/lib/findSources');
  (await import('../src/lib/healthSummary')).setSummaryRefresh(async () => {}, { everyMs: 1 });
  await q(`INSERT INTO libraries (id, name, path) VALUES ($1,'OB',$1) ON CONFLICT (id) DO NOTHING`, [LIB]);
  await q('DELETE FROM users WHERE username = $1', [ADMIN]);
  adminId = (await q(`INSERT INTO users (username, display_name, password_hash, role, auth_kind) VALUES ($1,$1,'x','admin','password') RETURNING id`, [ADMIN]))[0].id;
  const Fastify = (await import('fastify')).default;
  const jwt = (await import('@fastify/jwt')).default;
  app = Fastify();
  await app.register(jwt, { secret: process.env.JWT_SECRET! });
  await app.register((await import('../src/routes/sources')).default);
  await app.register((await import('../src/routes/admin')).default);
  await app.ready();
  auth = { authorization: `Bearer ${app.jwt.sign({ sub: adminId, role: 'admin' })}` };
});

beforeEach(async () => {
  if (!DSN) return;
  await fsLib.findSettled();
  fsLib.setFindTiming({ paceMs: 0, wallMs: 10_000, quietMs: 20 });
  await q('DELETE FROM lib_series WHERE library_id = $1', [LIB]);
  await q('DELETE FROM source_find_runs');
  await q(`DELETE FROM source_health WHERE source_id LIKE 'ob-%'`);
  (await import('../src/lib/downloadJobs')).clearRuns();
});

after(async () => {
  if (!DSN) return;
  await fsLib?.findSettled();
  fsLib?.setFindTiming();
  (await import('../src/lib/healthSummary')).setSummaryRefresh();
  await app?.close();
  await q('DELETE FROM lib_series WHERE library_id = $1', [LIB]).catch(() => {});
  await q('DELETE FROM libraries WHERE id = $1', [LIB]).catch(() => {});
  await q('DELETE FROM users WHERE username = $1', [ADMIN]).catch(() => {});
  await q('DELETE FROM source_find_runs').catch(() => {});
  await (await import('../src/lib/db')).pool.end().catch(() => {});
});

test('a Replace moves a one-shot on a sure match, and leaves the unsure ones for a person', { skip }, async () => {
  await series('k', KATASE, [1], 'Katase Minami');
  await series('l', 'Love Panic', [1]);
  await series('t', 'Twice Told Tale Of The Same Name', [1], 'Someone');
  await series('w', 'Longer Work Of Many Chapters Here', [1], 'Writer');
  const r = await app.inject({ method: 'POST', url: '/api/admin/sources/find', headers: auth, payload: { sourceId: MAIN, mode: 'replace' } });
  assert.equal(r.statusCode, 202, r.body);
  await fsLib.findSettled();
  const main = async (k: string) => (await q('SELECT source_id, source_series_id FROM lib_series WHERE id = $1', [S(k)]))[0];
  // Reintroduce `too_few` for a Replace's short series: Katase stays on the down source.
  assert.deepEqual(await main('k'), { source_id: 'ob-a', source_series_id: `ob-a|${KATASE}|` }, 'the sure match is its main source now');
  for (const k of ['l', 't', 'w']) assert.equal((await main(k)).source_id, MAIN, `${k} stays where it was`);
  const run = (await app.inject({ method: 'GET', url: '/api/admin/sources/find?adult=1', headers: auth })).json().run;
  const why = Object.fromEntries(run.results.map((x: any) => [x.seriesId, x.promoted ? `moved:${x.promoted.via}` : x.why]));
  assert.deepEqual(why, {
    [S('k')]: 'moved:search',
    // A short, common title with no author to compare; two of one name on the source; a 4-chapter work for a one-shot.
    [S('l')]: 'unsure', [S('t')]: 'unsure', [S('w')]: 'unsure',
  });
});

test('a review-first Replace still moves nothing for a short series', { skip }, async () => {
  await series('k', KATASE, [1], 'Katase Minami');
  const r = await app.inject({ method: 'POST', url: '/api/admin/sources/find', headers: auth, payload: { sourceId: MAIN, mode: 'replace', review: true } });
  assert.equal(r.statusCode, 202, r.body);
  await fsLib.findSettled();
  assert.equal((await q('SELECT source_id FROM lib_series WHERE id = $1', [S('k')]))[0].source_id, MAIN);
});

test('One by one: the queue, and a series\' candidates judged, sure first', { skip }, async () => {
  await series('f', FOX, [1], 'LWB Circle');
  await series('t', 'Twice Told Tale Of The Same Name', [1], 'Someone');
  const qu = await app.inject({ method: 'GET', url: `/api/admin/sources/${MAIN}/one-by-one`, headers: auth });
  assert.equal(qu.statusCode, 200, qu.body);
  const queue = qu.json();
  assert.deepEqual(queue.series.map((s: any) => [s.id, s.chapters, s.latest, s.sourceSeriesId]).sort(),
    [[S('f'), 1, 1, `${MAIN}|${FOX}`], [S('t'), 1, 1, `${MAIN}|Twice Told Tale Of The Same Name`]]);
  assert.ok(queue.targets.some((t: any) => t.id === 'ob-a'));
  assert.ok(!queue.targets.some((t: any) => t.id === MAIN), 'never the source being left');

  // The gallery title is searched with its tags off, and matched by name with the author agreeing.
  const fox = (await app.inject({ method: 'GET', url: `/api/admin/series/${S('f')}/one-by-one?sources=ob-a`, headers: auth })).json();
  assert.equal(fox.candidates[0].sure, true, JSON.stringify(fox.candidates));
  assert.equal(fox.candidates[0].match, 'name');
  assert.deepEqual([fox.candidates[0].chapters, fox.candidates[0].latest], [1, 1]);
  const twice = (await app.inject({ method: 'GET', url: `/api/admin/series/${S('t')}/one-by-one?sources=ob-a`, headers: auth })).json();
  assert.equal(twice.candidates.length, 2);
  assert.ok(twice.candidates.every((c: any) => !c.sure && c.doubt === 'several'));
  // Your own words show what the source says for them, match or not.
  const typed = (await app.inject({ method: 'GET', url: `/api/admin/series/${S('t')}/one-by-one?sources=ob-a&q=Love%20Panic`, headers: auth })).json();
  assert.deepEqual(typed.candidates.map((c: any) => c.title), ['Love Panic']);
  assert.equal((await app.inject({ method: 'GET', url: '/api/admin/series/s_nope/one-by-one?sources=ob-a', headers: auth })).statusCode, 404);
  // A source in every language is never sure, whatever else lines up (rule 6).
  await series('k', KATASE, [1], 'Katase Minami');
  const katase = (await app.inject({ method: 'GET', url: `/api/admin/series/${S('k')}/one-by-one?sources=ob-all,ob-a`, headers: auth })).json();
  assert.deepEqual(katase.candidates.map((c: any) => [c.sourceId, c.sure, c.doubt ?? null]), [['ob-a', true, null], ['ob-all', false, 'language']]);
});
