// The admin console's 2026-12-02 UX pass: the rules that are not one component's own test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { activityFacts, activityText, hasDetail } from '../lib/activityText';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const code = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
const slice = (src: string, from: string, to: string): string => {
  const a = src.indexOf(from);
  const b = to ? src.indexOf(to, a + from.length) : src.length;
  assert.ok(a >= 0 && b > a, `${from} … ${to} not found`);
  return src.slice(a, b);
};

test('Activity says an event as a sentence, a code it does not know readably, and keeps the JSON behind Details', () => {
  assert.equal(activityText('login.ok'), 'Signed in');
  assert.equal(activityText('series.rename_folder'), 'Renamed a series’ folder');
  assert.equal(activityText('series.title_art_refresh'), 'Series: title art refresh', 'an unknown code is blank or raw');
  assert.equal(activityFacts({ task: 'repair' }), 'task: repair');
  assert.equal(activityFacts({ source: 'mangadex', other: { x: 1 } }), 'source: mangadex');
  assert.equal(activityFacts(null), '');
  assert.equal(hasDetail({}), false);
  const feed = code(slice(read('app/admin/page.tsx'), 'function Activity()', 'function Sessions()'));
  assert.doesNotMatch(feed, /hidden min-w-0 truncate font-mono/, 'the detail is hidden on phones again');
  assert.match(feed, /\{more && open\[a\.id\] && \(/, 'the raw detail is not behind Details');
  assert.match(feed, /activityText\(a\.event\)/);
});

test('Sessions: your own session has no Revoke, and a failed revoke says so', () => {
  const s = code(slice(read('app/admin/page.tsx'), 'function Sessions()', '// `HealthItem`'));
  assert.match(s, /catch \(e\) \{ toast\(msgOf\(e, tr\('Could not revoke that session'\)\), 'error'\); \}/);
  assert.match(s, /\{s\.current \? \(/);
});

test('the dangerous Run nows ask first: Delete read chapters with its count, Find panels while panel detection is off', () => {
  const tasks = code(slice(read('app/admin/page.tsx'), 'function Tasks()', 'function DesktopBackups()'));
  assert.match(tasks, /if \(t\.id === 'cleanup' \|\| \(t\.id === 'panels' && panelsOff\)\) setAsking/);
  assert.match(tasks, /data-cleanup-due=/);
  assert.match(tasks, /<button onClick=\{\(\) => press\(t\)\}/, 'Run now runs without asking');
  assert.match(tasks, /\{!bridge\(\) && <ServerBackups \/>\}/, 'a server install has no backup list');
});

test('Members: permissions are switches, Make admin / Remove password / Revoke all tokens ask, the taking-away keys are danger keys', () => {
  const m = code(slice(read('app/admin/page.tsx'), 'function Members()', 'function HomeNetwork()'));
  assert.match(m, /<Switch on=\{on\} label=\{label\}/);
  assert.match(m, /setAsking\(\{ kind: 'tokens', u \}\)\} className="btn-key btn-key-danger" data-member-revoke-tokens/);
  assert.match(m, /api<\{ api: number; opds: number \}>\(`\/api\/admin\/users\/\$\{u\.id\}\/tokens`, \{ method: 'DELETE' \}\)/);
  assert.doesNotMatch(m, /<button onClick=\{\(\) => patch\(u, \{ role:/, 'Make admin acts without asking');
});

test('the hero offers the scan on Overview and Health only', () => {
  const hero = code(slice(read('app/admin/page.tsx'), 'function AdminHero(', 'const HERO_ART'));
  assert.match(hero, /const scanHere = !compact \|\| tab === 'health';/);
  assert.match(hero, /\{scanHere && <motion\.div/);
});

test('rows that delete, replace, merge or install keep their help in view', () => {
  const s = code(read('components/AdminSettings.tsx'));
  for (const id of ['finish-downloads', 'revision-update', 'group-upgrade', 'panels-nightly', 'panels-on-import']) {
    assert.match(s, new RegExp(`id="${id}" keepHelp`), `${id} folds its help`);
  }
  assert.match(s, /<Row id="nightly-repair" label=\{label\} status=\{status\} stacked keepHelp/);
  assert.match(s, /<Row id="delete-read" label=\{tr\('Delete read chapters'\)\} status=\{status\} keepHelp/);
  // A kept help is the whole sentence, never clamped (components/settings.tsx Help `whole`).
  assert.match(read('components/settings.tsx'), /const folded = useContext\(Folded\) && !whole;/);
  // Re-download chapters a source has revised is a Downloads row, out of the scanlation groups' editor, and searchable.
  assert.match(slice(s, 'function SchedulesSection(', 'function MaintenanceSection('), /id="revision-update"/);
  assert.doesNotMatch(slice(s, 'function ScanlatorsSection(', ''), /revision-update/);
  assert.match(read('lib/settingsIndex.admin.ts'), /id: 'revision-update', cat: 'downloads'/);
});

test('Downloads & politeness appears once', () => {
  assert.equal((code(read('components/AdminSettings.tsx')).match(/<PolitenessRow \/>/g) ?? []).length, 1);
});
