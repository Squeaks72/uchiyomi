// Western comics (fork): what a release NAME says -- the series, the issue, the year, the kind of book and the
// scan's tags -- and whether a release is the issue a person is waiting for.
//
// Every release source names a comic its own way, and the same scene name arrives in all of them:
//   GetComics post        "Red Sonja – She-Devil with a Sword #8 (2026)", "Hercules Vol. 1 – The Monster Hunter (TPB) (2026)"
//   file / Usenet         "Batman 016 (2026) (Digital) (Subrosa-DCP).cbz", "Batman_016_(2026)_(digital)_(Subrosa-DCP).cbz"
//   Libgen                "Absolute Batman 016 (2026) (Digital) (Shan-Empire) 0day\0-Day Week of 2026.01.26 1988x3056px"
//   Internet Archive      "Star Wars 050 ( 2024) ( Digital) ( Kileko Empire)"
//   a run's own year      "Batman (2016) 050 (2018) (Digital)"
// so one parser reads them all, and one scorer decides. Pure: no I/O, no clock -- test/comicsParse.test.ts.

export type ComicKind = 'issue' | 'annual' | 'special' | 'tpb' | 'pack';

export interface ParsedRelease {
  /** The series as written, without the issue number, the year or the tags. */
  series: string;
  /** The issue number, normalised (`016` -> `16`, `½` -> `0.5`); null for a trade or a pack. */
  number: string | null;
  /** A range a single file claims (`001-050`), both ends normalised. */
  range: [string, string] | null;
  /** The trade's volume (`Vol. 1`), when it is one. */
  volume: number | null;
  /** The first year in the name that is not the run's own year: the issue's cover year. */
  year: number | null;
  /** A year written between the series and the number (`Batman (2016) 050`): the year the run started. */
  runYear: number | null;
  kind: ComicKind;
  /** The parenthesised tags, lower case, years left out: `digital`, `zone-empire`, `of 6`, `webrip`, `c2c`. */
  tags: string[];
  /** The archive's extension when the name carries one. */
  ext: string | null;
}

const EXT = /\.(cbz|cbr|cb7|zip|rar|pdf|epub)$/i;
const YEAR = /^(19[3-9]\d|20[0-4]\d)$/;
const TPB_TAG = /^(tpb|hc|hardcover|omnibus|deluxe edition|graphic novel|gn|collection|compendium|absolute edition|trade paperback)$/;
const PACK = /\b(weekly pack|0-?day week|week of \d{4}|\d{4}\.\d{2}\.\d{2} weekly)\b/i;
const NUMBER = String.raw`(?:\d+(?:\.\d+)?(?:\.[A-Za-z]+)?[a-zA-Z]?|½)`;

/** `016` -> `16`, `0.50` -> `0.5`, `½` -> `0.5`, `1.MU` -> `1.mu`; anything else lower-cased as it is. */
export function normNumber(raw: string): string {
  const s = raw.trim().toLowerCase().replace(/^#/, '');
  if (s === '½' || s === '1/2') return '0.5';
  const m = /^0*(\d+)(\.\d+)?(.*)$/.exec(s);
  if (!m) return s;
  const frac = m[2] ? m[2].replace(/0+$/, '') : '';
  return `${m[1]}${frac === '.' ? '' : frac}${m[3]}`;
}

/** A series name compared loosely: case, `&`/`and`, a leading "The", punctuation, accents and spacing never count. */
export function normSeries(raw: string): string {
  return raw
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/^the /, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Read a release name into its parts. Never throws; an unreadable name comes back with `series` = the name. */
export function parseRelease(raw: string): ParsedRelease {
  let s = String(raw || '');
  // Libgen appends the pack folder it came from after a backslash; a path names the file last.
  s = s.split('\\')[0].replace(/\s+0-?day$/i, '');
  s = s.split('/').pop() || s;
  const extM = EXT.exec(s);
  const ext = extM ? extM[1].toLowerCase() : null;
  if (extM) s = s.slice(0, extM.index);
  if (!/\s/.test(s) && /[_.]/.test(s)) s = s.replace(/[_.]/g, ' ');
  else s = s.replace(/_/g, ' ');
  s = s.replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();

  const pack = PACK.test(s);

  // Tags: everything in () or []. The core is the text before the first tag -- unless that tag is a year with the
  // issue number still to come after it, which names the run ("Batman (2016) 050 (2018)") and is read through.
  const tags: string[] = [];
  let year: number | null = null;
  let runYear: number | null = null;
  let kind: ComicKind = 'issue';
  const found: { start: number; end: number; tag: string }[] = [];
  const tagRe = /[([]\s*([^)\]]*?)\s*[)\]]/g;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(s))) found.push({ start: m.index, end: m.index + m[0].length, tag: m[1].toLowerCase().replace(/\s+/g, ' ').trim() });
  let core = found.length ? s.slice(0, found[0].start) : s;
  let from = 0;
  if (found.length && YEAR.test(found[0].tag)) {
    const after = s.slice(found[0].end, found[1] ? found[1].start : undefined);
    if (new RegExp(`(?:#|^|\\s)${NUMBER}\\s*(?:-.*)?$`).test(after.trim()) && /\S/.test(core)) {
      runYear = Number(found[0].tag);
      core = `${core} ${after}`;
      from = 1;
    }
  }
  for (const f of found.slice(from)) {
    if (YEAR.test(f.tag)) { if (year === null) year = Number(f.tag); continue; }
    if (TPB_TAG.test(f.tag)) kind = 'tpb';
    if (f.tag) tags.push(f.tag);
  }
  if (!core.trim()) core = s.replace(tagRe, ' ');
  core = core.replace(/\s+/g, ' ').trim();

  // Volume of a trade: "Vol. 1", "Volume 2", "v03" -- and anything after it is the trade's subtitle.
  let volume: number | null = null;
  const volM = /\b(?:vol(?:ume)?\.?|v)\s*0*(\d{1,3})\b(.*)$/i.exec(core);
  if (volM && !/#/.test(volM[2])) {
    volume = Number(volM[1]);
    core = core.slice(0, volM.index).trim();
    if (kind === 'issue') kind = 'tpb';
  }

  // The issue number: after a '#', else the last bare number (a range "001-050" is kept whole).
  let number: string | null = null;
  let range: [string, string] | null = null;
  const rangeM = new RegExp(`(?:#\\s*|\\s)(${NUMBER})\\s*-\\s*#?(${NUMBER})\\s*$`).exec(core);
  const hashM = new RegExp(`#\\s*(${NUMBER})`).exec(core);
  const bareM = new RegExp(`(?:^|\\s)(${NUMBER})\\s*$`).exec(core);
  if (rangeM && !/\s-\s/.test(rangeM[0].trim().replace(/^#/, ''))) {
    range = [normNumber(rangeM[1]), normNumber(rangeM[2])];
    core = core.slice(0, rangeM.index).trim();
  } else if (hashM) {
    number = normNumber(hashM[1]);
    const rest = core.slice(hashM.index + hashM[0].length).replace(/^\s*-\s*/, '').trim();
    core = core.slice(0, hashM.index).trim();
    void rest; // a story title after the number ("#8 - The Return") is not part of the series
  } else if (bareM && kind !== 'tpb' && !/^(19|20)\d\d$/.test(bareM[1])) {
    number = normNumber(bareM[1]);
    core = core.slice(0, bareM.index).trim();
  }

  if (/\bannual\b/i.test(core)) {
    if (kind === 'issue') kind = 'annual';
    core = core.replace(/\s*\bannual\b\s*/i, ' ').trim();
  } else if (/\b(special|one-shot|one shot)\b/i.test(core) && kind === 'issue') {
    kind = 'special';
  }
  if (pack) kind = 'pack';

  const series = core.replace(/\s*[-:,]\s*$/, '').replace(/\s+/g, ' ').trim() || s;
  return { series, number, range, volume, year, runYear, kind, tags, ext };
}

/** The issue a person waits for, as the scorer needs it. */
export interface WantedIssue {
  /** The run's name and any other names it goes by. */
  names: string[];
  /** The year the run started (`Batman (2016)`), when known. */
  runYear: number | null;
  /** The issue number, as normNumber writes it. */
  number: string;
  /** The year on the cover / store date, when known. */
  year: number | null;
  /** Annual / special / issue. A trade is wanted through `volume`. */
  kind: 'issue' | 'annual' | 'special' | 'tpb';
  volume?: number | null;
}

export interface Verdict {
  /** 0 = not this issue. 100 and above = this issue; higher is a better copy. */
  score: number;
  /** Why, in a few words, for the issue's history. */
  reason: string;
}

/** The lowest score that is this issue. */
export const MATCH_SCORE = 100;

/**
 * Is `release` the wanted issue, and how good a copy is it? A different series, number or kind, a pack, a variant-only
 * file or a year far from both the run and the cover is a 0 with the reason; everything else scores 100 plus the
 * copy's quality (digital over webrip over scan, CBZ over CBR over PDF).
 */
export function scoreRelease(release: ParsedRelease | string, want: WantedIssue): Verdict {
  const r = typeof release === 'string' ? parseRelease(release) : release;
  if (r.kind === 'pack') return { score: 0, reason: 'a pack of many issues' };
  const names = want.names.map(normSeries).filter(Boolean);
  const series = normSeries(r.series);
  const yearless = (n: string) => n.replace(/\b(19|20)\d\d\b/g, '').replace(/\s+/g, ' ').trim();
  if (!names.some((n) => n === series || yearless(n) === yearless(series))) return { score: 0, reason: `another series ("${r.series}")` };
  const wantTpb = want.kind === 'tpb';
  if (wantTpb !== (r.kind === 'tpb')) return { score: 0, reason: wantTpb ? 'single issue, not the trade' : 'a trade, not the issue' };
  if (wantTpb) {
    if (want.volume != null && r.volume !== want.volume) return { score: 0, reason: `volume ${r.volume ?? '?'}, not ${want.volume}` };
  } else {
    if (r.range) return { score: 0, reason: `a run of issues ${r.range[0]}-${r.range[1]}` };
    if (r.number === null) return { score: 0, reason: 'no issue number' };
    if (r.number !== want.number) return { score: 0, reason: `issue ${r.number}, not ${want.number}` };
    const annualR = r.kind === 'annual';
    if (annualR !== (want.kind === 'annual')) return { score: 0, reason: annualR ? 'the annual, not the issue' : 'the issue, not the annual' };
  }
  let score = MATCH_SCORE;
  const notes: string[] = [];
  if (r.year !== null) {
    const near = [want.year, want.runYear].filter((y): y is number => y !== null);
    if (near.length && !near.some((y) => Math.abs(y - r.year!) <= 1)) return { score: 0, reason: `dated ${r.year}, another run` };
    if (want.year !== null && r.year === want.year) { score += 20; notes.push('year'); }
    else if (near.length) score += 10;
  }
  if (r.runYear !== null && want.runYear !== null && r.runYear !== want.runYear) return { score: 0, reason: `the ${r.runYear} run` };
  const tags = r.tags.join(' ');
  if (/\bdigital\b/.test(tags)) { score += 15; notes.push('digital'); }
  else if (/\bwebrip\b/.test(tags)) { score += 8; notes.push('webrip'); }
  else if (/\b(c2c|scan|paper)\b/.test(tags)) { score += 2; notes.push('scan'); }
  if (/\bvariant\b/.test(tags)) { score -= 15; notes.push('variant'); }
  if (/\b(mobile|digital-mobile)\b/.test(tags)) score -= 3;
  if (r.ext === 'cbz') score += 3;
  else if (r.ext === 'cbr') score += 2;
  else if (r.ext === 'pdf') { score -= 10; notes.push('pdf'); }
  return { score: Math.max(score, MATCH_SCORE), reason: notes.length ? notes.join(', ') : 'match' };
}

/** The text to search a source with for an issue: "Batman 16 2026", "Batman Annual 1", "Saga Vol 1". */
export function searchText(want: WantedIssue, opts: { pad?: number; year?: boolean } = {}): string {
  const name = want.names[0] || '';
  if (want.kind === 'tpb') return `${name}${want.volume != null ? ` Vol ${want.volume}` : ''}`.trim();
  const n = /^\d+$/.test(want.number) && opts.pad ? want.number.padStart(opts.pad, '0') : want.number;
  const annual = want.kind === 'annual' ? ' Annual' : '';
  const y = opts.year !== false && want.year ? ` ${want.year}` : '';
  return `${name}${annual} ${n}${y}`.trim();
}

/** Tags that say how a release was made, not who made it. */
const NOT_A_GROUP = /^(digital|webrip|web-rip|web|scan|scans|c2c|f|f\d|hd|hq|fixed|repack|ctc|noads|no ads|of \d+|\d+p|\d{4}|\d{4}-\d{2}(-\d{2})?|cbz|cbr|pdf|english|eng)$/i;

/**
 * The group that released a comic -- the last parenthesised tag of its name that is not a year or a format word:
 * `Absolute Martian Manhunter 012 (2026) (Digital) (F) (Shan-Empire)` -> `Shan-Empire`. What the series page shows
 * as a chapter's group, as it shows a manga chapter's scanlator. Null when the name says none (GetComics' "#50 (2024)").
 */
export function releaseGroup(raw: string): string | null {
  const tags = [...String(raw || '').matchAll(/\(([^()]{1,60})\)|\[([^[\]]{1,60})\]/g)].map((m) => (m[1] ?? m[2]).trim());
  for (let k = tags.length - 1; k >= 0; k--) {
    const t = tags[k].replace(/\.(cbz|cbr|pdf)$/i, '').trim();
    if (t && !NOT_A_GROUP.test(t) && /[a-z]/i.test(t)) return t;
  }
  return null;
}
