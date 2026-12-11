// The comic release sources, in the admin's order (comic_settings.source_order, the switched-off ones left out).
import type { ComicsConfig, SourceName } from '../settings';
import { sourceReady } from '../settings';
import { getcomics } from './getcomics';
import { archive } from './archive';
import { libgen } from './libgen';
import { usenet } from './usenet';
import type { ReleaseSource } from './types';

export function sourceFor(cfg: ComicsConfig, name: SourceName): ReleaseSource {
  switch (name) {
    case 'getcomics': return getcomics;
    case 'archive': return archive;
    case 'libgen': return libgen(cfg);
    case 'usenet': return usenet(cfg);
  }
}

/** The sources to ask, in order: switched on and set up. */
export function sourcesFor(cfg: ComicsConfig): ReleaseSource[] {
  return cfg.order.filter((s) => sourceReady(cfg, s)).map((s) => sourceFor(cfg, s));
}

export type { Candidate, Fetched, Polled, ReleaseSource } from './types';
