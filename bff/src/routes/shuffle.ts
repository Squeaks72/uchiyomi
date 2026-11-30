// Shuffle reading (2026-11-30): one random series to read on from, for a library of many short series. The reader calls this to
// start, and again at the end of each series to find the next (web components/ShuffleNext.tsx).
//
// The pick: a series with something unread, at random; only when nothing the reader may see is left unread, any series, to start
// again. The chapter: where Keep reading would put them (lib/onDeck.ts) -- the one part-way through, else the lowest-numbered
// unfinished one -- or, for a series read to the end, its first chapter. Hidden notice chapters and deleted files are never picked,
// and only series this viewer browses (libraries, age cap, the 18+ switch) are.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, roleOf, userIdOf } from '../lib/auth';
import { one } from '../lib/db';
import { noticeBook } from '../lib/noticeChapters';
import { Params, browsable, hideAdult, viewCtxFor } from '../lib/visibility';

export interface ShufflePick { seriesId: string; bookId: string; title: string; restart: boolean }

export default async function shuffleRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authenticate);

  /** `exclude`: series ids to pass over (the ones just shuffled to), comma separated. Ignored when it would leave nothing. */
  app.get('/api/shuffle', async (req, reply) => {
    const query = z.object({ exclude: z.string().max(8000).optional(), adult: z.string().optional() }).safeParse(req.query ?? {});
    if (!query.success) return reply.code(400).send({ error: 'bad_request' });
    const uid = userIdOf(req);
    const ctx = await viewCtxFor(uid, roleOf(req), { hideAdult: hideAdult(req) });
    const exclude = (query.data.exclude ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 100);

    const pickSeries = async (unreadOnly: boolean, skip: string[]) => {
      const p = new Params();
      const uidP = p.add(uid);
      const unread = unreadOnly
        ? `AND NOT EXISTS (SELECT 1 FROM read_progress rp WHERE rp.user_id = ${uidP} AND rp.book_id = b.id AND rp.completed)` : '';
      const skipped = skip.length ? `AND NOT (s.id = ANY(${p.add(skip)}::text[]))` : '';
      return one<{ id: string; title: string }>(
        `SELECT s.id, COALESCE(o.title, s.title) AS title FROM lib_series s
           LEFT JOIN series_overrides o ON o.series_id = s.id
          WHERE ${browsable('s', ctx, p)} ${skipped}
            AND EXISTS (SELECT 1 FROM lib_books b WHERE b.series_id = s.id AND b.pruned_at IS NULL AND NOT ${noticeBook('b.id')} ${unread}
                          AND ${uidP}::uuid IS NOT NULL)
          ORDER BY random() LIMIT 1`, p.values as any[]);
    };
    // Unread before reread, and a fresh series before a repeat: the exclusion gives way first, then "unread".
    let restart = false;
    let series = await pickSeries(true, exclude) ?? (exclude.length ? await pickSeries(true, []) : null);
    if (!series) {
      restart = true;
      series = await pickSeries(false, exclude) ?? (exclude.length ? await pickSeries(false, []) : null);
    }
    if (!series) return { pick: null };

    const book = await one<{ id: string }>(
      restart
        ? `SELECT b.id FROM lib_books b LEFT JOIN book_overrides bo ON bo.book_id = b.id
            WHERE b.series_id = $1 AND b.pruned_at IS NULL AND NOT ${noticeBook('b.id')} AND $2::uuid IS NOT NULL
            ORDER BY COALESCE(bo.number, b.number), b.file LIMIT 1`
        : `SELECT COALESCE(
             (SELECT p.book_id FROM read_progress p JOIN lib_books pb ON pb.id = p.book_id AND pb.pruned_at IS NULL
               WHERE p.user_id = $2 AND p.series_id = $1 AND p.completed = false AND NOT ${noticeBook('p.book_id')}
               ORDER BY p.updated_at DESC LIMIT 1),
             (SELECT b.id FROM lib_books b LEFT JOIN book_overrides bo ON bo.book_id = b.id
               WHERE b.series_id = $1 AND b.pruned_at IS NULL AND NOT ${noticeBook('b.id')}
                 AND NOT EXISTS (SELECT 1 FROM read_progress p2 WHERE p2.user_id = $2 AND p2.book_id = b.id AND p2.completed)
               ORDER BY COALESCE(bo.number, b.number), b.file LIMIT 1)) AS id`,
      [series.id, uid]);
    if (!book?.id) return { pick: null };
    return { pick: { seriesId: series.id, bookId: book.id, title: series.title, restart } satisfies ShufflePick };
  });
}
