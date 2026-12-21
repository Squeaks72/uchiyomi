// Sources that only DECLARE themselves NSFW, for series that are not adult (2026-12-21, Tim).
//
// The hunt, the scout, the nightly repair and the one-by-one step used to bar every such source for a clean series, and
// most general aggregators flag themselves (MangaDex, Weeb Central, MangaDot, Atsumaru, Toonily). Now they are asked,
// and what they answer is judged title by title (lib/sourceHunt.ts sweepTitleGate): a title whose own genres name
// nothing adult is taken, one with an adult genre or none to read is not, and a source the admin rated Adult only is
// never asked for a clean series at all.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const DSN = process.env.TEST_DATABASE_URL;
if (DSN) {
  process.env.DATABASE_URL = DSN;
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-16-chars';
  process.env.MAX_FOLLOWED_SOURCES = '2';
  process.env.CONFIG_DIR = process.env.CONFIG_DIR || '/tmp/uchiyomi-test-config';
  process.env.LIBRARY_BACKEND = 'owned';
  process.env.SCAN_CONCURRENCY = '2';
}
const skip = DSN ? false : 'set TEST_DATABASE_URL to run';

const OWN = 'fsw-own', FLAG = 'fsw-flagged', RATED = 'fsw-rated';
const SOURCES = [OWN, FLAG, RATED];
const TITLE = 'Flagged Sweep Tale';
const MAIN = 's_fsw_main';
const searches = new Map<string, number>();
/** What each flagged source's details say the title's genres are (checkedGenres). */
const genresOf = new Map<string, string[]>();
let q: any, huntSource: any, seriesIsAdult: any, sweepAllowedFor: any, sweepTitleGate: any, oneByOneCandidates: any;

const chapters = (source: string) => Array.from({ length: 11 }, (_, i) => ({ sourceId: `${source}-c${i + 1}`, number: i + 1 }));
const source = (id: string, nsfw: boolean) => ({
  id, name: id, lang: 'en', ...(nsfw ? { isNsfw: true } : {}),
  async search() {
    searches.set(id, (searches.get(id) ?? 0) + 1);
    return id === OWN ? [] : [{ sourceId: `${id}-series`, source: id, title: TITLE }];
  },
  async getSeries(sid: string) { return { sourceId: sid, source: id, title: TITLE, genres: genresOf.get(id) ?? [] }; },
  async listChapters() { return chapters(id); },
  async getPageUrls() { return []; },
  async checkedGenres(ids: string[]) {
    const g = genresOf.get(id);
    return new Map(g?.length ? ids.map((x) => [x, g] as const) : []);
  },
});

async function seed(ageRating: number | null = null): Promise<void> {
  await q('DELETE FROM lib_series WHERE id = $1', [MAIN]).catch(() => {});
  await q(`INSERT INTO lib_series (id, source, title, folder, books_count, source_id, source_series_id, age_rating)
           VALUES ($1,'T!fsw',$2,$3,0,$4,$5,$6)`, [MAIN, TITLE, MAIN, OWN, `${OWN}-${MAIN}`, ageRating]);
  for (let n = 1; n <= 10; n++) {
    const chosen = { sourceId: `${OWN}-c${n}`, source: OWN, number: n };
    await q(`INSERT INTO series_listing (series_id, number, source_id, chosen) VALUES ($1,$2,$3,$4::jsonb)`,
      [MAIN, n, OWN, JSON.stringify(chosen)]);
  }
}

const clearRated = async () => {
  await q(`UPDATE server_settings SET adult_sources = '[]'::jsonb, adult_genres = '["smut"]'::jsonb WHERE id = 1`);
  (await import('../src/lib/visibility')).invalidateAdultFilter?.();
};

before(async () => {
  if (!DSN) return;
  const { migrate } = await import('../src/lib/migrate');
  ({ q } = await import('../src/lib/db'));
  const sources = await import('../src/lib/sources');
  await migrate();
  sources.registerAdapter(source(OWN, false) as any);
  sources.registerAdapter(source(FLAG, true) as any);
  sources.registerAdapter(source(RATED, false) as any);
  ({ huntSource, seriesIsAdult, sweepAllowedFor, sweepTitleGate } = await import('../src/lib/sourceHunt'));
  ({ oneByOneCandidates } = await import('../src/lib/oneByOne'));
});

beforeEach(async () => {
  if (!DSN) return;
  searches.clear(); genresOf.clear();
  await q('UPDATE server_settings SET auto_follow_on_failure = true WHERE id = 1');
  await q('DELETE FROM lib_series WHERE id = $1', [MAIN]).catch(() => {});
  await q('DELETE FROM source_health WHERE source_id = ANY($1::text[])', [SOURCES]).catch(() => {});
  await q('DELETE FROM scout_verdicts WHERE series_id = $1', [MAIN]).catch(() => {});
  await q(`UPDATE server_settings SET adult_sources = $1::jsonb, adult_genres = '["smut"]'::jsonb WHERE id = 1`, [JSON.stringify([RATED])]);
  (await import('../src/lib/visibility')).invalidateAdultFilter?.();
});

after(async () => {
  if (!DSN) return;
  await q('DELETE FROM lib_series WHERE id = $1', [MAIN]).catch(() => {});
  await q('DELETE FROM source_health WHERE source_id = ANY($1::text[])', [SOURCES]).catch(() => {});
  await clearRated().catch(() => {});
});

test('a flagged source is searched for a clean series, and its safe title followed', { skip }, async () => {
  await seed();
  const rule = await sweepAllowedFor(await seriesIsAdult(MAIN));
  assert.equal(rule(FLAG), true, 'a source that only flags itself NSFW may be reached for a clean series');
  assert.equal(rule(RATED), false, 'a source the admin rated Adult only may not');
  genresOf.set(FLAG, ['Action', 'Fantasy']);
  const found = await huntSource(MAIN, 11, { allowed: rule, budget: { left: 5 } });
  assert.equal(found.why, 'followed');
  assert.equal(found.chapter?.source, FLAG);
  assert.equal(searches.get(RATED) ?? 0, 0, 'the Adult only source was never searched');
});

test('an adult-genred title on a flagged source is not followed onto a clean series', { skip }, async () => {
  await seed();
  genresOf.set(FLAG, ['Romance', 'Smut']);
  const found = await huntSource(MAIN, 11, { allowed: await sweepAllowedFor(false), budget: { left: 5 } });
  assert.equal(found.why, 'no_candidate');
  assert.equal(searches.get(FLAG), 1, 'it was asked');
  assert.equal((await q('SELECT 1 FROM series_sources WHERE series_id = $1', [MAIN])).length, 0, 'nothing was followed');
});

test('a flagged title whose genres cannot be read is not taken for a clean series', { skip }, async () => {
  const gate = await sweepTitleGate(false);
  assert.equal(await gate(FLAG, { sourceId: `${FLAG}-series`, source: FLAG, title: TITLE }), false);
  genresOf.set(FLAG, ['Comedy']);
  assert.equal(await gate(FLAG, { sourceId: `${FLAG}-series`, source: FLAG, title: TITLE }), true);
  assert.equal(await gate(RATED, { sourceId: `${RATED}-series`, source: RATED, title: TITLE, genres: ['Comedy'] }), false,
    'never a title from an Adult only source');
  assert.equal(await gate(OWN, { sourceId: `${OWN}-x`, source: OWN, title: TITLE }), true, 'an unflagged source passes as before');
  // An adult series keeps its rules: everything passes.
  const adultGate = await sweepTitleGate(true);
  assert.equal(await adultGate(RATED, { sourceId: `${RATED}-series`, source: RATED, title: TITLE }), true);
});

test('an adult series may still follow the Adult only source', { skip }, async () => {
  await seed(18);
  const rule = await sweepAllowedFor(await seriesIsAdult(MAIN));
  assert.equal(rule(RATED), true);
  const found = await huntSource(MAIN, 11, { allowed: rule, budget: { left: 5 } });
  assert.equal(found.why, 'followed');
});

test('one by one offers a clean series only the safe titles of a flagged source', { skip }, async () => {
  await seed();
  const ctx = { userId: null, role: 'admin', maxAgeRating: null, hideAdultLibraries: false, adultGenres: [], adultSources: [] };
  genresOf.set(FLAG, ['Smut']);
  genresOf.set(RATED, ['Action']);
  let got = await oneByOneCandidates(MAIN, [FLAG, RATED], ctx);
  assert.deepEqual(got.candidates.map((c: any) => c.sourceId), [], 'the adult-genred title and the Adult only source are not offered');
  genresOf.set(FLAG, ['Action']);
  got = await oneByOneCandidates(MAIN, [FLAG, RATED], ctx);
  assert.deepEqual(got.candidates.map((c: any) => c.sourceId), [FLAG]);
});
