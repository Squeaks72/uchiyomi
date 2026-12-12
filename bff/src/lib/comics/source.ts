// Western comics (fork): the "Comics" source, so a comic run is found, previewed and added the way any series is.
//
// Discover's search, the add dialog's preview and the hero's "find" all go through SourceAdapter. This one answers
// from the run databases (Metron first, ComicVine second, lib/comics/metadata.ts): a run is a series, its RELEASED
// issues are its chapters. It has no pages to offer: an issue is a finished archive somebody posted on a release site,
// found and fetched by the comics engine (lib/comics/index.ts), which can wait days for it and hand it to SABnzbd. So
// an add from this source becomes a followed run (addComicRun, below) and the updater hands its series to the engine
// (comicsUpdate) instead of listing and downloading through this adapter. getPageUrls throws to make sure nothing else
// ever tries.
//
// Registered only while Admin -> Comics is switched on with a metadata account (syncComicsSource): an install that
// never set comics up sees no empty "Comics" source in Discover.
//
// Source ids: `metron:<series id>` or `cv:<volume id>`; chapter ids `metron:<issue id>` / `cv:<issue id>`.
import { registerAdapter, unregisterAdapter, getSource } from '../sources/loader';
import type { SourceAdapter } from '../sources/types';
import { setComicsBuiltin } from '../sources/comicsSlot';
import { comicsConfig, type ComicsConfig } from './settings';
import { cvCover, providersFor, runDetails, runIssues, searchRuns } from './metadata';
import { COMICS_SOURCE, parseRunId, releasedChapters, tidyRuns, toSourceSeries } from './runSeries';

export { COMICS_SOURCE, parseRunId, runIdOf } from './runSeries';

async function ready(): Promise<ComicsConfig | null> {
  const cfg = await comicsConfig();
  return cfg.enabled && providersFor(cfg).length ? cfg : null;
}

export const comicsAdapter: SourceAdapter = {
  id: COMICS_SOURCE,
  name: 'Comics',
  lang: 'en',
  preferredOrder: 5,
  // Metron's own mark, so the Comics cards carry a badge rather than a blank tile (routes/images.ts sourceIconBytes).
  iconUrl: 'https://static.metron.cloud/static/site/img/favicon.ico',
  async search(query) {
    const cfg = await ready();
    if (!cfg || !query.trim()) return [];
    return tidyRuns(await searchRuns(cfg, query.trim()), query).map(toSourceSeries);
  },
  async getSeries(id) {
    const cfg = await ready();
    const run = parseRunId(id);
    if (!cfg || !run) return null;
    const d = await runDetails(cfg, run.provider, run.id);
    if (!d) return null;
    if (!d.cover && d.cvId) d.cover = await cvCover(cfg, d.cvId).catch(() => null);
    return toSourceSeries(d);
  },
  async listChapters(id) {
    const cfg = await ready();
    const run = parseRunId(id);
    if (!cfg || !run) return [];
    return releasedChapters(run.provider, await runIssues(cfg, run.provider, run.id));
  },
  async getPageUrls() {
    throw new Error('Comic issues are fetched by the comics engine (Comics), not page by page.');
  },
};

/** Read Admin -> Comics into the slot loadBuiltins goes by (sources/comicsSlot.ts). At boot, before the built-ins. */
export async function loadComicsFlag(): Promise<boolean> {
  const on = !!(await ready().catch(() => null));
  setComicsBuiltin(on ? comicsAdapter : null);
  return on;
}

/** Register or drop the Comics source to match Admin -> Comics, after a settings save. */
export async function syncComicsSource(): Promise<boolean> {
  const on = await loadComicsFlag();
  if (on && !getSource(COMICS_SOURCE)) registerAdapter(comicsAdapter);
  if (!on && getSource(COMICS_SOURCE)) unregisterAdapter(COMICS_SOURCE);
  return on;
}
