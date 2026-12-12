// Western comics (fork, lib/comics/parse.ts): release names from every source read into series / issue / year / kind,
// and the scorer's verdict on whether a release is the issue someone waits for. Names are real ones seen on
// GetComics, Libgen, the Internet Archive and Usenet in December 2026.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normNumber, normSeries, parseRelease, scoreRelease, searchText, MATCH_SCORE, type WantedIssue } from '../src/lib/comics/parse';

test('issue numbers normalise', () => {
  assert.equal(normNumber('016'), '16');
  assert.equal(normNumber('#8'), '8');
  assert.equal(normNumber('0'), '0');
  assert.equal(normNumber('½'), '0.5');
  assert.equal(normNumber('001.MU'), '1.mu');
  assert.equal(normNumber('12.50'), '12.5');
});

test('series names compare loosely', () => {
  assert.equal(normSeries('The Amazing Spider-Man'), 'amazing spider man');
  assert.equal(normSeries('Batman & Robin'), normSeries('Batman and Robin'));
  assert.equal(normSeries("Hawkeye: Kate Bishop"), 'hawkeye kate bishop');
});

test('scene file names', () => {
  const a = parseRelease('Batman 016 (2026) (Digital) (Subrosa-DCP).cbz');
  assert.deepEqual([a.series, a.number, a.year, a.kind, a.ext], ['Batman', '16', 2026, 'issue', 'cbz']);
  assert.ok(a.tags.includes('digital') && a.tags.includes('subrosa-dcp'));
  const b = parseRelease('Batman_016_(2026)_(digital)_(Subrosa-DCP).cbz');
  assert.deepEqual([b.series, b.number, b.year], ['Batman', '16', 2026]);
  const c = parseRelease('Batman.016.2026.Digital.Zone-Empire');
  assert.equal(c.series.startsWith('Batman'), true);
});

test('GetComics post titles', () => {
  const a = parseRelease('Red Sonja – She-Devil with a Sword #8 (2026)');
  assert.deepEqual([a.series, a.number, a.year, a.kind], ['Red Sonja - She-Devil with a Sword', '8', 2026, 'issue']);
  const b = parseRelease('Hercules Vol. 1 – The Monster Hunter (TPB) (2026)');
  assert.deepEqual([b.series, b.volume, b.kind, b.year], ['Hercules', 1, 'tpb', 2026]);
  const c = parseRelease('Batman (2026) Annual #1 (2026)');
  assert.deepEqual([c.series, c.number, c.kind, c.runYear, c.year], ['Batman', '1', 'annual', 2026, 2026]);
  const d = parseRelease('Vampirella vs. Darkstalkers Special #1 (2026)');
  assert.deepEqual([d.number, d.kind], ['1', 'special']);
});

test('Libgen and Internet Archive titles', () => {
  const a = parseRelease('Absolute Batman 016 (2026) (Digital) (Shan-Empire) 0day\\0-Day Week of 2026.01.26 1988x3056px');
  assert.deepEqual([a.series, a.number, a.year, a.kind], ['Absolute Batman', '16', 2026, 'issue']);
  const b = parseRelease('Star Wars 050 ( 2024) ( Digital) ( Kileko Empire)');
  assert.deepEqual([b.series, b.number, b.year], ['Star Wars', '50', 2024]);
  assert.ok(b.tags.includes('digital'));
  const c = parseRelease('Star Wars Knights Of The Old Republic 001 050 ( Marvel Edition) ( 2015)');
  assert.equal(c.series.startsWith('Star Wars Knights Of The Old Republic'), true);
});

test("a run's own year is not the cover year", () => {
  const a = parseRelease('Batman (2016) 050 (2018) (Digital) (Zone-Empire).cbr');
  assert.deepEqual([a.series, a.number, a.runYear, a.year], ['Batman', '50', 2016, 2018]);
});

test('ranges and packs', () => {
  const a = parseRelease('Saga 001-054 (2012-2018) (Digital).cbz');
  assert.deepEqual(a.range, ['1', '54']);
  assert.equal(a.number, null);
  assert.equal(parseRelease('2026.12.10 Weekly Pack').kind, 'pack');
  assert.equal(parseRelease('0-Day Week of 2026.01.26').kind, 'pack');
});

const starWars50: WantedIssue = { names: ['Star Wars'], runYear: 2020, number: '50', year: 2024, kind: 'issue' };

test('the scorer accepts the issue and ranks copies', () => {
  const digital = scoreRelease('Star Wars 050 (2024) (Digital) (Kileko-Empire).cbz', starWars50);
  const scan = scoreRelease('Star Wars 050 (2024) (c2c) (Scanner).cbr', starWars50);
  const pdf = scoreRelease('Star Wars 050 (2024).pdf', starWars50);
  assert.ok(digital.score >= MATCH_SCORE && scan.score >= MATCH_SCORE && pdf.score >= MATCH_SCORE);
  assert.ok(digital.score > scan.score && scan.score > pdf.score);
});

test('the scorer refuses near misses, saying why', () => {
  assert.equal(scoreRelease('Star Wars Darth Vader 050 (2024) (Digital)', starWars50).score, 0);
  assert.equal(scoreRelease('Star Wars 051 (2024) (Digital)', starWars50).score, 0);
  assert.equal(scoreRelease('Star Wars 050 (2018) (Digital)', starWars50).score, 0, 'the 2015 run reached #50 in 2018');
  assert.equal(scoreRelease('Star Wars Annual #50 (2024)', starWars50).score, 0);
  assert.equal(scoreRelease('Star Wars Vol. 9 (TPB) (2024)', starWars50).score, 0);
  assert.match(scoreRelease('Star Wars 051 (2024)', starWars50).reason, /issue 51/);
});

test('trades are wanted by volume', () => {
  const want: WantedIssue = { names: ['Hercules'], runYear: null, number: '', year: 2026, kind: 'tpb', volume: 1 };
  assert.ok(scoreRelease('Hercules Vol. 1 – The Monster Hunter (TPB) (2026)', want).score >= MATCH_SCORE);
  assert.equal(scoreRelease('Hercules Vol. 2 – Something (TPB) (2026)', want).score, 0);
  assert.equal(scoreRelease('Hercules #1 (2026)', want).score, 0);
});

test('search text', () => {
  assert.equal(searchText(starWars50), 'Star Wars 50 2024');
  assert.equal(searchText(starWars50, { pad: 3, year: false }), 'Star Wars 050');
  assert.equal(searchText({ ...starWars50, kind: 'annual', number: '1' }), 'Star Wars Annual 1 2024');
});

test('GetComics: the main button, then Pixeldrain, then other mirrors; Pixeldrain pages map to its file API', async () => {
  const { downloadLinks, pixeldrainFile } = await import('../src/lib/comics/sources/getcomics');
  const html = `
    <a href="https://getcomics.org/dls/mega123" class="aio-red" title="MEGA">Mega</a>
    <a href="https://getcomics.org/dls/pd456" class="aio-purple" title="PIXELDRAIN">PD</a>
    <a href="https://getcomics.org/dls/main789&amp;x=1" class="aio-red" title="DOWNLOAD NOW">Get</a>
    <a href="https://pixeldrain.com/u/AbC-12" title="">direct</a>
    <a href="https://getcomics.org/marvel/other-post/">not a download</a>`;
  assert.deepEqual(downloadLinks(html), [
    { href: 'https://getcomics.org/dls/main789&x=1', mirror: 'main' },
    { href: 'https://getcomics.org/dls/pd456', mirror: 'pixeldrain' },
    { href: 'https://pixeldrain.com/api/file/AbC-12?download', mirror: 'pixeldrain' },
    { href: 'https://getcomics.org/dls/mega123', mirror: 'other' },
  ]);
  assert.equal(pixeldrainFile('https://pixeldrain.com/u/xyz'), 'https://pixeldrain.com/api/file/xyz?download');
  assert.equal(pixeldrainFile('https://mega.nz/file/xyz'), null);
});

test('Comics source: run ids, the run as a series, and only released issues as chapters', async () => {
  const { parseRunId, runIdOf, toSourceSeries, releasedChapters } = await import('../src/lib/comics/runSeries');
  assert.deepEqual(parseRunId('metron:123'), { provider: 'metron', id: 123 });
  assert.deepEqual(parseRunId('cv:456'), { provider: 'comicvine', id: 456 });
  assert.equal(parseRunId('mangadex:abc'), null);
  assert.equal(parseRunId('metron:12; DROP'), null);
  assert.equal(runIdOf('comicvine', 9), 'cv:9');
  const s = toSourceSeries({ provider: 'metron', id: 5, name: 'Absolute Batman', year: 2024, publisher: 'DC Comics', issues: 22, cover: 'https://x/c.jpg', cvId: 7, summary: 'Bruce.' });
  assert.equal(s.title, 'Absolute Batman (2024)');
  assert.equal(s.sourceId, 'metron:5');
  assert.equal(s.source, 'comics');
  assert.equal(s.author, 'DC Comics');
  assert.equal(s.readingDirection, 'LEFT_TO_RIGHT');
  assert.match(s.summary!, /^Bruce\.\n\nDC Comics · 22 issues · 2024$/);
  const now = new Date('2026-12-12T12:00:00Z');
  const ch = releasedChapters('metron', [
    { number: '2', title: null, storeDate: '2026-12-09', coverDate: '2027-02-01', cover: null, metronId: 12, cvId: null },
    { number: '1', title: 'Part One', storeDate: '2026-11-11', coverDate: null, cover: null, metronId: 11, cvId: null },
    { number: '3', title: null, storeDate: '2026-12-16', coverDate: null, cover: null, metronId: 13, cvId: null }, // not out yet
    { number: '0.5', title: null, storeDate: null, coverDate: '2026-01-01', cover: null, metronId: 10, cvId: null },
    { number: 'x', title: null, storeDate: '2026-01-01', coverDate: null, cover: null, metronId: 9, cvId: null },
  ], now);
  assert.deepEqual(ch.map((c) => [c.number, c.sourceId]), [[0.5, 'metron:10'], [1, 'metron:11'], [2, 'metron:12']]);
  assert.equal(ch[1].title, 'Part One');
});

test('Metron and ComicVine text read as plain prose', async () => {
  const { plainText } = await import('../src/lib/comics/runSeries');
  assert.equal(plainText('<p>Bruce&nbsp;Wayne &amp; <b>Alfred</b>.</p><p>Gotham</p>'), 'Bruce Wayne & Alfred.\nGotham');
  assert.equal(plainText(''), null);
  assert.equal(plainText(null), null);
});

test('a comic search shows each run once: no translations, no ComicVine twin, no trade beside its run', async () => {
  const { tidyRuns } = await import('../src/lib/comics/runSeries');
  const run = (provider: 'metron' | 'comicvine', id: number, name: string, year: number, publisher: string) =>
    ({ provider, id, name, year, publisher, issues: 1, cover: null, cvId: provider === 'comicvine' ? id : null });
  // What Metron and ComicVine answered for "Absolute Martian Manhunter" on 2026-12-12.
  const hits = [
    run('metron', 10356, 'Absolute Martian Manhunter', 2025, 'DC Comics'),
    run('metron', 14284, 'Absolute Martian Manhunter TPB', 2025, 'DC Comics'),
    run('metron', 18113, 'Absolute Martian Manhunter HC', 2025, 'DC Comics'),
    run('comicvine', 168590, 'Absolute Martian Manhunter', 2025, 'DC Comics'),
    run('comicvine', 169085, 'Absolute Martian Manhunter', 2025, 'Urban Comics'),
    run('comicvine', 171172, 'Absolute Martian Manhunter', 2025, 'Panini España'),
    run('comicvine', 178363, 'Absolute Martian Manhunter', 2026, 'Crew'),
  ];
  assert.deepEqual(tidyRuns(hits, 'Absolute Martian Manhunter').map((h) => h.id), [10356]);
  // Asking for the format keeps it.
  assert.deepEqual(tidyRuns(hits, 'Absolute Martian Manhunter TPB').map((h) => h.id), [10356, 14284]);
  // Runs of one name years apart are different runs, and a ComicVine-only run stays -- the US one before a reprint.
  const older = [
    run('metron', 2091, 'Martian Manhunter', 1998, 'DC Comics'),
    run('metron', 32, 'Martian Manhunter', 2019, 'DC Comics'),
    run('comicvine', 900, 'Martian Manhunter: Identity', 2020, 'Panini'),
    run('comicvine', 127616, 'Martian Manhunter: Identity', 2020, 'DC Comics'),
    run('comicvine', 38941, 'Showcase Presents: Martian Manhunter', 2007, 'DC Comics'),
  ];
  assert.deepEqual(tidyRuns(older, 'Martian Manhunter').map((h) => h.id), [2091, 32, 127616, 38941]);
  // A trade with no run of its own in the answer is the only way to get it: kept.
  assert.deepEqual(tidyRuns([run('metron', 1, 'Saga Compendium', 2019, 'Image')], 'Saga').map((h) => h.id), [1]);
});

test('the release group is the last tag that is not a year or a format', async () => {
  const { releaseGroup } = await import('../src/lib/comics/parse');
  assert.equal(releaseGroup('Absolute Martian Manhunter 012 (2026) (Digital) (F) (Shan-Empire)'), 'Shan-Empire');
  assert.equal(releaseGroup('Star Wars 050 (2024) (Digital) (Kileko-Empire).cbz'), 'Kileko-Empire');
  assert.equal(releaseGroup('Batman 016 (2026) (digital) (Subrosa-DCP)'), 'Subrosa-DCP');
  assert.equal(releaseGroup('Star Wars #50 (2024)'), null);
  assert.equal(releaseGroup('Saga 066 (2023) (Digital) (c2c)'), null);
  assert.equal(releaseGroup(''), null);
});

test("an issue's credits read as writers and interior artists, not covers or the publisher's executives", async () => {
  const { creditsOf } = await import('../src/lib/comics/runSeries');
  const r = creditsOf([
    { creator: 'Daniel Warren Johnson', role: [{ name: 'Cover' }] },
    { creator: 'Deniz Camp', role: [{ name: 'Writer' }] },
    { creator: 'Hassan Otsmane-Elhaou', role: [{ name: 'Letterer' }] },
    { creator: 'Javier Rodríguez', role: [{ name: 'Artist' }, { name: 'Colorist' }, { name: 'Cover' }] },
    { creator: 'Jim Lee', role: [{ name: 'President' }, { name: 'Publisher' }] },
  ]);
  assert.deepEqual(r, { writers: ['Deniz Camp'], artists: ['Javier Rodríguez'] });
  assert.deepEqual(creditsOf(null), { writers: [], artists: [] });
});

test('weekRuns: one card per run, newest number, trades left out', async () => {
  const { weekRuns } = await import('../src/lib/comics/runSeries');
  const rows = weekRuns([
    { series: { id: 1, name: 'Absolute Batman', year_began: 2024 }, number: '14', store_date: '2026-12-09', image: 'a.jpg' },
    { series: { id: 1, name: 'Absolute Batman', year_began: 2024 }, number: '15', store_date: '2026-12-09', image: 'b.jpg' },
    { series: { id: 2, name: 'Absolute Batman TPB', year_began: 2025 }, number: '2', store_date: '2026-12-09' },
    { series: { id: 3, name: 'Saga', year_began: 2012 }, number: '72', store_date: '2026-12-10' },
    { series: {}, number: '1' },
  ]);
  assert.deepEqual(rows.map((r) => [r.id, r.name, r.year, r.cover, r.summary]),
    [[1, 'Absolute Batman', 2024, 'b.jpg', '#15 out 2026-12-09'], [3, 'Saga', 2012, null, '#72 out 2026-12-10']]);
});
