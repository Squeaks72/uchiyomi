import sharp from 'sharp';

/**
 * How much of the machine libvips may take (2026-12-21). sharp's defaults are made for a process that does nothing but images: a
 * thread per core for EVERY operation (10 on timnode) and a 50 MB / 100-item operation cache. Here images are one job among many
 * -- covers, reader pages, page hashes, edge marks -- in a container capped at 1 GiB beside the embedded Postgres, and libuv runs
 * up to four sharp operations at once, so the default meant up to forty decode threads during a pass. Measured on timnode: the
 * cache sat full at 100 items, and a pass ran the container to 120-180% CPU.
 *   SHARP_CONCURRENCY  threads per operation (default 2)
 *   SHARP_CACHE_MB     the operation cache, in MB (default 16; 0 turns it off)
 */
export function applyImageLimits(env: NodeJS.ProcessEnv = process.env): { concurrency: number; cacheMb: number } {
  const n = Number(env.SHARP_CONCURRENCY);
  const concurrency = Number.isInteger(n) && n > 0 ? n : 2;
  const c = env.SHARP_CACHE_MB === undefined || env.SHARP_CACHE_MB === '' ? NaN : Number(env.SHARP_CACHE_MB);
  const cacheMb = Number.isFinite(c) && c >= 0 ? Math.round(c) : 16;
  sharp.concurrency(concurrency);
  if (cacheMb === 0) sharp.cache(false);
  else sharp.cache({ memory: cacheMb, files: 0, items: 50 });
  return { concurrency, cacheMb };
}
