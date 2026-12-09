// The Library's address as a smart list's query (v0.61.0), and back.
//
// A smart list is a saved Library search, and the server keeps it in the Library's own URL words (bff
// lib/smartLists.ts): "Save as list" writes what is on screen, "Edit filters" opens it again, and the server answers it
// with the Library's exact search. So the condition tree lives here, in one place, for the Library page and for the
// server's port of it -- both are held to the same fixtures (web/test/fixtures/smartQueries.json).
//
// Pure, so it is unit-tested (test/v610Lists.test.ts) rather than looked for in a browser.
import { t as tr } from './i18n';
import { SORTS, naturalDir, validDir, type SortDir } from './librarySort';
import { NO_SOURCE, READ_STATES, STATUSES } from '@/components/LibraryFilters';
import { ALL_LIBRARIES, libraryIds } from './librarySelection';

/** A smart list's query: the Library URL's parameters (bff lib/smartLists.ts smartQuery, which refuses anything else). */
export interface SmartQuery {
  v: 1;
  q?: string;
  read?: 'UNREAD' | 'IN_PROGRESS' | 'READ';
  status?: string;
  genres?: string[];
  /**
   * The libraries, comma-separated (lib/librarySelection.ts): one id, as every list saved before the multi-select did, or
   * several. Absent is every library.
   */
  lib?: string;
  src?: string;
  anysrc?: string;
  /** v0.100.0 (#338): one author, by name, as the series page's link names them. */
  author?: string;
  sort: string;
  dir?: SortDir;
}

/** Build the condition tree from the URL. Empty means no condition at all, which needs no user context. */
export function conditionFrom(read: string, status: string, genres: string[], lib: string, src = '', anysrc = '', author = '') {
  const all: any[] = [];
  // One library is the one leaf it always was (and what kouchiyomi still sends); several are any of them.
  const libs = libraryIds(lib);
  if (libs.length === 1) all.push({ libraryId: { operator: 'is', value: libs[0] } });
  else if (libs.length > 1) all.push({ anyOf: libs.map((id) => ({ libraryId: { operator: 'is', value: id } })) });
  // The two source filters (bff ownedCatalog condSql): the source a series was added from, and any source
  // it reads from -- added from it, or following it as a fallback. Main source's "No source" (#149) is a condition of its
  // own, never `mainSource` with the sentinel: an older server would answer that with an empty grid, not a 400.
  if (src === NO_SOURCE) all.push({ hasMainSource: { operator: 'isFalse' } });
  else if (src) all.push({ mainSource: { operator: 'is', value: src } });
  if (anysrc) all.push({ anySource: { operator: 'is', value: anysrc } });
  if (read) all.push({ readStatus: { operator: 'is', value: read } });
  if (status) all.push({ status: { operator: 'is', value: status } });
  for (const g of genres) all.push({ genre: { operator: 'is', value: g } });
  // v0.100.0 (#338): a whole name in any of its spellings (bff lib/ownedCatalog.ts resolveAuthorNames), never `author`,
  // which matches any fragment of the line ("Oh" inside "John Oh").
  if (author) all.push({ authorName: { operator: 'is', value: author } });
  return all.length ? { allOf: all } : undefined;
}

/** The condition tree of a saved query: what the Library asked when it was saved. */
export const conditionOfQuery = (q: SmartQuery) =>
  conditionFrom(q.read ?? '', q.status ?? '', q.genres ?? [], q.lib ?? '', q.src ?? '', q.anysrc ?? '', q.author ?? '');

const READS = new Set(['UNREAD', 'IN_PROGRESS', 'READ']);
const validSort = (v: unknown): v is string => typeof v === 'string' && SORTS.some((s) => s.key === v);

/**
 * The shelf on screen as a query: the URL's filters and search, and the order in force -- `shown`, the page's own
 * order and direction, which may be the account's saved default rather than anything in the URL. A direction is kept
 * only when it runs against the order's own, as the Library's address keeps it. `shown.lib` is the libraries on screen
 * ([] every one): with no `lib` in the address they are the ones visible by default, and a list saved from that shelf
 * keeps exactly those (lib/librarySelection.ts).
 */
export function queryOfParams(params: URLSearchParams, shown?: { sort?: string; dir?: SortDir; lib?: string[] }): SmartQuery {
  const get = (k: string) => (params.get(k) || '').trim();
  const sort = validSort(shown?.sort) ? shown!.sort! : validSort(get('sort')) ? get('sort') : SORTS[0].key;
  const dir = shown?.dir ?? (validDir(get('dir')) ? (get('dir') as SortDir) : undefined);
  const natural = naturalDir(SORTS.find((s) => s.key === sort)!);
  const genres = get('genres').split(',').map((g) => g.trim()).filter(Boolean);
  const read = get('read');
  const lib = (shown?.lib ?? libraryIds(get('lib'))).join(',');
  return {
    v: 1,
    ...(get('q') ? { q: get('q') } : {}),
    ...(READS.has(read) ? { read: read as SmartQuery['read'] } : {}),
    ...(get('status') ? { status: get('status') } : {}),
    ...(genres.length ? { genres } : {}),
    ...(lib ? { lib } : {}),
    ...(get('src') ? { src: get('src') } : {}),
    ...(get('anysrc') ? { anysrc: get('anysrc') } : {}),
    ...(get('author') ? { author: get('author') } : {}),
    sort,
    ...(dir && dir !== natural ? { dir } : {}),
  };
}

/** The Library showing a query, and -- for its owner's Edit filters -- which list it came from (`list`). */
export function libraryHref(q: SmartQuery, listId?: string): string {
  const p = new URLSearchParams();
  if (q.q) p.set('q', q.q);
  if (q.read) p.set('read', q.read);
  if (q.status) p.set('status', q.status);
  if (q.genres?.length) p.set('genres', q.genres.join(','));
  // No library in a query is every library, which the address has to say on purpose: without `lib` the Library starts
  // with only the libraries visible by default.
  p.set('lib', q.lib || ALL_LIBRARIES);
  if (q.src) p.set('src', q.src);
  if (q.anysrc) p.set('anysrc', q.anysrc);
  if (q.author) p.set('author', q.author);
  p.set('sort', q.sort);
  if (q.dir) p.set('dir', q.dir);
  if (listId) p.set('list', listId);
  return `/library?${p.toString()}`;
}

/** Two queries ask for the same shelf. */
export const sameQuery = (a: SmartQuery | null | undefined, b: SmartQuery | null | undefined): boolean =>
  !!a && !!b && JSON.stringify(normal(a)) === JSON.stringify(normal(b));
const normal = (q: SmartQuery) => [q.q ?? '', q.read ?? '', q.status ?? '', (q.genres ?? []).join(','), libraryIds(q.lib).sort().join(','), q.src ?? '', q.anysrc ?? '', q.author ?? '', q.sort, q.dir ?? ''];

/**
 * A name for a new list, from what it narrows by: the search in quotes, the reading state, the status, the genres, the
 * library, the source and the author, in the reader's words ("“solo”", "Not started · Romance", "by Chugong"); with
 * nothing narrowing, the order itself ("Most popular"). The names of a library and a source are the page's to give, as
 * its chips show them. At most 120 characters, the server's limit for a name.
 */
export function suggestListName(q: SmartQuery, names: { lib?: (id: string) => string; source?: (id: string) => string } = {}): string {
  const parts: string[] = [];
  if (q.q) parts.push(`“${q.q}”`);
  const read = READ_STATES.find((r) => r.key === q.read);
  if (read) parts.push(tr(read.label));
  const status = STATUSES.find((s) => s.key === q.status);
  if (q.status) parts.push(status ? tr(status.label) : q.status);
  parts.push(...(q.genres ?? []));
  for (const id of libraryIds(q.lib)) parts.push(names.lib?.(id) || id);
  for (const id of [q.src, q.anysrc]) if (id) parts.push(id === NO_SOURCE ? tr('No source') : names.source?.(id) || id);
  if (q.author) parts.push(tr('by {author}', { author: q.author }));
  const name = parts.length ? parts.join(' · ') : tr(SORTS.find((s) => s.key === q.sort)?.label ?? SORTS[0].label);
  return name.length > 120 ? `${name.slice(0, 119)}…` : name;
}
