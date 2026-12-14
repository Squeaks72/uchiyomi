// Western comics (fork): the Comics source's answer to the smoke test's pages stage (SourceAdapter.wholeIssue).
//
// A comic issue has no page list: the comics engine finds a whole release and fetches it (lib/comics/index.ts). So the
// Test asks what that engine would ask -- each release source switched on and set up, searched once for the tested
// issue -- and downloads nothing, adds nothing. The verdict is about the lookup, not about the issue: a source that
// answered "nothing posted" works (the Test's issue is any run's newest, often too obscure or too new to be posted);
// only no source answering at all, or none being set up, fails the stage.
import { MATCH_SCORE, normNumber, parseRelease, scoreRelease, searchText, type WantedIssue } from './parse';
import { sourcesFor, type ReleaseSource } from './sources';
import type { ComicsConfig } from './settings';
import type { SourceChapter } from '../sources/types';

const SHORT: Record<string, string> = { getcomics: 'GetComics', archive: 'Archive', libgen: 'Libgen', usenet: 'Usenet' };
/** One release source's search, at most this long: a slow indexer is a miss, never the whole Test's wall. */
const PER_SOURCE_MS = 15_000;

/** The issue a chapter of the Comics source is, as the scorer wants it: "Batman (2016)" #16, out in 2017. */
export function wantedOfChapter(seriesTitle: string, chapter: Pick<SourceChapter, 'number' | 'publishedAt'>): WantedIssue {
  const t = seriesTitle.trim();
  const m = /^(.*?)\s*\((\d{4})\)$/.exec(t);
  const year = chapter.publishedAt ? Number(String(chapter.publishedAt).slice(0, 4)) : NaN;
  return {
    names: [m ? m[1] : t],
    runYear: m ? Number(m[2]) : null,
    number: normNumber(String(chapter.number)),
    year: Number.isFinite(year) ? year : null,
    kind: 'issue',
  };
}

function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([p, new Promise<T>((_, rej) => { timer = setTimeout(() => rej(new Error('no answer in time')), ms); })])
    .finally(() => clearTimeout(timer));
}

/** Search every ready release source once for the issue; nothing is fetched. Exported with `srcs` for its test. */
export async function lookupIssue(
  cfg: ComicsConfig, seriesTitle: string, chapter: Pick<SourceChapter, 'number' | 'publishedAt'>,
  srcs: ReleaseSource[] = sourcesFor(cfg),
): Promise<{ ok: boolean; detail: string }> {
  if (!srcs.length) return { ok: false, detail: 'No release source is switched on and set up (Admin → Comics).' };
  const want = wantedOfChapter(seriesTitle, chapter);
  const text = searchText(want);
  const answers = await Promise.all(srcs.map(async (s) => {
    const name = SHORT[s.name] ?? s.label;
    try {
      const found = await within(s.search(text), PER_SOURCE_MS);
      return { name, match: found.some((c) => scoreRelease(parseRelease(c.title), want).score >= MATCH_SCORE) };
    } catch (e) {
      return { name, error: (e as Error).message || 'error' };
    }
  }));
  const answered = answers.filter((a) => !('error' in a));
  const failed = answers.filter((a): a is { name: string; error: string } => 'error' in a);
  const errs = failed.map((a) => `${a.name}: ${a.error}`).join('; ');
  if (!answered.length) return { ok: false, detail: `No release source answered — ${errs}` };
  const found = answered.filter((a) => 'match' in a && a.match).map((a) => a.name);
  const head = found.length
    ? `"${text}" found on ${found.join(', ')}`
    : `${answered.map((a) => a.name).join(', ')} answered; "${text}" not posted`;
  return { ok: true, detail: failed.length ? `${head} (${errs})` : head };
}
