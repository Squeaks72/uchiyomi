// The impossible-number card's one exception (2026-12-14): a year-numbered annual or special of a western comic.
// Absolute Wonder Woman's "#Annual 2026" is chapter 2026 among 1 to 26, and was reported as a scraping accident.
// Reintroduce by dropping yearNumberedIssue from pastLimitBooks (lib/libraryNumbers.ts): the Health int test
// "a year-numbered annual is no impossible number" finds the annual on the card again.
import test from 'node:test';
import assert from 'node:assert/strict';

// lib/libraryNumbers imports the pool, which never connects unless a query runs; config wants these set.
process.env.JWT_SECRET ||= 'test-secret-at-least-16-chars';
process.env.DATABASE_URL ||= 'postgres://unused:unused@127.0.0.1:1/unused';
const load = async () => (await import('../src/lib/libraryNumbers')).yearNumberedIssue;

const NOW = new Date('2026-12-14T12:00:00Z');

test('a year-numbered annual or special is accepted on a western comic, or when its name says so', async () => {
  const yearNumberedIssue = await load();
  assert.equal(yearNumberedIssue(2026, ['Chapter 2026', '#Annual 2026'], false, NOW), true, 'the annual, by its name');
  assert.equal(yearNumberedIssue(2026, ['Chapter 2026'], true, NOW), true, 'a comic run numbers by year with no word for it');
  assert.equal(yearNumberedIssue(1999, ['Holiday Special 1999'], false, NOW), true);
  assert.equal(yearNumberedIssue(2025, ['One-Shot 2025'], false, NOW), true);
  assert.equal(yearNumberedIssue(2027, ['Annual 2027'], false, NOW), true, 'next year: an annual solicited ahead');
});

test('anything else past the limit is still impossible', async () => {
  const yearNumberedIssue = await load();
  assert.equal(yearNumberedIssue(2024, ['Chapter 2024'], false, NOW), false, 'a manga\'s bare year-like number has no annual signal');
  assert.equal(yearNumberedIssue(9999, ['Annual'], true, NOW), false, 'not a year');
  assert.equal(yearNumberedIssue(10000, ['Chapter 10000'], true, NOW), false);
  assert.equal(yearNumberedIssue(2028, ['Annual 2028'], true, NOW), false, 'two years ahead is no year anyone publishes in');
  assert.equal(yearNumberedIssue(1899, ['Annual'], true, NOW), false);
  assert.equal(yearNumberedIssue(2026.5, ['Annual'], true, NOW), false, 'a year is a whole number');
  assert.equal(yearNumberedIssue(2026, ['Specialist Chapter 2026', null, undefined], false, NOW), false, 'a whole word, not a prefix');
});
