// Filing series by kind, and 18+ never in an all-ages library (Tim, 2026-12-12; lib/libraryKind.ts, lib/libraryFiling.ts).
//
//  1. "18+" is the explicit half of the adult genres: Mature and Ecchi alone do not make Berserk 18+, Hentai/Adult/Smut and an
//     explicit tag from the admin's list do, as do an erotica/pornographic rating, an adult source and an 18 age rating.
//  2. An add that NAMES an all-ages library is refused for an 18+ title; one that names none goes to the 18+ library.
//  3. Moving an 18+ series into an all-ages library is refused; a library holding one cannot drop its rating below 18.
//  4. The re-file: an unpinned series whose trusted type is known moves to the library for its kind; a pinned one stays; an 18+
//     one leaves an all-ages library even when pinned; a page-shape guess or a "Comic" genre is not trusted.
//
// The pure tests always run; the rest skip unless TEST_DATABASE_URL is set.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

const DSN = process.env.TEST_DATABASE_URL;
if (DSN) {
  process.env.DATABASE_URL = DSN;
  process.env.LIBRARY_BACKEND = 'owned';
  process.env.CONFIG_DIR = process.env.CONFIG_DIR || '/tmp/uchiyomi-test-config';
} else {
  process.env.DATABASE_URL ||= 'postgres://unused:unused@127.0.0.1:1/unused';
}
process.env.JWT_SECRET ||= 'test-secret-at-least-16-chars';
const skip = DSN ? false : 'set TEST_DATABASE_URL to run';

const ADULT_LIST = ['hentai', 'adult', 'smut', 'ecchi', 'mature', 'ahegao'];

test('18+ is explicit: Mature and Ecchi alone are not, explicit genres, ratings and sources are', async () => {
  const { isExplicitSeries, explicitGenreSet } = await import('../src/lib/libraryKind');
  const set = explicitGenreSet(ADULT_LIST);
  assert.ok(set.has('ahegao') && set.has('erotica') && !set.has('mature') && !set.has('ecchi'));
  assert.equal(isExplicitSeries({ genres: ['Action', 'Mature', 'Seinen'] }, ADULT_LIST), false, 'Berserk');
  assert.equal(isExplicitSeries({ genres: ['Comedy', 'Ecchi'] }, ADULT_LIST), false, 'Dandadan');
  assert.equal(isExplicitSeries({ genres: ['Ecchi', 'Adult'] }, ADULT_LIST), true);
  assert.equal(isExplicitSeries({ genres: ['Ahegao'] }, ADULT_LIST), true, "an explicit tag from the admin's list");
  assert.equal(isExplicitSeries({ genres: [], contentRating: 'pornographic' }, ADULT_LIST), true);
  assert.equal(isExplicitSeries({ genres: ['Pornographic'] }, ADULT_LIST), true, 'a rating tag');
  assert.equal(isExplicitSeries({ genres: [], ageRating: 18 }, ADULT_LIST), true);
  assert.equal(isExplicitSeries({ genres: [], sourceAdult: true }, ADULT_LIST), true);
  // 2026-12-14: Simply Hentai's "Metamorphosis Uncensored" (genres forbidden content, tankoubon, Uncensored) went to manga.
  const meta = { genres: ['forbidden content', 'tankoubon', 'Uncensored'] };
  assert.equal(isExplicitSeries(meta, ADULT_LIST), false, 'its genres alone say nothing');
  assert.equal(isExplicitSeries({ ...meta, sourceName: 'Simply Hentai (EN)' }, ADULT_LIST), true, 'a hentai site by its name');
  assert.equal(isExplicitSeries({ ...meta, title: 'Metamorphosis Uncensored' }, ADULT_LIST), true, 'an explicit title word');
  for (const name of ['HentaiFox (EN)', '18 Porn Comic (EN)', 'Doujin.io - J18 (EN)', 'Manhwa18.cc (EN)', 'MyAdultComics (EN)', 'LustToon (EN)']) {
    assert.equal(isExplicitSeries({ genres: [], sourceName: name }, ADULT_LIST), true, name);
  }
  // General aggregators flag themselves NSFW too: their names say nothing, and an ordinary title is not 18+.
  for (const name of ['MangaDex (EN)', 'Weeb Central (EN)', 'Comix (EN)', 'Atsumaru (EN)', 'Toonily (EN)', 'Omega Scans (EN)']) {
    assert.equal(isExplicitSeries({ genres: ['Action'], sourceName: name, title: 'Adulthood Is Hard' }, ADULT_LIST), false, name);
  }
});

test('kinds by type: manhwa/manhua/webtoon are webtoon kinds, comics their own, unknown says nothing', async () => {
  const { kindForType } = await import('../src/lib/libraryKind');
  assert.deepEqual(['manga', 'manhwa', 'manhua', 'webtoon', 'comic', 'unknown', null].map((t) => kindForType(t as any, false)),
    ['manga', 'webtoon', 'webtoon', 'webtoon', 'comic', null, null]);
  assert.deepEqual(['manga', 'manhwa', 'comic'].map((t) => kindForType(t as any, true)), ['manga_adult', 'webtoon_adult', 'manga_adult']);
});

test('the re-file decision', async () => {
  const { refileKind } = await import('../src/lib/libraryFiling');
  const f = (o: any) => ({ id: 's', title: 't', libraryId: 'l', libraryKind: 'manga', libraryAge: null, pinned: false, type: null, typeFrom: null,
    typeOverride: null, ageRating: null, ageOverride: null, genres: [], sourceId: 'src', ...o });
  assert.deepEqual(refileKind(f({ type: 'manhwa', typeFrom: 'genre' }), ADULT_LIST, []), { kind: 'webtoon', why: 'type' });
  assert.equal(refileKind(f({ type: 'manhwa', typeFrom: 'genre', pinned: true }), ADULT_LIST, []), null, 'pinned stays');
  assert.equal(refileKind(f({ type: 'webtoon', typeFrom: 'webtoon' }), ADULT_LIST, []), null, 'page shape alone is not trusted');
  assert.equal(refileKind(f({ type: 'comic', typeFrom: 'genre' }), ADULT_LIST, []), null, 'a Comic genre is not trusted');
  assert.deepEqual(refileKind(f({ type: 'comic', typeFrom: 'genre', sourceId: 'comics', libraryKind: 'ignore' }), ADULT_LIST, []), { kind: 'comic', why: 'type' });
  assert.deepEqual(refileKind(f({ typeOverride: 'manhua' }), ADULT_LIST, []), { kind: 'webtoon', why: 'type' }, "the admin's type");
  assert.deepEqual(refileKind(f({ genres: ['Hentai'], pinned: true }), ADULT_LIST, []), { kind: 'manga_adult', why: 'adult' }, '18+ beats a pin');
  assert.equal(refileKind(f({ genres: ['Adult'], ageOverride: 0, type: 'manga', typeFrom: 'genre' }), ADULT_LIST, []), null, 'Content rating All ages beats an Adult tag');
  assert.deepEqual(refileKind(f({ genres: ['Action'], ageOverride: 18, pinned: true }), ADULT_LIST, []), { kind: 'manga_adult', why: 'adult' }, 'Content rating 18+');
  assert.deepEqual(refileKind(f({ genres: ['Adult'], ageOverride: 0, libraryKind: 'manga_adult', libraryAge: 18 }), ADULT_LIST, []), { kind: 'manga', why: 'rating' }, 'All ages leaves hentai');
  assert.equal(refileKind(f({ genres: ['Adult'], ageOverride: 0, libraryKind: 'genre', libraryAge: 18 }), ADULT_LIST, []), null, 'but not a genre library');
  assert.equal(refileKind(f({ genres: ['Mature'], type: 'manga', typeFrom: 'anilist' }), ADULT_LIST, []), null, 'Berserk stays in manga');
  // A series in an 18+ library stays 18+ on a type alone: to the other adult kind, never out to an all-ages one.
  assert.deepEqual(refileKind(f({ libraryKind: 'manga_adult', libraryAge: 18, type: 'manhwa', typeFrom: 'genre' }), ADULT_LIST, []), { kind: 'webtoon_adult', why: 'type' });
  assert.equal(refileKind(f({ libraryKind: 'genre', type: 'manhwa', typeFrom: 'genre' }), ADULT_LIST, []), null, 'genre libraries are chosen on purpose');
  assert.equal(refileKind(f({ libraryKind: null, type: 'manhwa', typeFrom: 'genre' }), ADULT_LIST, []), null, '"Any" libraries too');
  // A hentai site's series, or an explicit title, leaves manga; a manhwa from one goes to the pornhwa kind.
  assert.deepEqual(refileKind(f({ sourceName: 'Simply Hentai (EN)', genres: ['Uncensored'] }), ADULT_LIST, []), { kind: 'manga_adult', why: 'adult' });
  assert.deepEqual(refileKind(f({ title: 'Metamorphosis Uncensored' }), ADULT_LIST, []), { kind: 'manga_adult', why: 'adult' });
  assert.deepEqual(refileKind(f({ sourceName: 'Manhwa18.cc (EN)', type: 'manhwa', typeFrom: 'genre' }), ADULT_LIST, []), { kind: 'webtoon_adult', why: 'adult' });
  assert.deepEqual(refileKind(f({ autoGenres: ['Hentai'] }), ADULT_LIST, []), { kind: 'manga_adult', why: 'adult' }, "AniList's genres");
  assert.equal(refileKind(f({ sourceName: 'MangaDex (EN)', genres: ['Action'] }), ADULT_LIST, []), null, 'an NSFW-flagged aggregator alone is not 18+');
  assert.equal(refileKind(f({ sourceName: 'Simply Hentai (EN)', ageOverride: 0 }), ADULT_LIST, []), null, 'Content rating All ages beats the source');
});

// ---------------------------------------------------------------------------------------------------------------------------

test('off an Adult only main: the hand switch files the series as all ages only when nothing else says 18+ (2026-12-22, JoJo)', async () => {
  const { offAdultSourceKind } = await import('../src/lib/libraryFiling');
  const ADULT = ['sw:simply'];
  const f = (o: any) => ({ id: 's', title: "JoJo's Bizarre Adventure - Part 1: Phantom Blood", libraryId: 'l', libraryKind: 'manga_adult', libraryAge: 18,
    pinned: true, type: 'manga', typeFrom: 'source', typeOverride: null, ageRating: null, ageOverride: null, genres: [], sourceId: 'mangadex', ...o });
  assert.equal(offAdultSourceKind(f({}), 'sw:simply', ADULT_LIST, ADULT), 'manga', 'JoJo: off Simply Hentai onto MangaDex, pinned or not');
  assert.equal(offAdultSourceKind(f({ libraryKind: 'webtoon_adult', type: 'manhwa', typeFrom: 'genre' }), 'sw:simply', ADULT_LIST, ADULT), 'webtoon');
  assert.equal(offAdultSourceKind(f({ libraryKind: 'webtoon_adult', type: null }), 'sw:simply', ADULT_LIST, ADULT), 'webtoon', 'no trusted type: the twin of its library');
  assert.equal(offAdultSourceKind(f({}), 'sw:flagged', ADULT_LIST, ADULT), null, 'the old main was not Adult only: its 18+ filing was not the source’s doing');
  assert.equal(offAdultSourceKind(f({}), null, ADULT_LIST, ADULT), null, 'no old main');
  assert.equal(offAdultSourceKind(f({ sourceId: 'SW:SIMPLY' }), 'sw:simply', ADULT_LIST, ADULT), null, 'the new main is Adult only too');
  assert.equal(offAdultSourceKind(f({ genres: ['Hentai'] }), 'sw:simply', ADULT_LIST, ADULT), null, 'its own genres say 18+');
  assert.equal(offAdultSourceKind(f({ autoGenres: ['Smut'] }), 'sw:simply', ADULT_LIST, ADULT), null, 'genres from elsewhere say 18+');
  assert.equal(offAdultSourceKind(f({ title: 'Metamorphosis Uncensored' }), 'sw:simply', ADULT_LIST, ADULT), null, 'an explicit title word');
  assert.equal(offAdultSourceKind(f({ ageRating: 18 }), 'sw:simply', ADULT_LIST, ADULT), null, 'an 18 age rating');
  assert.equal(offAdultSourceKind(f({ ageOverride: 18 }), 'sw:simply', ADULT_LIST, ADULT), null, "the admin's Content rating 18+");
  assert.equal(offAdultSourceKind(f({ sourceName: 'HentaiFox (EN)' }), 'sw:simply', ADULT_LIST, ADULT), null, 'a hentai site by its name');
  assert.equal(offAdultSourceKind(f({ libraryKind: 'genre' }), 'sw:simply', ADULT_LIST, ADULT), null, 'a genre library is chosen on purpose');
  assert.equal(offAdultSourceKind(f({ libraryKind: 'manga', libraryAge: null }), 'sw:simply', ADULT_LIST, ADULT), null, 'already all ages');
});

const SRC = 'filing-src';
const HSRC = 'filing-hentai';
const PSRC = 'filing-plain';
const DSRC = 'filing-dex';
const LIBS = { manga: 'tlib_manga', webtoon: 'tlib_webtoon', adult: 'tlib_adult' };
let q: any; let one: any;

before(async () => {
  if (!DSN) return;
  const { migrate } = await import('../src/lib/migrate');
  ({ q, one } = (await import('../src/lib/db')) as any);
  await migrate();
  await q(`UPDATE server_settings SET adult_genres = $1::jsonb WHERE id = 1`, [JSON.stringify(ADULT_LIST)]);
  for (const [kind, id, age] of [['manga', LIBS.manga, null], ['webtoon', LIBS.webtoon, null], ['manga_adult', LIBS.adult, 18]] as const) {
    await q(`INSERT INTO libraries (id, name, path, age_rating, kind, sort_order) VALUES ($1, $1, $1, $2, $3, 50) ON CONFLICT (id) DO NOTHING`, [id, age, kind]);
    await q(`INSERT INTO library_paths (library_id, path) VALUES ($1, $1) ON CONFLICT DO NOTHING`, [id]).catch(() => {});
  }
  const { registerAdapter } = await import('../src/lib/sources');
  registerAdapter({
    id: SRC, name: 'Filing Source',
    async search() { return []; },
    async getSeries(sid: string) {
      return sid === 'x' ? { sourceId: sid, source: SRC, title: 'Explicit Title', genres: ['Hentai'] }
        : { sourceId: sid, source: SRC, title: 'Plain Title', genres: ['Action', 'Mature'] };
    },
    async listChapters() { return [{ number: 1, title: 'Chapter 1', sourceId: 'c1', pages: 1 }]; },
    async getPageUrls() { return ['https://example.invalid/p1.png']; },
    async latest() { return []; },
  } as any);
  // A hentai site whose titles carry no explicit genre (Simply Hentai, 2026-12-14).
  registerAdapter({
    id: HSRC, name: 'Simply Hentai (EN)',
    async search() { return []; },
    async getSeries(sid: string) {
      return sid === 'meta' ? { sourceId: sid, source: HSRC, title: 'Metamorphosis', genres: ['forbidden content', 'tankoubon'] }
        : { sourceId: sid, source: HSRC, title: `Gallery ${sid}`, genres: ['Uncensored'] };
    },
    async listChapters() { return [{ number: 1, title: 'Chapter 1', sourceId: 'c1', pages: 1 }]; },
    async getPageUrls() { return ['https://example.invalid/p1.png']; },
    async latest() { return []; },
  } as any);
  registerAdapter({
    id: PSRC, name: 'Plain Aggregator',
    async search() { return []; },
    async getSeries(sid: string) { return { sourceId: sid, source: PSRC, title: 'Metamorphosis Uncensored', genres: ['Drama'] }; },
    async listChapters() { return [{ number: 1, title: 'Chapter 1', sourceId: 'c1', pages: 1 }]; },
    async getPageUrls() { return ['https://example.invalid/p1.png']; },
    async latest() { return []; },
  } as any);
  registerAdapter({
    id: DSRC, name: 'Dex-like (EN)',
    async search() { return []; },
    async getSeries(sid: string) { return { sourceId: sid, source: DSRC, title: sid, genres: ['Action'] }; },
    async listChapters() { return [{ number: 1, title: 'Chapter 1', sourceId: 'c1', pages: 1 }]; },
    async getPageUrls() { return ['https://example.invalid/p1.png']; },
    async latest() { return []; },
  } as any);
});

after(async () => {
  if (!DSN) return;
  await q(`DELETE FROM lib_series WHERE library_id = ANY($1)`, [Object.values(LIBS)]).catch(() => {});
  await q(`DELETE FROM libraries WHERE id = ANY($1)`, [Object.values(LIBS)]).catch(() => {});
});

const scopeOf = (id: string) => ({ key: `shared:${id}`, libraryId: id, ownerUserId: null, visibility: 'shared' as const, folderPrefix: id });

test('an 18+ title is never filed in an all-ages library: named is refused, unnamed goes to the 18+ library', { skip }, async () => {
  const { addSeriesFromSource } = (await import('../src/routes/sources')) as any;
  const named = await addSeriesFromSource({ source: SRC, sourceId: 'x', chapterFrom: 'none', scope: scopeOf(LIBS.manga) });
  assert.deepEqual([named.ok, named.status, named.error], [false, 409, 'adult_library']);
  assert.match(named.message, /18\+/);
  assert.equal(await one(`SELECT 1 FROM lib_series WHERE source_id = $1 AND library_id = $2`, [SRC, LIBS.manga]), null, 'nothing written');

  const unnamed = await addSeriesFromSource({ source: SRC, sourceId: 'x', chapterFrom: 'none' });
  assert.equal(unnamed.ok, true, JSON.stringify(unnamed));
  const row = await one(`SELECT library_id, library_pinned FROM lib_series WHERE source_id = $1 AND source_series_id = 'x'`, [SRC]);
  assert.equal(row.library_id, LIBS.adult);

  // A Mature-only title is all-ages: named into manga, it lands there and is pinned (the admin chose it).
  const plain = await addSeriesFromSource({ source: SRC, sourceId: 'p', chapterFrom: 'none', scope: scopeOf(LIBS.manga) });
  assert.equal(plain.ok, true, JSON.stringify(plain));
  const p = await one(`SELECT library_id, library_pinned FROM lib_series WHERE source_id = $1 AND source_series_id = 'p'`, [SRC]);
  assert.deepEqual([p.library_id, p.library_pinned], [LIBS.manga, true]);
});

test('a hentai site or an explicit title files an Automatic add as 18+; naming an all-ages library is still refused', { skip }, async () => {
  const { addSeriesFromSource } = (await import('../src/routes/sources')) as any;
  const auto = await addSeriesFromSource({ source: HSRC, sourceId: 'meta', chapterFrom: 'none' });
  assert.equal(auto.ok, true, JSON.stringify(auto));
  const row = await one(`SELECT library_id, library_pinned FROM lib_series WHERE source_id = $1 AND source_series_id = 'meta'`, [HSRC]);
  assert.deepEqual([row.library_id, row.library_pinned], [LIBS.adult, false], 'by the source name, though no genre says so');

  const titled = await addSeriesFromSource({ source: PSRC, sourceId: 't1', chapterFrom: 'none' });
  assert.equal(titled.ok, true, JSON.stringify(titled));
  assert.equal((await one(`SELECT library_id FROM lib_series WHERE source_id = $1`, [PSRC])).library_id, LIBS.adult, 'by the title word');

  const named = await addSeriesFromSource({ source: HSRC, sourceId: 'g2', chapterFrom: 'none', scope: scopeOf(LIBS.manga) });
  assert.deepEqual([named.ok, named.status, named.error], [false, 409, 'adult_library'], 'an explicit pick of an all-ages library');
  const pick = await addSeriesFromSource({ source: HSRC, sourceId: 'g3', chapterFrom: 'none', scope: scopeOf(LIBS.adult) });
  assert.equal(pick.ok, true, JSON.stringify(pick));
  assert.deepEqual(Object.values(await one(`SELECT library_id, library_pinned FROM lib_series WHERE source_id = $1 AND source_series_id = 'g3'`, [HSRC])),
    [LIBS.adult, true], 'a picked 18+ library is kept and pinned');
});

test('moving an 18+ series into an all-ages library is refused, and its library cannot drop below 18', { skip }, async () => {
  const { fileSeriesInLibrary, filingLibrary } = await import('../src/lib/libraryMove');
  const { adultSeriesIn } = await import('../src/lib/libraryFiling');
  const row = await one(`SELECT id, folder, library_id, is_private, owner_user_id, work_id, deleted_at, merged_into FROM lib_series WHERE source_id = $1 AND source_series_id = 'x'`, [SRC]);
  const out = await fileSeriesInLibrary(row, await filingLibrary(LIBS.manga), 'nobody', () => ({ release() {} }));
  assert.equal(out.ok, false);
  assert.equal((out as any).code, 'adult_library');
  assert.ok((await adultSeriesIn(LIBS.adult)).map((s) => s.title).includes('Explicit Title'));
  assert.deepEqual(await adultSeriesIn(LIBS.manga), []);
});

test('the re-file moves unpinned series to their kind, leaves pinned ones, and always takes 18+ out of all-ages', { skip }, async () => {
  const { refileSeries } = await import('../src/lib/libraryFiling');
  const mk = async (id: string, lib: string, o: { type?: string; from?: string; pinned?: boolean; genres?: string[] }) => {
    await q(`INSERT INTO lib_series (id, source, title, folder, books_count, library_id, scanned_at, series_type, series_type_from, library_pinned, genres)
             VALUES ($1, 'test', $1, $2, 0, $3, now(), $4, $5, $6, $7)`, [id, `${lib}/${id}`, lib, o.type ?? null, o.from ?? null, !!o.pinned, o.genres ?? []]);
  };
  await mk('rf_lucia', LIBS.manga, { type: 'manhwa', from: 'genre' });
  await mk('rf_pinned', LIBS.manga, { type: 'manhwa', from: 'genre', pinned: true });
  await mk('rf_shape', LIBS.manga, { type: 'webtoon', from: 'webtoon' });
  await mk('rf_senpai', LIBS.webtoon, { type: 'manga', from: 'anilist' });
  await mk('rf_berserk', LIBS.manga, { type: 'manga', from: 'anilist', genres: ['Mature'] });
  await mk('rf_hidden', LIBS.manga, { pinned: true, genres: ['Smut'] });
  await q(`INSERT INTO suwayomi_sources (source_id, name, lang, nsfw) VALUES ('9001', 'Simply Hentai (EN)', 'en', true), ('9002', 'MangaDex (EN)', 'en', true)
           ON CONFLICT (source_id) DO UPDATE SET name = EXCLUDED.name`);
  await mk('rf_simply', LIBS.manga, {});
  await mk('rf_dex', LIBS.manga, { genres: ['Action'] });
  await q(`UPDATE lib_series SET source_id = 'sw:9001' WHERE id = 'rf_simply'`);
  await q(`UPDATE lib_series SET source_id = 'sw:9002' WHERE id = 'rf_dex'`);
  await mk('rf_anilist', LIBS.manga, {});
  await q(`INSERT INTO series_auto_details (series_id, genres, genres_from) VALUES ('rf_anilist', '{Hentai}', 'anilist')`);
  const ids = ['rf_lucia', 'rf_pinned', 'rf_shape', 'rf_senpai', 'rf_berserk', 'rf_hidden', 'rf_simply', 'rf_dex', 'rf_anilist'];

  const dry = await refileSeries({ ids, dryRun: true });
  assert.deepEqual(dry.moved.map((m) => m.id).sort(), ['rf_anilist', 'rf_hidden', 'rf_lucia', 'rf_senpai', 'rf_simply']);
  assert.equal((await one(`SELECT library_id FROM lib_series WHERE id = 'rf_lucia'`)).library_id, LIBS.manga, 'a dry run moves nothing');

  await refileSeries({ ids });
  const where = Object.fromEntries((await q(`SELECT id, library_id FROM lib_series WHERE id = ANY($1)`, [ids])).map((r: any) => [r.id, r.library_id]));
  assert.deepEqual(where, {
    rf_lucia: LIBS.webtoon, rf_pinned: LIBS.manga, rf_shape: LIBS.manga, rf_senpai: LIBS.manga, rf_berserk: LIBS.manga, rf_hidden: LIBS.adult,
    rf_simply: LIBS.adult, rf_dex: LIBS.manga, rf_anilist: LIBS.adult,
  });
});

test('a hand switch off an Adult only main files the series as all ages; a machine switch, an 18+ series and Undo do not', { skip }, async () => {
  const { switchMainSource } = await import('../src/lib/mainSource');
  const { undoEntry } = await import('../src/lib/repairJournal');
  const { SYSTEM_CTX, invalidateAdultFilter } = await import('../src/lib/visibility');
  await q(`UPDATE server_settings SET adult_sources = $1::jsonb WHERE id = 1`, [JSON.stringify([HSRC])]);
  invalidateAdultFilter();
  try {
    const mk = async (id: string, genres: string[] = []) => {
      await q(`INSERT INTO lib_series (id, source, title, folder, books_count, library_id, scanned_at, library_pinned, genres, source_id, source_series_id, series_type, series_type_from)
               VALUES ($1, 'test', $1, $2, 0, $3, now(), true, $4, $5, 'g', 'manga', 'source')`, [id, `hentai/${id}`, LIBS.adult, genres, HSRC]);
      await q(`INSERT INTO series_sources (series_id, source_id, source_series_id, title) VALUES ($1, $2, $1, $1)`, [id, DSRC]);
    };
    await mk('oa_jojo'); await mk('oa_replace'); await mk('oa_doujin', ['Hentai']);
    const lib = async (id: string) => (await one(`SELECT library_id FROM lib_series WHERE id = $1`, [id])).library_id;

    const jojo = await switchMainSource('oa_jojo', DSRC, { old: 'drop', ctx: SYSTEM_CTX, userId: null, via: 'manual' });
    assert.equal('ok' in jojo && jojo.ok, true, JSON.stringify(jojo));
    assert.equal(await lib('oa_jojo'), LIBS.manga, 'JoJo leaves hentai for manga');
    const audit = await one(`SELECT detail FROM audit_log WHERE event = 'series.refile' AND detail->'moves'->0->>'id' = 'oa_jojo' ORDER BY at DESC LIMIT 1`);
    assert.deepEqual([audit.detail.moves[0].why, audit.detail.moves[0].from, audit.detail.moves[0].oldMain], ['source', LIBS.adult, HSRC]);

    await switchMainSource('oa_replace', DSRC, { old: 'drop', ctx: SYSTEM_CTX, userId: null, via: 'replace' });
    assert.equal(await lib('oa_replace'), LIBS.adult, "a Replace run's title match never takes a series out of 18+");
    await switchMainSource('oa_doujin', DSRC, { old: 'drop', ctx: SYSTEM_CTX, userId: null, via: 'manual' });
    assert.equal(await lib('oa_doujin'), LIBS.adult, 'its own genres still say 18+');

    // Undo of the hand switch (lib/handUndo.ts journals Make main): back on Simply Hentai, back in hentai at once.
    const out = await undoEntry({ kind: 'switch', undo: { seriesId: 'oa_jojo', from: HSRC, fromRef: 'g', to: DSRC, toRef: 'oa_jojo' } } as any, null);
    assert.equal('ok' in out && out.ok, true, JSON.stringify(out));
    assert.equal(await lib('oa_jojo'), LIBS.adult, 'Undo files it as 18+ again');
  } finally {
    await q(`UPDATE server_settings SET adult_sources = '[]'::jsonb WHERE id = 1`);
    invalidateAdultFilter();
  }
});
