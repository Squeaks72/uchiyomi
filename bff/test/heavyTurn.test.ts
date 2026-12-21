// One heavy background job at a time (lib/quietGate.ts heavyTurn), and libvips' limits (lib/imageLimits.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { heavyTurn, heavyQueued } from '../src/lib/quietGate';
import { applyImageLimits } from '../src/lib/imageLimits';

test('turns never overlap, run in the order asked, and a failed turn does not stop the next', async () => {
  let inside = 0, most = 0;
  const order: string[] = [];
  const turn = (name: string, ms: number, fail = false) => heavyTurn(async () => {
    inside++; most = Math.max(most, inside); order.push(name);
    await new Promise((r) => setTimeout(r, ms));
    inside--;
    if (fail) throw new Error(name);
    return name;
  });
  const runs = [turn('pagehash', 15), turn('panels', 5, true), turn('edgemarks', 1)];
  assert.ok(heavyQueued() >= 2, 'the later turns wait');
  const settled = await Promise.allSettled(runs);
  assert.equal(most, 1);
  assert.deepEqual(order, ['pagehash', 'panels', 'edgemarks']);
  assert.equal(settled[1].status, 'rejected');
  assert.equal((settled[2] as PromiseFulfilledResult<string>).value, 'edgemarks');
  assert.equal(heavyQueued(), 0);
});

test('libvips gets two threads per operation and a small cache by default; both can be set', () => {
  const before = { c: sharp.concurrency(), cache: sharp.cache() };
  try {
    assert.deepEqual(applyImageLimits({}), { concurrency: 2, cacheMb: 16 });
    assert.equal(sharp.concurrency(), 2);
    assert.equal(sharp.cache().memory.max, 16);
    assert.deepEqual(applyImageLimits({ SHARP_CONCURRENCY: '1', SHARP_CACHE_MB: '0' }), { concurrency: 1, cacheMb: 0 });
    assert.equal(sharp.concurrency(), 1);
    assert.equal(sharp.cache().items.max, 0);
    // Nonsense falls back to the defaults rather than to libvips' own.
    assert.deepEqual(applyImageLimits({ SHARP_CONCURRENCY: 'lots', SHARP_CACHE_MB: '-3' }), { concurrency: 2, cacheMb: 16 });
  } finally {
    sharp.concurrency(before.c);
    sharp.cache({ memory: before.cache.memory.max, files: before.cache.files.max, items: before.cache.items.max });
  }
});
