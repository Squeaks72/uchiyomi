// Matching a SHORT series -- one listing fewer than MIN_HAVE (3) chapter numbers -- to another source's entry (2026-12-14).
//
// Why this exists: every automatic match (lib/autoFollow.ts judgeCandidate, Find other sources, a Replace run's search) lays
// the candidate's chapter numbers over the series' own and needs MIN_HAVE of them to line up; with one or two numbers any
// candidate "lines up" (every one-shot is chapter 1), so those paths refuse a short series outright (`too_few`) without
// searching. The owner's HentaiFox (EN) Replace ended `too_few` for all 34 series: a gallery source lists one chapter per
// entry. The chapter numbers prove nothing here, so a short series needs a different proof -- or a person.
//
// The rule that is safe enough to act on unattended (`sure`), every part required:
//   1. the candidate's own title is the series' title, normalised (titleMatch's key), or one of its other names exactly --
//      `same` -- or the same work once the bracketed tags a gallery title carries are taken off ("(C90) X | Y [English]
//      =LWB=" and "[Circle] X | Y (Parody) [English]" both name X and Y) -- `name`;
//   2. it is the ONLY result on that source that matches that way: two entries of one name on one site (a re-upload, a
//      different translation, a same-named one-shot) is a choice for a person;
//   3. it lists as many chapters as the series does (one for a one-shot), and with two, the same two numbers: a one-shot
//      against a 30-chapter series of the same name is another work;
//   4. the authors do not contradict each other when both sides name one, and a `name`-only match (tags stripped) needs
//      them to agree outright: the bare name of a gallery is too often shared;
//   5. a `same` match with no author on either side needs a distinctive title (SHORT_DISTINCT_KEY letters or digits):
//      "Love Panic" on two sites is not proof of anything;
//   6. (lib/oneByOne.ts) its source is in one language: on a source in every language the one entry of that name may be
//      the Japanese original of an English translation -- the same rule every automatic path keeps (`mixed: false`).
// Anything else is shown to a person as a candidate, best first (the one-by-one wizard, web/components/OneByOne.tsx).
import { normTitle } from './titleMatch';
import { MIN_HAVE } from './fill';

/** Letters and digits a title needs, normalised, to identify a work by itself when no author says so. */
export const SHORT_DISTINCT_KEY = 16;
/** Letters and digits a name needs, once its tags are off, to be matched as a name at all. */
export const SHORT_NAME_KEY = 6;

/** How a candidate's title relates to the series': best first. */
export type ShortTitle = 'same' | 'name' | 'similar';
/** Why a candidate is not sure: the first rule it failed. */
export type ShortDoubt = 'title' | 'several' | 'chapters' | 'author' | 'generic' | 'long'
  // The candidate's source lists every language together (lib/oneByOne.ts sets it): the one entry of that name may be
  // another language's -- a gallery site files the Japanese original and each translation under the same bare name.
  | 'language';

const BRACKETS = /\([^()]*\)|\[[^[\]]*\]|\{[^{}]*\}|【[^【】]*】|=[^=]*=/g;

/**
 * The names a title carries once its bracketed tags are off, each normalised: "(C90) Damashiuchi | Foul Play
 * (THE IDOLM@STER) [English] =LWB=" names `damashiuchi` and `foulplay`. Names under SHORT_NAME_KEY are left out.
 */
export function coreNames(title: string): string[] {
  const bare = title.replace(BRACKETS, ' ');
  const out = new Set<string>();
  for (const part of bare.split(/\s+\|\s+|\s+\/\s+|｜/)) {
    const n = normTitle(part);
    if (n.length >= SHORT_NAME_KEY) out.add(n);
  }
  return [...out];
}

/** The title to search a source with: the first name it carries with its tags off, or the title as it is. */
export function searchTerm(title: string): string {
  const bare = title.replace(BRACKETS, ' ').split(/\s+\|\s+|｜/)[0]?.replace(/\s+/g, ' ').trim() ?? '';
  return normTitle(bare).length >= SHORT_NAME_KEY ? bare : title.trim();
}

/** How `theirs` relates to the series' title and other names, or null when it does not. */
export function shortTitle(theirs: string, ours: { title: string; altTitles?: readonly string[] }): ShortTitle | null {
  const t = normTitle(theirs);
  if (!t) return null;
  const mine = [ours.title, ...(ours.altTitles ?? [])].map(normTitle).filter(Boolean);
  if (mine.includes(t)) return 'same';
  const theirNames = new Set(coreNames(theirs));
  const ourNames = new Set([ours.title, ...(ours.altTitles ?? [])].flatMap(coreNames));
  for (const n of theirNames) if (ourNames.has(n)) return 'name';
  for (const n of ourNames) if (t.length > 2 && (t.includes(n) || n.includes(t))) return 'similar';
  const main = normTitle(ours.title);
  return main.length > 2 && t.length > 2 && (t.includes(main) || main.includes(t)) ? 'similar' : null;
}

const authorTokens = (a: string) => a.split(/\s*(?:,|;|&|\/|\band\b|\bx\b|×)\s*/i).map(normTitle).filter((x) => x.length >= 2);
/** One name inside the other counts only from four letters on: "yd" is a whole artist name, and inside "hydra". */
const sameName = (p: string, q: string) => p === q || (Math.min(p.length, q.length) >= 4 && (p.includes(q) || q.includes(p)));

/** Do two author lines name the same person? null when either says nothing. */
export function authorsAgree(a?: string | null, b?: string | null): boolean | null {
  const x = authorTokens(a ?? '');
  const y = authorTokens(b ?? '');
  if (!x.length || !y.length) return null;
  return x.some((p) => y.some((q) => sameName(p, q)));
}

export interface ShortOurs {
  title: string;
  altTitles?: readonly string[];
  author?: string | null;
  /** The series' distinct chapter numbers. */
  numbers: readonly number[];
}
export interface ShortTheirs {
  title: string;
  author?: string | null;
  /** The candidate's distinct chapter numbers. */
  numbers: readonly number[];
  /** How many results on the candidate's source match the series' title as well as this one does (itself included). */
  alike: number;
}

/** Is the series short: under MIN_HAVE chapter numbers, so the numbering cannot judge a candidate? */
export const isShort = (numbers: readonly number[]) => new Set(numbers).size < MIN_HAVE;

/**
 * The verdict on one candidate for a short series: `sure` when every rule in the header holds, else the first that fails.
 * Pure: the caller searched and looked the candidate up.
 */
export function shortVerdict(ours: ShortOurs, theirs: ShortTheirs): { match: ShortTitle | null; sure: boolean; doubt?: ShortDoubt } {
  const match = shortTitle(theirs.title, ours);
  const fail = (doubt: ShortDoubt) => ({ match, sure: false, doubt });
  const mine = [...new Set(ours.numbers)];
  if (!isShort(mine) || !mine.length) return fail('long');
  if (match !== 'same' && match !== 'name') return fail('title');
  if (theirs.alike !== 1) return fail('several');
  const their = [...new Set(theirs.numbers)];
  if (their.length !== mine.length) return fail('chapters');
  if (mine.length > 1) {
    const whole = (xs: number[]) => xs.map((n) => Math.floor(n)).sort((p, q) => p - q).join(',');
    if (whole(mine) !== whole(their)) return fail('chapters');
  }
  const agree = authorsAgree(ours.author, theirs.author);
  if (agree === false) return fail('author');
  if (match === 'name' && agree !== true) return fail('author');
  if (match === 'same' && agree === null && normTitle(ours.title).length < SHORT_DISTINCT_KEY) return fail('generic');
  return { match, sure: true };
}

/** Order for showing candidates: sure first, then by how the title matched, then fewer doubts about chapters. */
export function candidateRank(c: { sure: boolean; match: ShortTitle | null; doubt?: ShortDoubt }): number {
  const m = c.match === 'same' ? 0 : c.match === 'name' ? 1 : c.match === 'similar' ? 2 : 3;
  return (c.sure ? 0 : 10) + m * 2 + (c.doubt === 'chapters' ? 1 : 0);
}
