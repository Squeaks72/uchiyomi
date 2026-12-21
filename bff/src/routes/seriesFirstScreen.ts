/**
 * The series page's first screen in one request (fork, 2026-12-21; review item #11's leftover).
 *
 * Opening a series asked the server about 18 questions at once (the series, its chapters, the listing, versions, volumes,
 * follow state, kept copies, groups, starred chapters, talk counts, other titles, the source names…) plus the app's own
 * few. A browser talks to one server over six connections, so on a phone most of them queued behind each other, and each
 * paid its own round trip. This route answers all of them in one: it asks the real routes itself, in-process
 * (`app.inject`), as the caller, and hands back each answer as that route gave it.
 *
 * Why inject and not the library functions: every answer is byte-for-byte the one the page would have got by asking for it
 * (same 18+ rules, same private-library rules, same admin gate, same shape), and upstream can change any of those routes
 * without this file knowing. The page's own queries stay the way they are; web/lib/seriesFirstScreen.ts puts these
 * answers in their places in the cache, so a later refresh (web/lib/liveUpdates.ts) asks each route as before.
 *
 * Only the fixed list below can be asked for -- this is not a general batch endpoint. Registered from routes/personal.ts,
 * behind its `authenticate`, so the caller is signed in before anything is asked on their behalf.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';

/** The parts, by name: the URL the page itself asks (keep in step with web/lib/seriesFirstScreen.ts PARTS; a web test pins it). */
export const FIRST_SCREEN_PARTS: Record<string, (id: string) => string> = {
  series: (id) => `/api/series/${id}`,
  books: (id) => `/api/series/${id}/books?page=0&size=1000&sort=metadata.numberSort,asc`,
  listing: (id) => `/api/series/${id}/listing`,
  volumes: (id) => `/api/series/${id}/volumes`,
  subscription: (id) => `/api/series/${id}/subscription`,
  kept: (id) => `/api/series/${id}/kept`,
  groups: (id) => `/api/series/${id}/groups`,
  scanlators: (id) => `/api/admin/series/${id}/scanlators`,
  versionBlocks: (id) => `/api/admin/series/${id}/version-blocks`,
  comicsRun: (id) => `/api/admin/comics/runs/${id}`,
  stars: (id) => `/api/bookmarks?seriesId=${id}&kind=chapter`,
  comments: (id) => `/api/series/${id}/comments`,
  otherTitles: (id) => `/api/series/${id}/other-titles`,
  sources: () => '/api/sources',
  translate: () => '/api/translate',
};

// Not the versions list (`/api/series/:id/versions`): the page asks for it only once the rows are there, and it is the biggest
// answer of all (Gintama: 485 KB, 86 KB compressed with the rest). In the bundle it held the chapter rows back on a slow phone
// (measured 925 -> 1801 ms to the first row at 150 ms / 1.5 MB/s), so it stays a request of its own, after the rows.

/** The parts the chapter rows wait for: always waited for. */
const CORE = new Set(['series', 'books', 'listing']);
/** How long any other part may hold the answer back. One that takes longer is left out, and the page asks for it itself. */
export const PART_WAIT_MS = 1200;
/** A series id as the routes take it. */
const ID = /^[A-Za-z0-9_-]{1,80}$/;
/** The caller's own headers go with every inner request (auth, the 18+ choice, language); these do not. */
const DROP = new Set(['host', 'content-length', 'content-type', 'accept-encoding', 'connection', 'if-none-match', 'if-modified-since', 'transfer-encoding']);

export type PartAnswer = { status: number; body?: unknown; ms: number };

/** The ids of the parts asked for, in the table's order; unknown names are ignored. None named = every part. */
export function partsAsked(raw: unknown): string[] {
  const names = typeof raw === 'string' && raw.trim() ? new Set(raw.split(',').map((s) => s.trim())) : null;
  return Object.keys(FIRST_SCREEN_PARTS).filter((n) => !names || names.has(n));
}

/** Whether the caller asked with the 18+ reveal (`?adult=1`), read as visibility.ts reads it. */
function hideAdultAsked(req: FastifyRequest): boolean {
  const adult = (req.query as { adult?: string | string[] } | undefined)?.adult;
  return !(adult === '1' || (Array.isArray(adult) && adult.includes('1')));
}

function forwardHeaders(req: FastifyRequest): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers)) {
    if (DROP.has(k) || v === undefined) continue;
    out[k] = Array.isArray(v) ? v.join(', ') : String(v);
  }
  return out;
}

export default async function seriesFirstScreenRoutes(app: FastifyInstance) {
  app.get('/api/series/:id/first-screen', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!ID.test(id)) return reply.code(400).send({ error: 'bad_request' });
    const names = partsAsked((req.query as { parts?: unknown }).parts);
    const headers = forwardHeaders(req);
    // The 18+ reveal rides in the URL (web lib/adult.ts, bff hideAdult): the bundle's own `adult=1` goes on every inner one.
    const revealed = !hideAdultAsked(req);
    const started = Date.now();
    const ask = async (name: string): Promise<[string, string, PartAnswer]> => {
      const url = FIRST_SCREEN_PARTS[name](id);
      const t0 = Date.now();
      const asked = app.inject({ method: 'GET', url: revealed ? `${url}${url.includes('?') ? '&' : '?'}adult=1` : url, headers, remoteAddress: req.ip }).then((r) => {
        const json = /json/.test(String(r.headers['content-type'] ?? ''));
        let body: unknown;
        if (r.statusCode === 200 && json) { try { body = JSON.parse(r.payload); } catch { /* left out: the page asks itself */ } }
        return { status: body === undefined && r.statusCode === 200 ? 0 : r.statusCode, ...(body === undefined ? {} : { body }), ms: Date.now() - t0 };
      }, () => ({ status: 0, ms: Date.now() - t0 }));
      if (CORE.has(name)) return [name, url, await asked];
      const late = new Promise<PartAnswer>((res) => {
        const t = setTimeout(() => res({ status: 0, ms: Date.now() - t0 }), Math.max(0, PART_WAIT_MS - (Date.now() - started)));
        t.unref?.();
        void asked.then(() => clearTimeout(t));
      });
      return [name, url, await Promise.race([asked, late])];
    };
    const answers: Record<string, PartAnswer> = {};
    for (const [, url, a] of await Promise.all(names.map(ask))) answers[url] = a;
    reply.header('cache-control', 'private, no-store');
    return { answers, ms: Date.now() - started };
  });
}
