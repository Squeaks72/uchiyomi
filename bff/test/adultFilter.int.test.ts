// What the 18+ switch hides besides 18+ libraries: admin-named sources (and, in Discover, genres).
//
// adultLibrary.int.test.ts is the sweep that proves the switch reaches every listing; this file proves the
// lists behind Admin → Settings → 18+ filter feed that same switch, and nothing more:
//   - a series already IN the library is judged by its library's rating alone: a genre on
//     `server_settings.adult_genres`, or a rating on the series itself, takes nothing off a library listing.
//     Genres only judge Discover results, which have no library to be judged by;
//   - a source on `adult_sources` leaves the source list and the cross-source fan-out exactly as a
//     self-declared NSFW source does, and is not asked at all;
//   - the genre list is read in SQL from its column (browsable() cannot bind), so a hostile value stored
//     straight into the column, past the PATCH route, must neither break a listing nor change its answer,
//     and a legitimate name with an apostrophe must still match.
//
// Skipped automatically unless TEST_DATABASE_URL is set.
import test from 'node:test';
import assert from 'node:assert/strict';

const DSN = process.env.TEST_DATABASE_URL;
if (DSN) {
  process.env.DATABASE_URL = DSN;
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-16-chars';
  process.env.CONFIG_DIR = process.env.CONFIG_DIR || '/tmp/uchiyomi-test-config';
  process.env.LIBRARY_BACKEND = 'owned';
}
const skip = DSN ? false : 'set TEST_DATABASE_URL to run';

const LIB = 'lib_af_clean';
const LIB18 = 'lib_af_adult';
const TAGGED = 's_af_tagged';
const EXEMPT = 's_af_exempt';
const RETAGGED = 's_af_retagged';
const QUOTED = 's_af_quoted';
const PLAIN = 's_af_plain';
const SERIES = [TAGGED, EXEMPT, RETAGGED, QUOTED, PLAIN];
const TITLE = (id: string) => `Zzz AF ${id}`;
const ADMIN = 'af-admin';
const MEMBER = 'af-member';
const CAPPED = 'af-capped';
const NAMED_SRC = 'af-src-named';
const CLEAN_SRC = 'af-src-clean';
/** A site whose search results name genres (v0.55.4): one carries a genre on the list, spelt as another site spells it. */
const GENRE_SRC = 'af-src-genre';

const asked: Record<string, number> = { [NAMED_SRC]: 0, [CLEAN_SRC]: 0 };
function fakeSource(id: string, name: string) {
  return {
    id, name,
    async search(term: string) { asked[id]++; return [{ sourceId: `${id}-1`, source: id, title: `${term} ${id}` }]; },
    async getSeries(sid: string) { return { sourceId: sid, source: id, title: name }; },
    async listChapters() { return []; },
    async getPageUrls() { return []; },
    async latest() { return []; },
    async popular() { return []; },
  };
}

test('the 18+ filter hides named genres and sources, and nothing else', { skip }, async (t) => {
  const { migrate } = await import('../src/lib/migrate');
  const { q } = await import('../src/lib/db');
  const { invalidateAdultFilter, applyAdultHiding } = await import('../src/lib/visibility');
  const Fastify = (await import('fastify')).default;
  const jwt = (await import('@fastify/jwt')).default;
  const { registerAdapter } = await import('../src/lib/sources');
  await migrate();
  registerAdapter(fakeSource(NAMED_SRC, 'Zzz Named Source') as any);
  registerAdapter(fakeSource(CLEAN_SRC, 'Zzz Clean Source') as any);
  registerAdapter({
    ...fakeSource(GENRE_SRC, 'Zzz Genre Source'),
    async search(term: string) {
      return [
        { sourceId: `${GENRE_SRC}-1`, source: GENRE_SRC, title: `${term} tagged`, genres: ['Action', 'zzzaf SPICY  '] },
        { sourceId: `${GENRE_SRC}-2`, source: GENRE_SRC, title: `${term} clean`, genres: ['Action'] },
      ];
    },
  } as any);

  const cleanup = async () => {
    await q('DELETE FROM series_overrides WHERE series_id = ANY($1)', [SERIES]).catch(() => {});
    await q('DELETE FROM lib_series WHERE id = ANY($1)', [SERIES]).catch(() => {});
    await q('DELETE FROM libraries WHERE id = ANY($1)', [[LIB, LIB18]]).catch(() => {});
    await q('DELETE FROM users WHERE username = ANY($1)', [[ADMIN, MEMBER, CAPPED]]).catch(() => {});
    // Shared database: leaving a list behind would quietly change what every later suite's listings return.
    await q(`UPDATE server_settings SET adult_genres = '[]'::jsonb, adult_sources = '[]'::jsonb, adult_hiding = true WHERE id = 1`).catch(() => {});
    applyAdultHiding(true);
    invalidateAdultFilter();
  };
  await cleanup();

  await q(`INSERT INTO libraries (id, name, path, age_rating) VALUES ($1,'AF Clean Shelf','/af-clean',NULL)`, [LIB]);
  await q(`INSERT INTO libraries (id, name, path, age_rating) VALUES ($1,'AF Adult Shelf','/af-adult',18)`, [LIB18]);
  // Every series starts on an UNRATED library, so nothing here can be hidden by the library rule; the genre
  // list under test must therefore leave every one of them listed. Mixed case and a stray space on
  // purpose: the filter folds case and trims in SQL, on both sides, and must still match what the scanner wrote.
  const genresOf: Record<string, string[]> = {
    [TAGGED]: ['Action', 'ZzzAF Spicy '],
    [EXEMPT]: ['ZzzAF Spicy'],
    [RETAGGED]: ['ZzzAF Spicy'],
    [QUOTED]: ["ZzzAF Boys' Love"],
    [PLAIN]: ['Action'],
  };
  for (const sid of SERIES) {
    await q(
      `INSERT INTO lib_series (id, source, title, folder, books_count, library_id, genres, latest_mtime, created_at)
       VALUES ($1,'T!af',$2,$3,1,$4,$5, 1, now())`,
      [sid, TITLE(sid), `T!af/${sid}`, LIB, genresOf[sid]],
    );
  }
  // The admin re-tagged this one without the adult genre; the override is what counts.
  await q(`INSERT INTO series_overrides (series_id, genres) VALUES ($1, ARRAY['Action'])`, [RETAGGED]);

  const admin = (await q<{ id: string }>(
    `INSERT INTO users (username, display_name, password_hash, role, auth_kind) VALUES ($1,$1,'x','admin','password') RETURNING id`,
    [ADMIN],
  ))[0].id;
  const mkUser = async (name: string, cap: number | null) => (await q<{ id: string }>(
    `INSERT INTO users (username, display_name, password_hash, role, auth_kind, max_age_rating)
     VALUES ($1,$1,'x','user','password',$2) RETURNING id`, [name, cap],
  ))[0].id;
  const member = await mkUser(MEMBER, null);
  const capped = await mkUser(CAPPED, 16);
  const app = Fastify();
  await app.register(jwt, { secret: process.env.JWT_SECRET! });
  await app.register((await import('../src/routes/catalog')).default);
  await app.register((await import('../src/routes/downloads')).default);
  await app.register((await import('../src/routes/sources')).default);
  await app.register((await import('../src/routes/admin')).default);
  await app.ready();
  const headers = { authorization: `Bearer ${app.jwt.sign({ sub: admin, role: 'admin' })}` };

  /** Which of this file's series the library grid lists. */
  const listed = async (adult = false): Promise<string[]> => {
    const r = await app.inject({ method: 'POST', url: `/api/series/search${adult ? '?adult=1' : ''}`, headers,
      payload: { query: 'Zzz AF', size: 100 } });
    assert.equal(r.statusCode, 200, `the listing failed: ${r.body}`);
    return SERIES.filter((sid) => r.body.includes(sid)).sort();
  };
  const saved = async (id: string) => {
    const r = await app.inject({ method: 'POST', url: '/api/downloads/series-metadata?adult=1', headers, payload: { seriesIds: [id] } });
    assert.equal(r.statusCode, 200, r.body);
    return r.json().series[0];
  };
  const patch = async (body: Record<string, unknown>) => {
    const r = await app.inject({ method: 'PATCH', url: '/api/admin/settings', headers, payload: body });
    assert.equal(r.statusCode, 200, r.body);
    return r.json();
  };

  try {
    await t.test('PREMISE: with empty lists nothing of ours is hidden', async () => {
      assert.deepEqual(await listed(), [...SERIES].sort());
    });

    /** What `/api/adult-filter` tells this account. */
    const offered = async (id: string, role = 'user') => {
      const r = await app.inject({ method: 'GET', url: '/api/adult-filter',
        headers: { authorization: `Bearer ${app.jwt.sign({ sub: id, role })}` } });
      assert.equal(r.statusCode, 200, r.body);
      // Only the flags cross the wire, never the lists: they are admin settings. `hiding` is the server's own switch (#406).
      assert.deepEqual(Object.keys(r.json()), ['configured', 'hiding']);
      return r.json().configured as boolean;
    };

    await t.test('/api/adult-filter says whether a reveal would change anything, and nothing more', async () => {
      // Library and Home render "Show 18+" from this when no 18+ library exists. Reintroduce by answering
      // from the library list alone: the second assertion fails, and a genre-only filter has no off switch.
      assert.equal(await offered(member), false, 'empty lists still offered a reveal');
      await patch({ adultGenres: ['zzzaf only'] });
      assert.equal(await offered(member), true, 'a configured genre did not offer the reveal to a member');
      assert.equal(await offered(admin, 'admin'), true);
      assert.equal(await offered(capped), false, 'an account capped below 18 was offered the reveal');
      await patch({ adultGenres: [], adultSources: [NAMED_SRC] });
      assert.equal(await offered(member), true, 'a configured source did not offer the reveal');
      await patch({ adultSources: [] });
      assert.equal(await offered(member), false, 'emptying the lists did not withdraw it');
    });

    await t.test('a named genre does NOT take a library series off the listing', async () => {
      const row = await patch({ adultGenres: ['  ZZZAF Spicy', "zzzaf boys' love"] });
      assert.deepEqual(row.adult_genres, ['ZZZAF Spicy', "zzzaf boys' love"], 'stored as typed, trimmed; case is folded where it is matched');
      // A series in the library is judged by its library alone. Reintroduce the genre clause in browsable():
      // TAGGED, EXEMPT and QUOTED vanish from the library while Show 18+ is off (Dandadan, 2026-10-22).
      assert.deepEqual(await listed(), [...SERIES].sort(), 'a genre hid a series that is filed in an unrated library');
      assert.deepEqual(await listed(true), [...SERIES].sort());
    });

    await t.test("a series' own 18+ rating does NOT take it off a library listing either", async () => {
      await q(`INSERT INTO series_overrides (series_id, age_rating) VALUES ($1, 18)
               ON CONFLICT (series_id) DO UPDATE SET age_rating = 18`, [PLAIN]);
      await q('UPDATE lib_series SET age_rating = 18 WHERE id = $1', [TAGGED]);
      try {
        assert.deepEqual(await listed(), [...SERIES].sort(), 'a per-series rating hid a series filed in an unrated library');
      } finally {
        await q('UPDATE series_overrides SET age_rating = NULL WHERE series_id = $1', [PLAIN]);
        await q('UPDATE lib_series SET age_rating = NULL WHERE id = $1', [TAGGED]);
      }
    });

    await t.test('a series in an 18+ library is hidden by the library, whatever its genres', async () => {
      await q('UPDATE lib_series SET library_id = $2 WHERE id = $1', [PLAIN, LIB18]);
      try {
        assert.ok(!(await listed()).includes(PLAIN), 'an 18+ library was listed with Show 18+ off');
        assert.ok((await listed(true)).includes(PLAIN), 'the reveal did not bring the library back');
      } finally {
        await q('UPDATE lib_series SET library_id = $2 WHERE id = $1', [PLAIN, LIB]);
      }
    });

    await t.test("the digest's context carries no lists and judges a library series by its library alone", async () => {
      const { browsableIds, SYSTEM_CTX } = await import('../src/lib/visibility');
      const allowed = await browsableIds(SERIES, { ...SYSTEM_CTX, hideAdultLibraries: true });
      assert.deepEqual([...allowed].sort(), [...SERIES].sort());
    });

    await t.test('a series the switch hides is still fillable by id', async () => {
      // "Show 18+" is a surfacing preference. A route acting on a series someone opened answers to the
      // permission, visible(), not to it: through browsable(), "Find missing chapters" was a 404 -- for an 18+
      // library already on main, and for every genre-tagged series once genres could be named.
      const r = await app.inject({ method: 'POST', url: '/api/sources/fill/scan', headers, payload: { seriesId: TAGGED } });
      assert.notEqual(r.statusCode, 404, `fill/scan refused a series its viewer opened: ${r.body}`);
    });

    await t.test('the PATCH route keeps any label and drops only what is not one', async () => {
      // Nothing configured here ever reaches a query string, so no character needs refusing for safety: a
      // curly apostrophe or a non-Latin script is a real genre, and the old whitelist was dropping both.
      // Control characters are not labels.
      const row = await patch({ adultGenres: ['ok genre', 'Boys’ Love', 'line\nbreak', "x' OR 'a'='a", 'อีโรติก'] });
      assert.deepEqual(row.adult_genres, ['ok genre', 'Boys’ Love', "x' OR 'a'='a", 'อีโรติก']);
    });

    await t.test('the PATCH route takes 500 genres and refuses a 501st (#534)', async () => {
      // 60 used to be the cap, and the 61st genre was a bare 400 the sheet showed as "Could not save".
      // Reintroduce by putting adultGenres back to .max(60) in routes/admin.ts: the 500 below is refused.
      const many = Array.from({ length: 500 }, (_, i) => `zzzaf tag ${i}`);
      const row = await patch({ adultGenres: many });
      assert.equal(row.adult_genres.length, 500);
      const over = await app.inject({ method: 'PATCH', url: '/api/admin/settings', headers, payload: { adultGenres: [...many, 'zzzaf tag 500'] } });
      // The route lets zod throw; the server's error handler answers that 400, and this bare test app 500. Either way the
      // 501st is refused for its length.
      assert.notEqual(over.statusCode, 200, over.body);
      assert.match(over.body, /too_big/, over.body);
      await patch({ adultGenres: [] });
    });

    await t.test('a hostile value stored past the route neither breaks a listing nor changes it', async () => {
      // Straight into the column, as a restored backup or a hand edit would put it. browsable() cannot
      // bind, so this is the value that would reach SQL if the sanitiser were skipped anywhere.
      const hostile = [
        "zzzaf spicy') OR true OR lower('x", "')) OR 1=1 --", "zzzaf spicy'; DROP TABLE lib_series; --",
        '$1', 'e\\\' OR true --', 'zzzaf spicy',
      ];
      await q('UPDATE server_settings SET adult_genres = $1::jsonb WHERE id = 1', [JSON.stringify(hostile)]);
      invalidateAdultFilter();
      // Library listings no longer read the genre list at all, so a hostile value cannot reach them: the
      // listing answers 200 inside `listed` and shows every series.
      assert.deepEqual(await listed(), [...SERIES].sort());
      const n = await q<{ n: string }>('SELECT count(*)::text AS n FROM lib_series WHERE id = ANY($1)', [SERIES]);
      assert.equal(Number(n[0].n), SERIES.length);
    });

    await t.test('a named source leaves Discover like a self-declared adult one, and is not asked', async () => {
      await patch({ adultGenres: [], adultSources: [NAMED_SRC.toUpperCase()] });
      const ids = async (url: string) =>
        ((await app.inject({ method: 'GET', url, headers })).json().content as Array<{ id: string }>).map((s) => s.id);
      assert.ok(!(await ids('/api/sources')).includes(NAMED_SRC), 'the named source is still listed');
      assert.ok((await ids('/api/sources')).includes(CLEAN_SRC), 'the filter took the clean source too');
      assert.ok((await ids('/api/sources?adult=1')).includes(NAMED_SRC), 'the reveal did not bring it back');
      assert.ok((await ids('/api/sources?adult=1&adult=1')).includes(NAMED_SRC), 'a duplicate adult param must still reveal');

      const before = { ...asked };
      const r = await app.inject({ method: 'GET', url: '/api/sources/search-all?q=Zzzafhidden', headers });
      assert.equal(r.statusCode, 200);
      assert.equal(asked[NAMED_SRC] - before[NAMED_SRC], 0, 'the fan-out still asked the named source');
      assert.equal(asked[CLEAN_SRC] - before[CLEAN_SRC], 1, 'PREMISE: the fan-out asked nobody');
    });

    await t.test('a genre is matched as the library matches it, in Discover search too (v0.55.4)', async () => {
      // The genre is a made-up word: a real one such as Ecchi is now hidden by its name alone (lib/adultResults.ts JUDGE_WORDS).
      // Discover's 18+ filter reads the same list (lib/searchAll.ts ratingOf), folded the way browsable() folds it:
      // trimmed and case-blind on both sides. Reintroduce by matching genres as written: the tagged title stays under
      // Hide 18+ and is missing from 18+ only.
      await patch({ adultGenres: ['  ZZZAF Spicy'], adultSources: [] });
      const search = async (qs: string) => {
        const r = await app.inject({ method: 'GET', url: `/api/sources/search-all?q=Zzzafgenre&wait=3000${qs}`, headers });
        assert.equal(r.statusCode, 200, r.body);
        return (r.json().content as Array<{ title: string; rating?: string }>)
          .filter((g) => g.title === 'Zzzafgenre tagged' || g.title === 'Zzzafgenre clean').map((g) => `${g.title}:${g.rating ?? '?'}`).sort();
      };
      assert.deepEqual(await search('&adult=1'), ['Zzzafgenre clean:safe', 'Zzzafgenre tagged:adult'], 'a genre is matched as the library matches it');
      assert.deepEqual(await search('&adult=1&rating=safe'), ['Zzzafgenre clean:safe']);
      assert.deepEqual(await search('&adult=1&rating=adult'), ['Zzzafgenre tagged:adult']);
      // With the list empty again, genres prove nothing either way.
      await patch({ adultGenres: [] });
      assert.deepEqual(await search('&adult=1'), ['Zzzafgenre clean:?', 'Zzzafgenre tagged:?']);
    });

    await t.test("with the server's 18+ hiding off (#406), nothing is hidden, and an age limit still holds", async () => {
      // Reintroduce by reading the query alone in hideAdult: the named source and the genre's series stay hidden.
      await patch({ adultGenres: ['ZzzAF Spicy'], adultSources: [NAMED_SRC], adultHiding: false });
      const settings = await app.inject({ method: 'GET', url: '/api/admin/settings', headers });
      assert.equal(settings.json().adult_hiding, false, 'the switch is stored and read back');
      assert.equal((await saved(TAGGED)).adultHiding, false, 'offline Library ignored the server switch');
      assert.deepEqual(await listed(), [...SERIES].sort(), 'a series with a genre on the list is listed without adult=1');
      const ids = async (url: string, h: Record<string, string> = headers) =>
        ((await app.inject({ method: 'GET', url, headers: h })).json().content as Array<{ id: string }>).map((s) => s.id);
      assert.ok((await ids('/api/sources')).includes(NAMED_SRC), 'a source rated Adult only is listed without adult=1');
      const before = { ...asked };
      await app.inject({ method: 'GET', url: '/api/sources/search-all?q=Zzzafopen', headers });
      assert.equal(asked[NAMED_SRC] - before[NAMED_SRC], 1, 'the fan-out asks it too');
      // The web app drops Show 18+: there is nothing to reveal.
      const member_ = { authorization: `Bearer ${app.jwt.sign({ sub: member, role: 'user' })}` };
      assert.deepEqual((await app.inject({ method: 'GET', url: '/api/adult-filter', headers: member_ })).json(), { configured: false, hiding: false });
      // The age limit is a permission, never this switch: the capped account is still refused the Adult only source.
      const capped_ = { authorization: `Bearer ${app.jwt.sign({ sub: capped, role: 'user' })}` };
      assert.ok(!(await ids('/api/sources', capped_)).includes(NAMED_SRC), 'a capped account reached a source rated Adult only');
      assert.ok((await ids('/api/sources', capped_)).includes(CLEAN_SRC), 'PREMISE: the capped account lists sources');
      // Back on, as it was.
      await patch({ adultHiding: true });
      assert.ok(!(await ids('/api/sources')).includes(NAMED_SRC), 'switched back on, the source is hidden again');
      assert.equal((await app.inject({ method: 'GET', url: '/api/adult-filter', headers: member_ })).json().hiding, true);
    });
  } finally {
    await app.close();
    await cleanup();
  }
});
