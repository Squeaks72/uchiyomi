// Background jobs and notifications (2026-12-02): the pure rules -- the quiet gate, the stored-clock boot delays, quiet hours,
// the catch-up's collapse, the digest merge, the BookOrbit full pass's hour, the cover-title batch's hour, panel detection's
// night. No database: the modules are imported with a placeholder DSN, and nothing here queries.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL = process.env.DATABASE_URL || process.env.TEST_DATABASE_URL || 'postgres://x:x@127.0.0.1:1/x';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-16-chars';

let runtime: typeof import('../src/lib/runtime').runtime;
let gate: typeof import('../src/lib/quietGate');
let clock: typeof import('../src/lib/jobClock');
let held: typeof import('../src/lib/notify/held');
let catchUp: typeof import('../src/lib/notify/catchUp');
let bo: typeof import('../src/lib/bookorbitSync');
let titles: typeof import('../src/lib/titleExtractionBatch');
let panels: typeof import('../src/lib/panelJob');
let reader: typeof import('../src/lib/notify/readerEmail');

before(async () => {
  ({ runtime } = await import('../src/lib/runtime'));
  gate = await import('../src/lib/quietGate');
  clock = await import('../src/lib/jobClock');
  held = await import('../src/lib/notify/held');
  catchUp = await import('../src/lib/notify/catchUp');
  bo = await import('../src/lib/bookorbitSync');
  titles = await import('../src/lib/titleExtractionBatch');
  panels = await import('../src/lib/panelJob');
  reader = await import('../src/lib/notify/readerEmail');
});

const reset = () => Object.assign(runtime, { backingUp: false, repairing: false, autofixing: false, updating: false, finishing: false, stopping: false });

test('the quiet gate names the backup, a repair or Fix everything, and a full sweep -- never the finishing sweep', () => {
  reset();
  assert.equal(gate.busyWith(), null);
  runtime.backingUp = true; assert.equal(gate.busyWith(), 'backup'); reset();
  runtime.repairing = true; assert.equal(gate.busyWith(), 'repair'); reset();
  runtime.autofixing = true; assert.equal(gate.busyWith(), 'repair'); reset();
  runtime.updating = true; assert.equal(gate.busyWith(), 'sweep');
  // Reintroduce by dropping `!runtime.finishing`: the heavy passes stop every quarter of an hour.
  runtime.finishing = true; assert.equal(gate.busyWith(), null);
  reset();
});

test('a paused pass waits out the backup and goes on; a deadline or a shutdown ends the wait', async () => {
  reset();
  runtime.backingUp = true;
  let told = '';
  const waiting = gate.waitQuiet({ pollMs: 5, onPause: (why) => { told = why; } });
  await new Promise((r) => setTimeout(r, 20));
  runtime.backingUp = false;
  assert.equal(await waiting, true, 'it goes on once the backup ends');
  assert.equal(told, 'backup', 'and said why it paused');
  runtime.repairing = true;
  assert.equal(await gate.waitQuiet({ pollMs: 5, deadline: Date.now() + 15 }), false, 'a deadline passed while waiting stops the pass');
  runtime.stopping = true;
  assert.equal(await gate.waitQuiet({ pollMs: 5 }), false, 'a shutdown stops it');
  reset();
});

test('a stamped job resumes its interval from the stored run, never before its boot slot', () => {
  const H = 3_600_000;
  const now = 10 * 24 * H;
  // Ran two hours ago: four hours of its six are left, whatever the boot.
  assert.equal(clock.firstDelay({ last: now - 2 * H, everyMs: 6 * H, slotMs: 15 * 60_000, now }), 4 * H);
  // Overdue (or never run): its slot, not at once.
  assert.equal(clock.firstDelay({ last: now - 30 * H, everyMs: 6 * H, slotMs: 15 * 60_000, now }), 15 * 60_000);
  assert.equal(clock.firstDelay({ last: null, everyMs: 6 * H, slotMs: 60 * 60_000, now }), 60 * 60_000);
  // The source check ran an hour ago: not again on this boot, but in 23 hours.
  assert.equal(clock.firstDelay({ last: now - H, everyMs: 24 * H, slotMs: clock.bootSlot('watchdog', false), now }), 23 * H);
});

test('the boot slots are spread over about two hours, and a tenth as long on desktop', () => {
  const slots = Object.values(clock.BOOT_SLOTS_MS).sort((a, b) => a - b);
  assert.equal(new Set(slots).size, slots.length, 'no two jobs share a slot');
  assert.ok(slots[slots.length - 1] <= 2 * 3_600_000 && slots[slots.length - 1] >= 90 * 60_000);
  for (let i = 1; i < slots.length; i++) assert.ok(slots[i] - slots[i - 1] >= 10 * 60_000, 'at least ten minutes apart');
  assert.equal(clock.bootSlot('pageHash', true), Math.round(clock.BOOT_SLOTS_MS.pageHash / 10));
  assert.equal(clock.bootSlot('fingerprint', true), 60_000, 'never under a minute');
});

test('quiet hours: across midnight, within a day, off, and an empty window', () => {
  const at = (h: number) => new Date(2026, 11, 2, h, 30);
  const night = { on: true, from: 22, to: 8 };
  assert.equal(held.inQuiet(night, at(23)), true);
  assert.equal(held.inQuiet(night, at(3)), true);
  assert.equal(held.inQuiet(night, at(8)), false, 'the end hour is outside');
  assert.equal(held.inQuiet(night, at(21)), false);
  assert.equal(held.inQuiet({ on: true, from: 13, to: 15 }, at(14)), true);
  assert.equal(held.inQuiet({ on: true, from: 13, to: 15 }, at(15)), false);
  assert.equal(held.inQuiet({ ...night, on: false }, at(3)), false);
  assert.equal(held.inQuiet({ on: true, from: 5, to: 5 }, at(5)), false);
  assert.deepEqual(held.quietOf({ on: true, from: 99 as never, to: null }), { on: true, from: 22, to: 8 });
});

test('the finishing sweep and the full sweep name one series once in the digest', () => {
  const merged = held.mergeLanded([
    { id: 'a', title: 'A', added: 2, numbers: [10, 11] },
    { id: 'b', title: 'B', added: 1, numbers: [3] },
    { id: 'a', title: 'A', added: 1, numbers: [11, 12] },
    { id: 'c', title: 'C', added: 0, upgraded: 2, upgradedNumbers: [4, 5] },
  ]);
  assert.equal(merged.length, 3);
  const a = merged.find((s) => s.id === 'a')!;
  assert.equal(a.added, 3);
  assert.deepEqual(a.numbers, [10, 11, 12]);
  assert.equal(merged.find((s) => s.id === 'c')!.upgraded, 2);
});

test('the catch-up collapses held chapter pushes into one, and keeps one of every other kind', () => {
  const p = (url: string, tag: string, body = 'x') => ({ title: 'T', body, url, tag });
  const one = catchUp.collapsePushes([{ p: p('/series/?id=a', 'series-a'), n: 1, kind: 'new' }]);
  assert.equal(one.length, 1, 'a single held push goes as it was');
  const same = catchUp.collapsePushes([
    { p: p('/series/?id=a', 'series-a'), n: 1, kind: 'new' },
    { p: p('/series/?id=a', 'series-a'), n: 2, kind: 'new' },
  ]);
  assert.equal(same.length, 1);
  assert.match(same[0].body, /3 new chapters while your quiet hours were on/);
  const many = catchUp.collapsePushes([
    { p: p('/series/?id=a', 'series-a'), n: 2, kind: 'new' },
    { p: p('/series/?id=b', 'upgrade-b'), n: 1, kind: 'upgrade' },
    { p: p('/admin/', 'sources', 'first') },
    { p: p('/admin/', 'sources', 'second') },
    { p: p('/profile/', 'tracker-anilist') },
  ]);
  assert.equal(many.length, 3, 'one summary, then one per other tag');
  assert.match(many[0].body, /2 new chapters, 1 chapter replaced with a better copy in 2 series/);
  assert.equal(many.find((x) => x.tag === 'sources')!.body, 'second', 'the latest of a tag');
});

test('a reader digest says new chapters and upgrades apart', () => {
  assert.equal(reader.readerDigestLine([{ id: 'a', title: 'A', added: 2 }]), 'A: 2 new chapters');
  assert.equal(reader.readerDigestLine([{ id: 'a', title: 'A', added: 0, upgraded: 1 }]), '1 chapter replaced with a better copy');
  assert.equal(reader.readerDigestLine([{ id: 'a', title: 'A', added: 1 }, { id: 'b', title: 'B', added: 0, upgraded: 3 }]),
    'A: a new chapter\n3 chapters replaced with better copies');
});

test('the BookOrbit full pass runs once a day, at or after 14:00', () => {
  const t = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
  assert.equal(bo.fullDue(0, t(2, 3)), true, 'never run: now');
  assert.equal(bo.fullDue(t(1, 14, 5), t(2, 3)), false, 'yesterday afternoon covers tonight');
  assert.equal(bo.fullDue(t(1, 14, 5), t(2, 13, 59)), false);
  assert.equal(bo.fullDue(t(1, 14, 5), t(2, 14, 0)), true, 'due at 14:00');
  assert.equal(bo.fullDue(t(2, 14, 1), t(2, 20)), false, 'once');
  assert.equal(bo.fullDue(t(1, 9), t(2, 3)), true, 'none since yesterday 14:00: due, even at night (a missed day)');
});

test('the cover-title batch runs two hours after the backup', () => {
  assert.equal(titles.coverTitleHour(3), 5);
  assert.equal(titles.coverTitleHour(23), 1, 'wrapping');
  assert.equal(titles.coverTitleHour(null), 5, 'the default backup hour');
  assert.equal(titles.coverTitleHour(30), 5);
  assert.equal(new Date(titles.nextTitleExtractionNight(new Date(2026, 11, 2, 4).getTime(), 5)).getHours(), 5);
});

test('panel detection on import arms nothing at night', () => {
  const night = () => new Date(2026, 11, 2, 23, 0);
  const day = () => new Date(2026, 11, 2, 12, 0);
  assert.equal(panels.importNight(night()), true);
  assert.equal(panels.importNight(new Date(2026, 11, 2, 6, 59)), true);
  assert.equal(panels.importNight(new Date(2026, 11, 2, 7, 0)), false);
  panels.armPanelPass(1e9, night);
  assert.equal(panels.importPassArmed(), false, 'a scan at 23:00 arms no pass');
  panels.armPanelPass(1e9, day);
  assert.equal(panels.importPassArmed(), true, 'by day it does');
});
