/**
 * What a buffer of image bytes really is, from its first bytes, before sharp sees it (2026-12-21 review #4).
 *
 * sharp picks its loader from the bytes, not from the Content-Type: a body that starts with `<` goes to librsvg as SVG. A
 * cover the engine had cached as a Cloudflare HTML page (UNDER DOCTOR, served as `image/jpg`) was parsed as XML, and
 * under a library page's parallel thumbnails libvips crashed the whole server (exit 139, twice on the review copy). So
 * covers, thumbnails and the cover colour take only the raster formats below; anything else is refused before decoding
 * and the caller falls back (a series cover to its first page), as for any cover that cannot be fetched.
 */
export type RasterFormat = 'jpeg' | 'png' | 'gif' | 'webp' | 'avif' | 'heif' | 'bmp' | 'tiff' | 'jxl';

export function rasterFormatOf(b: Buffer | Uint8Array | null | undefined): RasterFormat | null {
  if (!b || b.length < 12) return null;
  const at = (i: number, ...xs: number[]) => xs.every((x, k) => b[i + k] === x);
  const ascii = (i: number, s: string) => at(i, ...Array.from(s, (c) => c.charCodeAt(0)));
  if (at(0, 0xff, 0xd8, 0xff)) return 'jpeg';
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png';
  if (ascii(0, 'GIF87a') || ascii(0, 'GIF89a')) return 'gif';
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return 'webp';
  if (ascii(4, 'ftyp')) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
    return brand === 'avif' || brand === 'avis' ? 'avif' : 'heif';
  }
  if (ascii(0, 'BM')) return 'bmp';
  if (at(0, 0x49, 0x49, 0x2a, 0x00) || at(0, 0x4d, 0x4d, 0x00, 0x2a)) return 'tiff';
  if (at(0, 0xff, 0x0a) || at(0, 0, 0, 0, 0x0c, 0x4a, 0x58, 0x4c, 0x20)) return 'jxl';
  return null;
}

/** Throws a 502 (an upstream answer that is no picture) unless `b` is one of the raster formats above. */
export function assertRaster(b: Buffer): Buffer {
  if (!rasterFormatOf(b)) throw Object.assign(new Error('not an image'), { statusCode: 502, notImage: true });
  return b;
}

/**
 * One at a time for the SVGs this server draws itself (letter tiles, translated-text boxes): librsvg parsing in parallel
 * is the path the crash took, and these are small and rare enough to queue.
 */
let svgTail: Promise<unknown> = Promise.resolve();
export function svgLane<T>(job: () => Promise<T>): Promise<T> {
  const run = svgTail.then(job, job);
  svgTail = run.catch(() => {});
  return run;
}
