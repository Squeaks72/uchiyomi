// Show 18+ off: each source result judged on its own (lib/adultResults.ts judgeResult).
// A unit test: nothing here connects. The module imports lib/db, and env.ts validates DATABASE_URL on load, so the
// environment is set first and the module is imported after it (a static import is hoisted above the assignments).
process.env.DATABASE_URL ||= 'postgres://unused:unused@127.0.0.1:1/unused';
process.env.JWT_SECRET ||= 'test-secret-at-least-16-chars';
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
let judgeResult: typeof import('../src/lib/adultResults').judgeResult;
before(async () => ({ judgeResult } = await import('../src/lib/adultResults')));

const lists = { genres: ['Ecchi'], sources: ['sw:adultsite'] };
const plain = { id: 'sw:plain', isNsfw: false };
const flagged = { id: 'sw:aggregator', isNsfw: true };

test('explicit genres and title words make a result adult, whatever the source says', () => {
  assert.equal(judgeResult({ title: 'Some Title', genres: ['Action', 'Hentai'] }, plain, lists), 'adult');
  assert.equal(judgeResult({ title: 'Uncensored Night', genres: [] }, plain, lists), 'adult');
  assert.equal(judgeResult({ title: 'X', genres: ['ecchi'] }, plain, lists), 'adult', 'the admin list, folded');
  assert.equal(judgeResult({ title: 'X' }, { id: 'sw:adultsite' }, lists), 'adult', 'a source the admin rated adult');
  assert.equal(judgeResult({ title: 'X', contentRating: 'pornographic' }, plain, lists), 'adult');
});

test('ordinary titles are not caught by the word list', () => {
  for (const t of ['Adulthood Is Hard', 'The Pornographic Detective? no', 'Erased', 'Hentai Prince and the Stony Cat']) {
    const j = judgeResult({ title: t, genres: ['Comedy'] }, plain, lists);
    if (t.startsWith('Hentai Prince')) assert.equal(j, 'adult', 'a title word is a title word');
    else if (t.includes('Pornographic')) assert.equal(j, 'safe');
    else assert.equal(j, 'safe', t);
  }
});

test('a self-declared NSFW source with nothing else said is flagged, not safe; MangaDex safe ratings are safe', () => {
  assert.equal(judgeResult({ title: 'Solo Leveling' }, flagged, lists), 'flagged');
  assert.equal(judgeResult({ title: 'Solo Leveling', contentRating: 'safe' }, plain, lists), 'safe');
  assert.equal(judgeResult({ title: 'Solo Leveling' }, plain, lists), undefined);
});

// 2026-12-21: "Mad" on MangaDot and Atsumaru showed nothing with Show 18+ off. Both extensions flag themselves NSFW and list no
// genres in a search, so every result was unknown-from-a-flagged-site. Their own genres, read from the details, decide now.
test('a checked title with no adult genre shows from a flagged source; an adult one and an unchecked one do not', () => {
  const admin = { genres: ['hentai', 'adult', 'smut', 'ecchi', 'mature'], sources: [] };
  assert.equal(judgeResult({ title: 'MAD', genres: ['Action', 'Horror', 'Sci-Fi'], genresChecked: true }, flagged, admin), 'safe');
  assert.equal(judgeResult({ title: 'MAD', genres: ['Action', 'Mature'], genresChecked: true }, flagged, admin), 'adult', "the admin's list still holds");
  assert.equal(judgeResult({ title: 'Good Girl (MAD)', genres: ['Manhwa', 'Hentai'], genresChecked: true }, flagged, admin), 'adult');
  assert.equal(judgeResult({ title: 'MAD', genres: ['Action'] }, flagged, admin), 'flagged', 'a listing\'s genres are not the full list');
  assert.equal(judgeResult({ title: 'MAD', genres: [], genresChecked: true }, flagged, admin), 'flagged', 'no genres is still unknown');
});

test('a three-letter search on a flagged source gets its results\' genres looked up, and only the unknown ones', async () => {
  const { withCheckedGenres } = await import('../src/lib/adultResults');
  const asked: Array<{ ids: string[]; fetch: number }> = [];
  const store = new Map([['164', ['Action', 'Sci-Fi']], ['900', ['Manhwa', 'Hentai']]]);
  const src = {
    id: 'sw:5900936305360403385', name: 'MangaDot (EN)', isNsfw: true,
    async checkedGenres(ids: string[], opts: { fetch: number; budgetMs: number }) {
      asked.push({ ids, fetch: opts.fetch });
      return new Map(ids.filter((id) => store.has(id)).map((id) => [id, store.get(id)!] as const));
    },
  };
  const lists = { genres: ['hentai'], sources: [] };
  const judge = (item: Parameters<typeof judgeResult>[0], s: Parameters<typeof judgeResult>[1]) => judgeResult(item, s, lists);
  // What src.search('Mad') answered: MangaDot lists no genres.
  const results = [
    { sourceId: '164', title: 'MAD' },
    { sourceId: '900', title: 'Good Girl (MAD)' },
    { sourceId: '901', title: 'Mad Place' },
    { sourceId: '902', title: 'Mad Uncensored' },
  ];
  const out = await withCheckedGenres(results, src, { fetch: 12 }, judge);
  assert.deepEqual(asked, [{ ids: ['164', '900', '901'], fetch: 12 }], 'a title already adult by its words is not looked up');
  const shown = out.filter((r) => judge(r, src) === 'safe').map((r) => r.title);
  assert.deepEqual(shown, ['MAD'], 'MAD shows; the hentai and the still-unknown stay hidden');
  // A source that does not flag itself is not asked at all: its unknown results already show.
  asked.length = 0;
  await withCheckedGenres(results, { ...src, isNsfw: false }, {}, judge);
  assert.equal(asked.length, 0);
});

test('the engine adapter reads stored genres first and fetches only rows it never read, of this source only', async () => {
  const { makeSuwayomiAdapter } = await import('../src/lib/sources/suwayomi/sources');
  const { opOf } = await import('../src/lib/sources/suwayomi/operations');
  const fetched: number[] = [];
  const run = (async (doc: string, vars: any) => {
    const op = opOf(doc)?.name;
    if (op === 'storedGenres') return { mangas: { nodes: [
      { id: 164, sourceId: '59', genre: ['Action'], initialized: true },
      { id: 165, sourceId: '59', genre: [], initialized: false },
      { id: 166, sourceId: '59', genre: [], initialized: false },
      { id: 167, sourceId: '77', genre: ['Comedy'], initialized: true },
    ] } };
    if (op === 'fetchManga') { fetched.push(vars.id); return { fetchMangaAndChapters: { manga: { id: vars.id, sourceId: '59', title: 'X', genre: vars.id === 165 ? ['Drama'] : [] } } }; }
    throw new Error(`unexpected ${op}`);
  }) as never;
  const a = makeSuwayomiAdapter({ id: '59', name: 'MangaDot', lang: 'en', isNsfw: true } as never, run);
  const got = await a.checkedGenres!(['164', '165', '166', '167'], { fetch: 1, budgetMs: 2000 });
  assert.deepEqual(fetched, [165], 'one fetch allowed, the first unread row');
  assert.deepEqual([...got], [['164', ['Action']], ['165', ['Drama']]], "another source's row is not answered");
});

// 2026-12-21: b525827d's genre lookup showed Simply Hentai's titles with Show 18+ off. The admin had rated the source Adult only,
// but in a column nothing read, so its results were judged title by title, and genres like "Series: Blue Archive" name nothing
// adult. A source on the Adult only list is adult for every result, before any genre, rating, lookup or library evidence.
test('a source rated Adult only stays hidden however safe its genres look', async () => {
  const { withCheckedGenres } = await import('../src/lib/adultResults');
  const { applyAdultSources } = await import('../src/lib/visibility');
  const rated = { id: 'sw:298934354390867671', name: 'Simply Hentai (EN)', isNsfw: true };
  const lists = { genres: ['hentai'], sources: ['sw:298934354390867671'] };
  const safeLooking = { title: 'Bunny Slave 2nd period', genres: ['Series: Blue Archive', 'Characters: Toki'], genresChecked: true };
  assert.equal(judgeResult(safeLooking, rated, lists), 'adult', 'checked genres naming nothing adult');
  assert.equal(judgeResult({ ...safeLooking, contentRating: 'safe' }, rated, lists), 'adult', 'a safe content rating');
  assert.equal(judgeResult(safeLooking, { ...rated, id: 'SW:298934354390867671' }, lists), 'adult', 'the id case-blind');
  // The server's own copy of the list rates it too, when the lists a judge was handed are empty (a failed or stale read).
  applyAdultSources(['sw:298934354390867671']);
  try {
    assert.equal(judgeResult(safeLooking, rated, { genres: [], sources: [] }), 'adult');
  } finally { applyAdultSources([]); }
  // And the lookup never asks the site: nothing it could answer would make one of its titles safe.
  let asked = 0;
  const src = { ...rated, async checkedGenres() { asked++; return new Map([['1', ['Comedy']]]); } };
  const judge = (item: Parameters<typeof judgeResult>[0], s: Parameters<typeof judgeResult>[1]) => judgeResult(item, s, lists);
  const results = [{ sourceId: '1', title: 'Bunny Slave 2nd period' }, { sourceId: '2', title: 'Bunny Slave 4th period' }];
  const out = await withCheckedGenres(results, src, { fetch: 12 }, judge);
  assert.equal(asked, 0);
  assert.deepEqual(out.filter((r) => judge(r, src) === 'safe'), [], 'nothing shows with Show 18+ off');
});

test('a source only its extension flags (not rated Adult only) keeps the genre lookup', () => {
  const lists = { genres: ['hentai'], sources: ['sw:298934354390867671'] };
  const mangadot = { id: 'sw:5900936305360403385', isNsfw: true };
  assert.equal(judgeResult({ title: 'MAD', genres: ['Action', 'Sci-Fi'], genresChecked: true }, mangadot, lists), 'safe');
  assert.equal(judgeResult({ title: 'MAD' }, mangadot, lists), 'flagged');
});

// 2026-12-21 (Tim): browsing MangaDot with Content Rating = Safe showed 12-18 of 56 a page, only what a dozen genre lookups could
// clear. The site's own Safe filter is the evidence now; adult genres it lists, title words and Adult only sources still hide.
test('a Safe-only browse of a flagged source shows its unknown results', async () => {
  const { tameResults } = await import('../src/lib/adultResults');
  const lists = { genres: ['Ecchi'], sources: ['sw:298934354390867671'] };
  const mangadot = { id: 'sw:5900936305360403385', isNsfw: true };
  assert.equal(judgeResult({ title: 'MAD' }, mangadot, lists, { safeFilter: true }), 'safe');
  assert.equal(judgeResult({ title: 'MAD' }, plain, lists, { safeFilter: true }), 'safe');
  assert.equal(judgeResult({ title: 'MAD' }, mangadot, lists), 'flagged', 'without the filter, still strict');
  assert.equal(judgeResult({ title: 'MAD', genres: ['Action', 'ecchi'] }, mangadot, lists, { safeFilter: true }), 'adult', "the admin's genre");
  assert.equal(judgeResult({ title: 'MAD', genres: ['Smut'] }, mangadot, lists, { safeFilter: true }), 'adult', 'a built-in genre');
  assert.equal(judgeResult({ title: 'Uncensored Night' }, mangadot, lists, { safeFilter: true }), 'adult', 'a title word');
  assert.equal(judgeResult({ title: 'MAD' }, { id: 'sw:298934354390867671', isNsfw: true }, lists, { safeFilter: true }), 'adult', 'Adult only');
  // And no genre lookup is made: tameResults keeps the unknown results without asking the site.
  let asked = 0;
  const src = { ...mangadot, name: 'MangaDot', async checkedGenres() { asked++; return new Map<string, string[]>(); } };
  const items = [{ sourceId: '1', title: 'MAD' }, { sourceId: '2', title: 'Other', genres: ['Hentai'] }];
  const out = await tameResults(items, src, { fetch: 12, safeFilter: true });
  assert.deepEqual(out.map((r) => r.title), ['MAD']);
  assert.equal(asked, 0);
  // Without the filter the same page asks for the unknown one's genres, and hides it when none come back.
  assert.deepEqual(await tameResults(items, src, { fetch: 12 }), []);
  assert.equal(asked, 1);
});

// 2026-12-21, Tim: the 18+ rule is strict. A flagged source's title is safe only with positive evidence, and explicit words in a
// title or a tag hide it whatever the source. Both leaks found on timnode while hunting for "Another".
test('Omega Scans\' Milf title and ToonTop\'s Uncensored one stay hidden', () => {
  const admin = { genres: ['hentai', 'adult', 'smut', 'ecchi'], sources: [] };
  assert.equal(judgeResult({ title: 'Milf Hunting in Another World', genres: ['Manhwa'], genresChecked: true }, flagged, admin), 'adult');
  assert.equal(judgeResult({ title: 'Another World, Another Hole', genres: ['Drama', 'Isekai', 'Monster Girls', 'Uncensored'], genresChecked: true }, flagged, admin), 'adult');
  assert.equal(judgeResult({ title: 'Some Title', genres: ['Romance', 'NTR'], genresChecked: true }, flagged, admin), 'adult', 'a tag word');
  assert.equal(judgeResult({ title: 'Ecchi Days', genres: ['Comedy'] }, plain, admin), 'adult', 'a title word, any source');
  // Whole words: these stay safe.
  for (const t of ['Another', 'Anthem of the Entry', 'Similfy', 'Sentry Point']) {
    assert.equal(judgeResult({ title: t, genres: ['Horror'], genresChecked: true }, flagged, admin), 'safe', t);
  }
});

test('a flagged title whose only genre is Manhwa stays hidden; one content genre, a rating or the Safe filter shows it', () => {
  const admin = { genres: ['hentai'], sources: [] };
  for (const g of [['Manhwa'], ['Manga', 'Full Color'], ['Webtoon', 'Long Strip'], ['Manhua'], []]) {
    assert.equal(judgeResult({ title: 'Plain Name', genres: g, genresChecked: true }, flagged, admin), 'flagged', JSON.stringify(g));
  }
  assert.equal(judgeResult({ title: 'Plain Name', genres: ['Manhwa', 'Action'], genresChecked: true }, flagged, admin), 'safe');
  assert.equal(judgeResult({ title: 'Plain Name', genres: ['Manhwa', 'Safe'] }, flagged, admin), 'safe', 'a rating tag');
  assert.equal(judgeResult({ title: 'Plain Name', contentRating: 'suggestive' }, flagged, admin), 'safe', 'a MangaDex rating');
  assert.equal(judgeResult({ title: 'Plain Name', genres: ['Manhwa'] }, flagged, admin, { safeFilter: true }), 'safe', 'the source\'s Safe filter');
});

test('horny and sexually hide a title; sexual alone and words that contain them do not', () => {
  const admin = { genres: ['hentai'], sources: [] };
  const koko = 'The Hero Who Returned from Another World Is Too Sexually Attractive, so He Sleeps with Every Horny Heroine He Desires';
  assert.equal(judgeResult({ title: koko, genres: ['Adventure', 'Fantasy', 'Harem', 'Isekai', 'Romance', 'School Life', 'Slice of Life'], genresChecked: true }, flagged, admin), 'adult');
  assert.equal(judgeResult({ title: 'The Horniest Knight', genres: ['Action'] }, plain, admin), 'adult');
  assert.equal(judgeResult({ title: 'Sexually Frustrated', genres: ['Comedy'] }, plain, admin), 'adult');
  for (const t of ['Sexual Awakening', 'Hornet Squad', 'Thornyard', 'Asexually Speaking']) {
    assert.equal(judgeResult({ title: t, genres: ['Drama'], genresChecked: true }, flagged, admin), 'safe', t);
  }
});
