// Panel detection in its own process (lib/panelWorker.ts): the lifecycle against a fake child, and the limits it is started with.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { ChildProcess, ForkOptions } from 'node:child_process';
import { PanelWorker } from '../src/lib/panelWorker';

class FakeChild extends EventEmitter {
  connected = true; exitCode: number | null = null; pid = 4242;
  messages: Array<{ type: string; id: number; tier?: string }> = []; kills = 0;
  send(message: { type: string; id: number }) { this.messages.push(message); return true; }
  kill() { this.kills++; this.connected = false; return true; }
  answer(boxes = 2) {
    const m = this.messages[this.messages.length - 1];
    this.emit('message', { type: 'result', id: m.id, result: { width: 10, height: 20, boxes: Array(boxes).fill({ x: 0, y: 0, w: 1, h: 1 }), textH: null, ms: 1 } });
  }
}
const asChild = (f: FakeChild) => f as unknown as ChildProcess;
const tick = () => new Promise<void>((r) => setImmediate(r));

test('a page goes to the child and its answer comes back; the child is started once', async () => {
  const fake = new FakeChild(); let spawned = 0; let opts: ForkOptions | null = null;
  const w = new PanelWorker({ spawn: (_e, o) => { spawned++; opts = o; return asChild(fake); }, rss: () => 100, idleMs: 60_000 });
  const a = w.detect(Buffer.from('a'), 'fast'); fake.answer(3);
  assert.equal((await a).boxes.length, 3);
  const b = w.detect(Buffer.from('b'), 'careful'); fake.answer(1);
  assert.equal((await b).boxes.length, 1);
  assert.equal(spawned, 1);
  assert.equal(fake.messages[1].tier, 'careful');
  // Its own limits: a small JS heap, no inspector, and none of the server's secrets in its environment.
  const o = opts as unknown as ForkOptions;
  assert.ok(o.execArgv?.includes('--max-old-space-size=128'));
  assert.ok(!o.execArgv?.some((x) => x.startsWith('--inspect')));
  assert.equal(o.env?.UCHIYOMI_PANEL_WORKER, '1');
  assert.equal(o.env?.DATABASE_URL, undefined);
  w.stop();
});

test('a child grown past its ceiling is replaced before the next page', async () => {
  const first = new FakeChild(), second = new FakeChild(), queue = [first, second];
  let rss = 900;
  const w = new PanelWorker({ spawn: () => asChild(queue.shift()!), rss: () => rss, idleMs: 60_000 });
  const a = w.detect(Buffer.from('a'), 'fast'); first.answer();
  await a; await tick();
  assert.equal(first.kills, 1, 'replaced after answering');
  assert.equal(w.recycled, 1);
  rss = 100;
  const b = w.detect(Buffer.from('b'), 'fast'); second.answer();
  await b;
  assert.equal(second.messages.length, 1, 'the next page went to the new child');
  w.stop();
});

test('an idle child is stopped, which is what gives its memory back', async () => {
  const fake = new FakeChild();
  const w = new PanelWorker({ spawn: () => asChild(fake), rss: () => 50, idleMs: 5 });
  const a = w.detect(Buffer.from('a'), 'fast'); fake.answer(); await a;
  assert.equal(w.running, true);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(w.running, false);
  assert.equal(fake.kills, 1);
});

test('a child that dies fails its page with a reason that stops a pass, and the next page starts a new one', async () => {
  const first = new FakeChild(), second = new FakeChild(), queue = [first, second];
  const w = new PanelWorker({ spawn: () => asChild(queue.shift()!), rss: () => 50, idleMs: 60_000 });
  const a = w.detect(Buffer.from('a'), 'fast');
  first.emit('exit', null, 'SIGKILL');
  // panelJob.ts stops a pass on /model|download|wasm|session|worker/ rather than failing every page after it.
  await assert.rejects(a, /panel worker stopped \(SIGKILL\)/);
  const b = w.detect(Buffer.from('b'), 'fast'); second.answer(); await b;
  // A late message from the dead child cannot answer anything.
  first.emit('message', { type: 'result', id: 99, result: {} });
  w.stop();
});

test('an error from the child fails only that page', async () => {
  const fake = new FakeChild();
  const w = new PanelWorker({ spawn: () => asChild(fake), rss: () => 50, idleMs: 60_000 });
  const a = w.detect(Buffer.from('a'), 'fast');
  fake.emit('message', { type: 'error', id: fake.messages[0].id, message: 'the page could not be read' });
  await assert.rejects(a, /could not be read/);
  assert.equal(w.running, true);
  w.stop();
});
