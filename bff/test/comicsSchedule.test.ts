// Western comics (fork, lib/comics/schedule.ts): the search ladder for wanted issues, against fixed dates.
import test from 'node:test';
import assert from 'node:assert/strict';
import { comicDay, nextTry, releasedBy, retryEvery } from '../src/lib/comics/schedule';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const wed = new Date('2026-12-09T12:00:00Z');

test('dense right after release, thinner as the issue ages', () => {
  assert.equal(retryEvery(wed, new Date(wed.getTime() + HOUR)), 6 * HOUR);
  assert.equal(retryEvery(wed, new Date(wed.getTime() + 3 * DAY)), DAY);
  assert.equal(retryEvery(wed, new Date(wed.getTime() + 30 * DAY)), 7 * DAY);
  assert.equal(retryEvery(wed, new Date(wed.getTime() + 400 * DAY)), 30 * DAY);
});

test('a first search runs at once; later ones a step after the last', () => {
  const now = new Date(wed.getTime() + 5 * HOUR);
  assert.equal(nextTry(wed, 0, null, now).getTime(), now.getTime());
  const last = new Date(wed.getTime() + 4 * HOUR);
  assert.equal(nextTry(wed, 2, last, now).getTime(), last.getTime() + 6 * HOUR);
});

test('released on the store date, from midnight Eastern', () => {
  assert.equal(releasedBy('2026-12-09', new Date('2026-12-09T04:00:00Z')), false);
  assert.equal(releasedBy('2026-12-09', new Date('2026-12-09T06:00:00Z')), true);
  assert.equal(releasedBy(null, wed), false);
});

test('New Comic Day is the Wednesday on or before', () => {
  assert.equal(comicDay(new Date('2026-12-09T23:00:00Z')), '2026-12-09');
  assert.equal(comicDay(new Date('2026-12-11T10:00:00Z')), '2026-12-09');
  assert.equal(comicDay(new Date('2026-12-08T10:00:00Z')), '2026-12-02');
});

test('only a finished job\'s own folder in the comics category is ever removed', async () => {
  process.env.DATABASE_URL ||= 'postgres://unused:unused@127.0.0.1:1/unused';
  process.env.JWT_SECRET ||= 'test-secret-at-least-16-chars';
  process.env.CONFIG_DIR ||= '/tmp/uchiyomi-test-config';
  const { isJobFolder } = await import('../src/lib/comics');
  assert.equal(isJobFolder('/data/usenet/complete/comics/Batman 016 (2026)', 'comics'), true);
  assert.equal(isJobFolder('/data/usenet/complete/comics', 'comics'), false);
  assert.equal(isJobFolder('/data/usenet/complete/tv/Show', 'comics'), false);
  assert.equal(isJobFolder('/comics/x', 'comics'), false);
  assert.equal(isJobFolder('/data/usenet/complete/comics/..', 'comics'), false);
});

test("SABnzbd's path is mapped onto this container's mount", async () => {
  const { mapPath } = await import('../src/lib/comics/sources/usenet');
  assert.equal(mapPath('/data/usenet/complete/comics/X', '/data/usenet', '/usenet'), '/usenet/complete/comics/X');
  assert.equal(mapPath('/data/usenetother/X', '/data/usenet', '/usenet'), '/data/usenetother/X');
  assert.equal(mapPath('/data/usenet/X', null, null), '/data/usenet/X');
});

test('a store date reads as its day whether it came as text or as the Date node-pg makes of a date column', async () => {
  const { ymd, releasedBy } = await import('../src/lib/comics/schedule');
  assert.equal(ymd('2025-03-26'), '2025-03-26');
  assert.equal(ymd('2025-03-26T00:00:00Z'), '2025-03-26');
  // node-pg: new Date(year, month, day) -- local midnight of the stored day, in whatever zone the server runs.
  assert.equal(ymd(new Date(2025, 2, 26)), '2025-03-26');
  assert.equal(ymd(new Date('nope')), null);
  assert.equal(ymd(42), null);
  const now = new Date('2026-12-12T12:00:00Z');
  assert.equal(releasedBy(new Date(2025, 2, 26), now), true, 'a Date from the database is a date, not a crash');
  assert.equal(releasedBy(new Date(2026, 11, 16), now), false);
  assert.equal(releasedBy(null, now), false);
});
