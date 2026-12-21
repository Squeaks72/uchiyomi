// Review #4 (2026-12-21): a cover whose bytes are an HTML page went to librsvg as SVG, and under parallel thumbnails
// libvips crashed the whole server. Only raster images reach sharp now.
import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { rasterFormatOf, assertRaster, svgLane } from '../src/lib/imageSniff';
import { thumbWebp } from '../src/routes/images';

const png = () => sharp({ create: { width: 4, height: 4, channels: 3, background: '#808080' } }).png().toBuffer();

test('raster formats are known by their first bytes, an HTML page or an SVG is not', async () => {
  assert.equal(rasterFormatOf(await png()), 'png');
  assert.equal(rasterFormatOf(await sharp(await png()).jpeg().toBuffer()), 'jpeg');
  assert.equal(rasterFormatOf(await sharp(await png()).webp().toBuffer()), 'webp');
  assert.equal(rasterFormatOf(await sharp(await png()).gif().toBuffer()), 'gif');
  assert.equal(rasterFormatOf(Buffer.from('<!DOCTYPE html><html lang=en-US><head>')), null);
  assert.equal(rasterFormatOf(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.equal(rasterFormatOf(Buffer.alloc(3)), null);
  assert.throws(() => assertRaster(Buffer.from('<!DOCTYPE html><html>')), (e: any) => e.statusCode === 502);
});

test('a thumbnail of an HTML body is refused before sharp decodes it', async () => {
  // Reintroduce by dropping assertRaster from thumbWebp: sharp is reached, and its "corrupt header" is not this 502.
  await assert.rejects(thumbWebp(Buffer.from('<!DOCTYPE html><html lang=en-US><head><meta charset="UTF-8">'.repeat(20)), 400, 72),
    (e: any) => e.notImage === true);
  assert.ok((await thumbWebp(await png(), 400, 72)).length > 0);
});

test('the server\'s own SVGs are drawn one at a time', async () => {
  let running = 0, most = 0;
  await Promise.all(Array.from({ length: 6 }, () => svgLane(async () => {
    running++; most = Math.max(most, running);
    await new Promise((r) => setTimeout(r, 5));
    running--;
  })));
  assert.equal(most, 1);
});
