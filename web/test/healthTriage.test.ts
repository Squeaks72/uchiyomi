// Health, attention first (2026-12-02): the order, the folds, how a card leads, "Last night", the report's age, and the
// banner's fingerprint dismissal (lib/healthTriage.ts, lib/healthAlert.ts, components/HealthTriage.tsx).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  backupGated, historyLine, impactLine, isSnoozed, isStale, lastNight, levelOf, needsLook, nightMissed, rootCauseOf,
  sinceText, staleText, trendChip, triage, IMPACT, type NightRun,
} from '../lib/healthTriage';
import { bannerWanted, prunedSeen, seenValue, staleWanted, type HealthSummary } from '../lib/healthAlert';
import { CHECK_TITLES } from '../lib/healthCopy';
import type { HealthCheck, HealthItem } from '../lib/types';

const read = (f: string) => readFileSync(join(__dirname, '..', f), 'utf8');
const item = (o: Partial<HealthItem> = {}): HealthItem => ({ title: 't', detail: 'd', ...o });
const check = (id: string, status: HealthCheck['status'], o: Partial<HealthCheck> = {}): HealthCheck => ({
  id, title: id, status, summary: '', items: status === 'ok' ? [] : [item()], ...o,
});
const NOW = Date.parse('2026-12-02T12:00:00Z');
const ago = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

test('attention first: problem, then warn, then info-only; ok and snoozed cards fold away', () => {
  const checks = [
    check('update', 'ok'),
    check('duplicates', 'warn'),
    check('files', 'warn', { items: [item({ info: true })] }),
    check('disk', 'ok'),
    check('chapter-gaps', 'problem'),
    check('trackers', 'warn', { snoozedUntil: new Date(NOW + 86_400_000).toISOString() }),
  ];
  const t = triage(checks, NOW);
  assert.deepEqual(t.attention.map((c) => c.id), ['chapter-gaps', 'duplicates', 'files']);
  assert.deepEqual(t.ok.map((c) => c.id), ['update', 'disk'], 'the OK cards keep the server\'s order inside their fold');
  assert.deepEqual(t.snoozed.map((c) => c.id), ['trackers']);
  assert.equal(levelOf(checks[2]), 'info', 'a card whose every row is for reference is a note, after the warnings');
});

test('among equals, the cards that need you come before the ones tonight\'s repair will fix', () => {
  const t = triage([
    check('short-chapters', 'warn', { nightlyFixes: true }),
    check('numbering', 'warn'),
    check('chapter-failures', 'problem', { nightlyFixes: true }),
  ], NOW);
  // Reintroduce the plain server order: a red card the nightly takes care of would sit above an amber one that needs you
  // -- which is right (worse first), but two ambers would not be told apart.
  assert.deepEqual(t.attention.map((c) => c.id), ['chapter-failures', 'numbering', 'short-chapters']);
});

test('a card snoozed whole, which the server reads ok, goes to Snoozed with the status it had -- not among the green', () => {
  const until = new Date(NOW + 7 * 86_400_000).toISOString();
  const t = triage([check('sources', 'ok', { snoozedUntil: until, snoozedStatus: 'warn' }), check('disk', 'ok')], NOW);
  assert.deepEqual(t.snoozed.map((c) => c.id), ['sources']);
  assert.deepEqual(t.ok.map((c) => c.id), ['disk']);
  assert.match(read('components/HealthTriage.tsx'), /const own = \{ \.\.\.check, status: ownStatus\(check\) \};/, 'its lead says what it had');
});

test('a snooze that ran out is no snooze, and a snoozed card is not counted', () => {
  const past = check('sources', 'warn', { snoozedUntil: ago(1) });
  const future = check('sources', 'warn', { snoozedUntil: new Date(NOW + 3_600_000).toISOString() });
  assert.equal(isSnoozed(past, NOW), false);
  assert.equal(isSnoozed(future, NOW), true);
  assert.equal(needsLook(past, NOW), true);
  assert.equal(needsLook(future, NOW), false);
  assert.equal(isSnoozed(check('x', 'warn', { snoozedUntil: 'not a date' }), NOW), false);
});

test('an older server (no since, trend, snooze or root cause) draws the cards as before, with nothing made up', () => {
  const old = check('chapter-gaps', 'problem');
  assert.equal(sinceText(old), null);
  assert.equal(trendChip(old), null);
  assert.equal(rootCauseOf(old, [old]), null);
  assert.equal(isSnoozed(old), false);
  assert.deepEqual(triage([old, check('disk', 'ok')]).attention.map((c) => c.id), ['chapter-gaps']);
  const tsx = read('components/HealthTriage.tsx');
  assert.match(tsx, /export const hasHistory = \(checks: readonly HealthCheck\[\]\): boolean => checks\.some\(\(c\) => 'since' in c \|\| 'snoozedUntil' in c\)/,
    'the snooze keys and the history ask need a server that keeps history');
  assert.match(tsx, /\.catch\(\(\) => \[\] as HealthHistoryRow\[\]\)/, 'a 404 from an older server is no history, not an error');
});

test('each card leads with its impact, in plain words, for every check the page knows', () => {
  for (const id of Object.keys(CHECK_TITLES)) assert.ok(IMPACT[id], `${id} has no impact line`);
  assert.equal(impactLine(check('frozen-series', 'problem')), 'These series will not get new chapters.');
  assert.equal(impactLine(check('frozen-series', 'ok')), null, 'an OK card has nothing to explain');
  assert.equal(impactLine(check('a-newer-servers-check', 'warn')), null, 'an unknown check leads with its own summary');
});

test('since, the trend as an arrow AND a word, and the root cause by its card\'s name', () => {
  const fiveHoursAgo = new Date(Date.now() - 5 * 3_600_000).toISOString();
  assert.equal(sinceText(check('x', 'warn', { since: fiveHoursAgo })), 'Since 5h ago');
  assert.equal(sinceText(check('x', 'ok', { since: ago(5) })), null);
  assert.deepEqual(trendChip(check('x', 'warn', { trend: 'worse' })), { arrow: '↑', text: 'Getting worse', tone: 'problem' });
  assert.deepEqual(trendChip(check('x', 'warn', { trend: 'better' })), { arrow: '↓', text: 'Getting better', tone: 'ok' });
  assert.equal(trendChip(check('x', 'warn', { trend: 'same' })), null, '"same" is no news');
  const engine = check('extension-engine', 'problem');
  const frozen = check('frozen-series', 'problem', { rootCause: { check: 'extension-engine', text: '373 series wait for it' } });
  assert.deepEqual(rootCauseOf(frozen, [engine, frozen]), { check: 'extension-engine', title: 'Extension engine', text: '373 series wait for it' });
});

test('the report\'s age: stale by the server\'s word, else past 7 hours by its own clock', () => {
  assert.equal(isStale({ generatedAt: ago(8), stale: false }, NOW), false, 'the server\'s word wins');
  assert.equal(isStale({ generatedAt: ago(1), stale: true }, NOW), true);
  assert.equal(isStale({ generatedAt: ago(8) }, NOW), true, 'an older server: its own clock');
  assert.equal(isStale({ generatedAt: ago(6) }, NOW), false);
  assert.equal(staleText(ago(9), NOW), 'Health hasn’t been checked for 9 hours');
  assert.equal(staleText(ago(1.2), NOW), 'Health hasn’t been checked for 1 hour');
  assert.equal(staleText(ago(75), NOW), 'Health hasn’t been checked for 3 days');
});

test('history in words a phone can read: what it was a week ago, and the 30-day high when it was higher', () => {
  const rows = [
    { at: ago(24 * 20), check: 'sources', status: 'warn' as const, count: 40 },
    { at: ago(24 * 7), check: 'sources', status: 'warn' as const, count: 12 },
    { at: ago(24), check: 'sources', status: 'warn' as const, count: 4 },
    { at: ago(24 * 7), check: 'disk', status: 'ok' as const, count: 0 },
  ];
  assert.equal(historyLine(rows, 'sources', 3, NOW), 'Was 12 a week ago · most in 30 days: 40');
  assert.equal(historyLine(rows, 'disk', 0, NOW), null, 'the same count then and now says nothing');
  assert.equal(historyLine([{ at: ago(30), check: 'sources', status: 'warn', count: 9 }], 'sources', 3, NOW), null, 'under three days of history says nothing');
  assert.equal(historyLine(undefined, 'sources', 3, NOW), null);
  // No sparkline: thirty points in 80 px are not legible at 390 px.
  assert.doesNotMatch(read('components/HealthTriage.tsx'), /<svg|<polyline|<path /);
});

const run = (o: Partial<NightRun>): NightRun => ({ id: 'r', kind: 'full', origin: 'nightly', status: 'done', startedAt: NOW - 8 * 3_600_000, finishedAt: null, ms: 60_000, ...o });

test('Last night: the newest nightly\'s runs together, the backup gate said plainly, and a missed night noticed', () => {
  const runs = [
    run({ id: 'm', origin: 'manual', startedAt: NOW - 3_600_000 }),
    run({ id: 'b', kind: 'full', startedAt: NOW - 8 * 3_600_000 + 120_000 }),
    run({ id: 'a', kind: 'autofix', startedAt: NOW - 8 * 3_600_000 }),
    run({ id: 'old', kind: 'autofix', startedAt: NOW - 32 * 3_600_000 }),
  ];
  assert.deepEqual(lastNight(runs)!.map((r) => r.id), ['a', 'b'], 'a manual run is not the nightly, nor the night before');
  assert.equal(lastNight([run({ origin: 'manual' })]), null);
  assert.equal(backupGated(lastNight(runs)!), false);
  assert.equal(backupGated([run({ result: { gate: 'backup' } })]), true);
  assert.equal(nightMissed(lastNight(runs), NOW), false);
  assert.equal(nightMissed([run({ startedAt: NOW - 31 * 3_600_000 })], NOW), true, 'the 11-18 night nobody noticed');
  const tsx = read('components/HealthTriage.tsx');
  assert.match(tsx, /<a href="#repairs" data-last-night-log/, 'the full log is Recent repairs, which opens on its hash');
  assert.match(tsx, /It ran Safe repair instead of Fix everything: the newest backup was too old to risk merges and deletes\./);
});

// ---- the banner ------------------------------------------------------------------------------------------------------

const summary = (o: Partial<HealthSummary> = {}): HealthSummary => ({
  at: new Date().toISOString(), worst: 'warn', count: 1, headline: 'Sources: 1 failing', key: 'k', checks: [], ...o,
});
const sc = (id: string, status: 'ok' | 'warn' | 'problem', fingerprint?: string, count?: number) =>
  ({ id, title: id, status, summary: '', ...(fingerprint ? { fingerprint } : {}), ...(count !== undefined ? { count } : {}) });

test('a dismissal remembers each card\'s fingerprint: a NEW finding inside an amber card brings the banner back (C5)', () => {
  const seen = seenValue(summary({ checks: [sc('sources', 'warn', 'f1', 1)] }));
  assert.match(seen, /"v":3/);
  // Reintroduce the v2 value (id:status only): a second failing source stays dismissed.
  assert.equal(bannerWanted(summary({ checks: [sc('sources', 'warn', 'f2', 2)] }), seen, '/library'), true, 'a new finding stayed quiet');
  assert.equal(bannerWanted(summary({ checks: [sc('sources', 'warn', 'f1', 1)] }), seen, '/library'), false, 'nothing new');
  const two = seenValue(summary({ checks: [sc('sources', 'warn', 'f2', 2)] }));
  assert.equal(bannerWanted(summary({ checks: [sc('sources', 'warn', 'f3', 1)] }), two, '/library'), false, 'a finding fixed is not news');
  // And the v0.48.3 guarantee holds: a card going quiet brings nothing back.
  const both = seenValue(summary({ count: 2, checks: [sc('sources', 'warn', 'f1', 1), sc('chapter-gaps', 'warn', 'g1', 3)] }));
  assert.equal(bannerWanted(summary({ checks: [sc('sources', 'warn', 'f1', 1)] }), both, '/library'), false);
});

test('fingerprints fall back: a dismissal from before them is no news, an older server compares checks as before', () => {
  const v2 = JSON.stringify({ v: 2, checks: ['sources:warn'] });
  assert.equal(bannerWanted(summary({ checks: [sc('sources', 'warn', 'f9', 4)] }), v2, '/library'), false, 'the upgrade itself brought the banner back');
  const pruned = prunedSeen(summary({ checks: [sc('sources', 'warn', 'f9', 4)] }), v2);
  assert.ok(pruned && /"fps":\{"sources":"f9"\}/.test(pruned), 'the dismissal learns the fingerprint it was missing');
  // A server with no fingerprints at all: the v2 value, compared on checks and status.
  assert.match(seenValue(summary({ checks: [sc('sources', 'warn')] })), /^\{"v":2,/);
  // A server with only the report's fingerprint: a change with as many cards finding something is news.
  const top = seenValue(summary({ fingerprint: 'R1', checks: [sc('sources', 'warn')] }));
  assert.equal(bannerWanted(summary({ fingerprint: 'R2', checks: [sc('sources', 'warn')] }), top, '/library'), true);
  assert.equal(bannerWanted(summary({ fingerprint: 'R1', checks: [sc('sources', 'warn')] }), top, '/library'), false);
});

test('the stale banner: once per report, never on the admin console, by the server\'s word or the report\'s age', () => {
  const at = new Date(Date.now() - 9 * 3_600_000).toISOString();
  assert.equal(staleWanted({ at }, null, '/library'), true);
  assert.equal(staleWanted({ at }, at, '/library'), false, 'dismissed for this report');
  assert.equal(staleWanted({ at }, null, '/admin/'), false);
  assert.equal(staleWanted({ at: new Date().toISOString() }, null, '/library'), false);
  assert.equal(staleWanted({ at: new Date().toISOString(), stale: true }, null, '/library'), true);
  const alert = read('components/HealthAlert.tsx');
  assert.match(alert, /data-health-banner-recheck/, 'the stale banner has its Re-check');
  assert.match(alert, /tr\('checked \{when\}', \{ when: relativeTime\(data\.at\) \}\)/, 'the banner says how old the report is');
});

// ---- the page ----------------------------------------------------------------------------------------------------------

const page = read('app/admin/page.tsx');
const health = page.slice(page.indexOf('function Health()'), page.indexOf('function DesktopUpdateNote()'));

test('the page: the disclosure stays the card\'s first button, the lead follows it, folded cards open when asked for', () => {
  const card = health.slice(health.indexOf('const renderCard'));
  const disclosure = card.indexOf('onClick={() => setOpen(isOpen ? null : c.id)}');
  const lead = card.indexOf('<HealthCardLead');
  assert.ok(disclosure > 0 && lead > disclosure, 'a key in the lead before the disclosure breaks the end-to-end walks');
  assert.match(health, /<FoldRow kind="ok" label=\{okRowText\(tri\.ok\.length\)\}/);
  assert.match(health, /<FoldRow kind="snoozed" label=\{snoozedRowText\(tri\.snoozed\.length\)\}/);
  assert.match(health, /const bad = checks\.filter\(\(c\) => needsLook\(c\)\)\.length;/, 'a snoozed card counts as found');
  assert.match(health, /<LastNightStrip onShow=\{showCheck\} \/>/);
  assert.match(health, /\{!rootCauseOf\(c, checks\) && c\.items\.map\(/, 'a card folded under another repeats its rows');
  // Overview's Needs attention: snoozed cards wait, the report's age is said.
  const na = page.slice(page.indexOf('function NeedsAttention('), page.indexOf('const roleText'));
  assert.match(na, /triage\(health\.checks\)\.attention/);
  assert.match(na, /<HealthAge health=\{health\} \/>/);
});

test('snooze: 1, 7 or 30 days or Unsnooze, no question, the card moves at once and comes back if the server says no', () => {
  const tsx = read('components/HealthTriage.tsx');
  assert.match(read('lib/healthTriage.ts'), /export const SNOOZE_DAYS = \[1, 7, 30\] as const;/);
  assert.match(tsx, /api<[^>]+>\(path, \{ method: 'POST', json: \{ days \} \}\)/);
  assert.match(tsx, /api<[^>]+>\(path, \{ method: 'DELETE' \}\)/);
  assert.match(tsx, /const path = `\/api\/admin\/health\/\$\{encodeURIComponent\(check\.id\)\}\/snooze`;/);
  assert.doesNotMatch(tsx, /<ConfirmDialog/, 'a snooze asks nothing');
  assert.match(tsx, /put\(days \? new Date\(Date\.now\(\) \+ days \* 86_400_000\)\.toISOString\(\) : null\);[\s\S]*?catch \(e\) \{\s*put\(before\);/,
    'the card moves before the answer, and back on a refusal');
});

test('phone rules: no motion, no text under 12 px, every line wraps', () => {
  const tsx = read('components/HealthTriage.tsx');
  assert.doesNotMatch(tsx, /\b(transition|animate-[a-z]+|duration-\d+)\b/, 'nothing moves');
  assert.doesNotMatch(tsx, /text-\[(?:[0-9]|1[01])px\]|text-3xs/, 'no text under 12 px');
  assert.doesNotMatch(tsx, /\btruncate\b|whitespace-nowrap/, 'a line that cannot wrap scrolls a 390 px phone sideways');
});
