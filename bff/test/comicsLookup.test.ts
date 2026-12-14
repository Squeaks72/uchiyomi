// The Comics source's pages stage (lib/comics/lookup.ts): each ready release source searched once for the tested issue,
// nothing fetched. A source that answered "nothing posted" works; only no answer at all fails.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { ReleaseSource, Candidate } from '../src/lib/comics/sources/types';

process.env.DATABASE_URL ||= 'postgres://unused:unused@127.0.0.1:1/unused';
process.env.JWT_SECRET ||= 'test-secret-at-least-16-chars';
const load = () => import('../src/lib/comics/lookup');
const cfg = {} as any;

function src(name: any, search: (t: string) => Promise<Candidate[]>, fetched: string[]): ReleaseSource {
  return { name, label: name, search, fetch: async (c) => { fetched.push(c.key); throw new Error('must not fetch'); } };
}
const hit = (title: string): Candidate => ({ source: 'getcomics', key: title, title, size: null, ref: {} });
const chapter = { number: 16, publishedAt: '2017-02-01T05:00:00Z' };

test('the issue is read from the run title and the chapter', async () => {
  const { wantedOfChapter } = await load();
  assert.deepEqual(wantedOfChapter('Batman (2016)', chapter), { names: ['Batman'], runYear: 2016, number: '16', year: 2017, kind: 'issue' });
  assert.equal(wantedOfChapter('Saga', { number: 1.5 }).runYear, null);
});

test('found on a source, searched once each, nothing fetched', async () => {
  const { lookupIssue } = await load();
  const asked: string[] = []; const fetched: string[] = [];
  const r = await lookupIssue(cfg, 'Batman (2016)', chapter, [
    src('getcomics', async (t) => { asked.push(t); return [hit('Batman #16 (2017)')]; }, fetched),
    src('archive', async (t) => { asked.push(t); return []; }, fetched),
  ]);
  assert.equal(r.ok, true, r.detail);
  assert.match(r.detail, /found on GetComics/);
  assert.deepEqual(asked, ['Batman 16 2017', 'Batman 16 2017']);
  assert.deepEqual(fetched, []);
});

test('nothing posted is still a working lookup; an error beside it is named', async () => {
  const { lookupIssue } = await load();
  const r = await lookupIssue(cfg, 'Obscure (1987)', chapter, [
    src('archive', async () => [], []),
    src('usenet', async () => { throw new Error('Prowlarr answered 500'); }, []),
  ]);
  assert.equal(r.ok, true);
  assert.match(r.detail, /Archive answered; "Obscure 16 2017" not posted \(Usenet: Prowlarr answered 500\)/);
});

test('no source answering, or none set up, fails', async () => {
  const { lookupIssue } = await load();
  const r = await lookupIssue(cfg, 'Batman (2016)', chapter, [src('getcomics', async () => { throw new Error('HTTP 503'); }, [])]);
  assert.equal(r.ok, false);
  assert.match(r.detail, /No release source answered — GetComics: HTTP 503/);
  assert.equal((await lookupIssue(cfg, 'Batman (2016)', chapter, [])).ok, false);
});
