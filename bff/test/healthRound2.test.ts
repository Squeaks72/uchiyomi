// Health round 2 (2026-12-02), the pure parts: root-cause grouping, fingerprints, snoozes, trend, "got worse", job
// lateness and the database disk's levels. The database parts are in healthRound2.int.test.ts.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgres://unused:unused@127.0.0.1:1/unused';
process.env.JWT_SECRET ||= 'test-secret-at-least-16-chars';
process.env.CONFIG_DIR ||= '/tmp/uchiyomi-test-config';

const said = (code: string, params?: Record<string, unknown>) => ({ code, ...(params ? { params } : {}) });

async function frozenAndEngine(n: number, other = 0) {
  const { CAUSED_BY, withAll } = await import('../src/lib/healthKit');
  const { englishOf } = await import('../src/lib/said');
  const rows: any[] = [];
  for (let i = 0; i < n; i++) rows.push({ seriesId: `e${i}`, title: `Engine ${i}`, detail: 'x', key: `series:e${i}`, actions: ['find_sources'], [CAUSED_BY]: 'extension-engine' });
  for (let i = 0; i < other; i++) rows.push({ seriesId: `o${i}`, title: `Other ${i}`, detail: 'y', key: `series:o${i}` });
  const fs = [said('frozen.live', { n: n + other })];
  const frozen = withAll({
    id: 'frozen-series', title: 'Series that can no longer update', status: 'problem' as const,
    summary: englishOf(fs as any)!, summarySaid: fs as any, items: rows.slice(0, 20),
  }, rows);
  const es = [said('engine.notAnswering', { error: null })];
  const engine = {
    id: 'extension-engine', title: 'Extension engine', status: 'warn' as const,
    summary: englishOf(es as any)!, summarySaid: es as any, items: [{ title: 'Not answering', detail: 'no answer' }],
  };
  return { frozen, engine };
}

test('frozen series that wait only for the engine are folded under the engine card, which turns red', async () => {
  const { foldRootCauses } = await import('../src/lib/healthRootCause');
  const { allRows } = await import('../src/lib/healthKit');
  const { englishOf } = await import('../src/lib/said');
  const { frozen, engine } = await frozenAndEngine(373);
  const [f, e] = foldRootCauses([frozen as any, engine as any]);
  assert.equal(f.status, 'ok', 'the frozen card keeps no engine rows');
  assert.equal(allRows(f).length, 0);
  assert.deepEqual(f.rootCause && f.rootCause.check, 'extension-engine');
  assert.match(f.rootCause!.text, /^373 series wait/);
  assert.equal(f.summary, englishOf(f.summarySaid!), 'the summary says what its codes say');
  assert.equal(e.status, 'problem', 'the cause is the headline');
  assert.match(e.summary, /373 series can't get new chapters/);
  // One finding on the engine card: the engine itself. The 373 are listed for reference.
  assert.equal(e.items.filter((i: any) => !i.info).length, 1);
  assert.ok(e.items.filter((i: any) => i.seriesId).every((i: any) => i.info && !i.actions));
});

test('a frozen series with another reason stays on its card, with the count it has left', async () => {
  const { foldRootCauses } = await import('../src/lib/healthRootCause');
  const { frozen, engine } = await frozenAndEngine(10, 2);
  const [f] = foldRootCauses([frozen as any, engine as any]);
  assert.equal(f.status, 'problem');
  assert.deepEqual(f.items.map((i: any) => i.seriesId), ['o0', 'o1']);
  assert.match(f.summary, /^2 series have no working source/);
});

test('an engine off on purpose, or answering, folds nothing', async () => {
  const { foldRootCauses } = await import('../src/lib/healthRootCause');
  const { frozen, engine } = await frozenAndEngine(5);
  const off = { ...engine, status: 'ok' as const, summarySaid: [said('engine.switchedOff')] };
  const [f] = foldRootCauses([frozen as any, off as any]);
  assert.equal(f.status, 'problem');
  assert.equal(f.rootCause, undefined);
});

test('sources failing only because the solver is down go under the solver card', async () => {
  const { foldRootCauses } = await import('../src/lib/healthRootCause');
  const sources = {
    id: 'sources', title: 'Source health', status: 'warn' as const, summary: '2', summarySaid: [said('sources.affected', { n: 2 })],
    items: [
      { title: 'A', detail: 'a', sourceId: 'a', group: 'affected', state: 'failing', diagnosis: { code: 'solver_down', reason: '', fix: '' } },
      { title: 'B', detail: 'b', sourceId: 'b', group: 'affected', state: 'failing', diagnosis: { code: 'markup_drift', reason: '', fix: '' } },
    ],
  };
  const solver = {
    id: 'solver', title: 'Cloudflare helper', status: 'warn' as const, summary: 'Not answering', summarySaid: [said('solver.down', { error: null })],
    items: [{ title: 'http://x', detail: 'not answering' }],
  };
  const [s, v] = foldRootCauses([sources as any, solver as any]);
  assert.deepEqual(s.items.map((i: any) => i.sourceId), ['b']);
  assert.equal(s.status, 'warn');
  assert.equal(s.rootCause!.check, 'solver');
  assert.match(s.summary, /^1 source your series use needs a look/);
  assert.equal(v.status, 'problem');
  assert.match(v.summary, /1 source waits for it/);
});

test('fingerprints: a new finding changes them, a count inside the same findings does not', async () => {
  const { checkFingerprint, reportFingerprint } = await import('../src/lib/healthHistory');
  const c = (keys: string[], detail = 'd') => ({ id: 'sources', title: 'S', status: 'warn' as const, summary: '', items: keys.map((k) => ({ title: k, detail, key: k })) });
  assert.equal(checkFingerprint(c(['source:a'])), checkFingerprint(c(['source:a'], '4 chapters')));
  assert.notEqual(checkFingerprint(c(['source:a'])), checkFingerprint(c(['source:a', 'source:b'])));
  assert.equal(reportFingerprint([{ ...c([]), status: 'ok' }]), '');
  assert.notEqual(reportFingerprint([c(['source:a'])]), reportFingerprint([c(['source:a', 'source:b'])]));
});

test('a snoozed card reads ok with its real status beside it; a snoozed finding is info', async () => {
  const { snoozeCheck, noSnoozes, countOf } = await import('../src/lib/healthHistory');
  const card = { id: 'disk', title: 'D', status: 'problem' as const, summary: '', items: [{ title: 'x', detail: '', key: 'space:downloads' }, { title: 'y', detail: '', key: 'folder:library' }] };
  const whole = noSnoozes();
  whole.checks.set('disk', '2030-01-01T00:00:00.000Z');
  const w = snoozeCheck(card, whole);
  assert.deepEqual([w.status, w.snoozedStatus, w.snoozedUntil], ['ok', 'problem', '2030-01-01T00:00:00.000Z']);
  const one = noSnoozes();
  one.findings.set('disk', new Map([['space:downloads', '2030-01-01T00:00:00.000Z']]));
  const p = snoozeCheck(card, one);
  assert.equal(p.status, 'problem', 'another finding is still there');
  assert.equal(countOf(p), 1);
  assert.equal(p.items[0].info, true);
  const both = noSnoozes();
  both.findings.set('disk', new Map([['space:downloads', 'x'], ['folder:library', 'x']]));
  const b = snoozeCheck(card, both);
  assert.deepEqual([b.status, b.snoozedStatus], ['ok', 'problem'], 'every finding snoozed: the card reads ok');
  assert.equal(card.items[0].hasOwnProperty('info'), false, 'the stored card is not touched');
});

test('trend: a worse status is worse, then the count decides', async () => {
  const { trendOf } = await import('../src/lib/healthHistory');
  assert.equal(trendOf({ status: 'warn', count: 3 }, undefined), null);
  assert.equal(trendOf({ status: 'problem', count: 1 }, { status: 'warn', count: 9 }), 'worse');
  assert.equal(trendOf({ status: 'ok', count: 0 }, { status: 'warn', count: 1 }), 'better');
  assert.equal(trendOf({ status: 'warn', count: 4 }, { status: 'warn', count: 3 }), 'worse');
  assert.equal(trendOf({ status: 'warn', count: 3 }, { status: 'warn', count: 3 }), 'same');
});

test('"got worse": ok to warn, warn to problem, or a rise of max(3, 20%); never a first look or a better card', async () => {
  const { gotWorse, roseEnough } = await import('../src/lib/healthAlerts');
  const card = (id: string, status: 'ok' | 'warn' | 'problem', n: number) =>
    ({ id, title: id, status, summary: '', items: Array.from({ length: n }, (_, i) => ({ title: `${i}`, detail: '', key: `k${i}` })) });
  const before = new Map<string, any>([['a', { status: 'ok', count: 0 }], ['b', { status: 'warn', count: 2 }], ['c', { status: 'warn', count: 20 }], ['d', { status: 'problem', count: 5 }]]);
  const worse = gotWorse(before, { generatedAt: '', checks: [card('a', 'warn', 1), card('b', 'problem', 2), card('c', 'warn', 23), card('d', 'warn', 9), card('new', 'problem', 3)] as any });
  assert.deepEqual(worse.map((w) => w.check), ['a', 'b'], '23 of 20 is +3 but under 20%; d got better; new has no history');
  assert.equal(roseEnough(20, 24), true);
  assert.equal(roseEnough(2, 4), false);
  assert.equal(roseEnough(2, 5), true);
});

test('a job is late past 1.5 intervals, critical past 3; never run or running is fine', async () => {
  const { jobLevel } = await import('../src/lib/healthExtra');
  const H = 3600_000;
  const now = 100 * H;
  assert.equal(jobLevel({ id: 'r', name: 'r', last: now - 30 * H, everyMs: 24 * H }, now), 'ok');
  assert.equal(jobLevel({ id: 'r', name: 'r', last: now - 37 * H, everyMs: 24 * H }, now), 'warn');
  assert.equal(jobLevel({ id: 'r', name: 'r', last: now - 73 * H, everyMs: 24 * H }, now), 'problem');
  assert.equal(jobLevel({ id: 'r', name: 'r', last: now - 73 * H, everyMs: 24 * H, running: true }, now), 'ok');
  assert.equal(jobLevel({ id: 'r', name: 'r', last: null, everyMs: 24 * H }, now), 'ok');
});

test('the database disk: a warning under 15% or 20 GB, critical under 5% or 5 GB', async () => {
  const { dbSpaceLevel } = await import('../src/lib/healthExtra');
  const GB = 2 ** 30;
  assert.equal(dbSpaceLevel(155 * GB, 913 * GB), 'ok');
  assert.equal(dbSpaceLevel(100 * GB, 913 * GB), 'warn');
  assert.equal(dbSpaceLevel(19 * GB, 50 * GB), 'warn');
  assert.equal(dbSpaceLevel(40 * GB, 913 * GB), 'problem');
  assert.equal(dbSpaceLevel(4 * GB, 10 * GB), 'problem');
});
