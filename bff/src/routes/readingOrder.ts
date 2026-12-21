/**
 * Reading orders (fork, review 2026-12-21 #14): chapter- and issue-level lists. lib/readingOrder.ts says what they are.
 * Registered from inside routes/personal.ts, after its `authenticate` and viewer hooks, so every route here has a signed-in
 * caller and `req.viewCtx`. A list's order is read by whoever may read the list (its owner, or the household when shared)
 * and changed by its owner only, on a hand-picked list (a smart list holds what its search finds).
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { userIdOf } from '../lib/auth';
import { one } from '../lib/db';
import { kindOf, listFor, ownListFor, type ListRow } from '../lib/lists';
import type { ViewCtx } from '../lib/visibility';
import {
  appendEntries, entriesForBooks, orderEntries, orderFor, ordersAfter, parseCbl, rematch, removeEntries, reorder, writeCbl, MAX_ENTRIES,
} from '../lib/readingOrder';

/** A .cbl is text; the biggest published ones are well under a megabyte. */
const MAX_CBL_CHARS = 4 * 1024 * 1024;

export default async function readingOrderRoutes(app: FastifyInstance) {
  const vc = (req: any): ViewCtx => req.viewCtx as ViewCtx;

  /** The owner's hand-picked list, or a 404/409 already sent. */
  const ownedList = async (req: any, reply: any): Promise<ListRow | null> => {
    const list = await ownListFor(userIdOf(req), (req.params as { id: string }).id);
    if (!list) { reply.code(404).send({ error: 'not_found' }); return null; }
    if (kindOf(list) === 'smart') {
      reply.code(409).send({ error: 'smart_list', message: 'A smart list holds what its filters find. Change its filters instead.' });
      return null;
    }
    return list;
  };

  // Import a ComicRack reading list (.cbl): a new list named as the file names it, or appended to one of the caller's own.
  // Every entry is kept, held or not; the ones the library lacks are matched again as it gains them.
  app.post('/api/collections/import-cbl', { bodyLimit: MAX_CBL_CHARS * 2 }, async (req, reply) => {
    const b = z.object({ xml: z.string().min(1).max(MAX_CBL_CHARS), collectionId: z.string().min(1).max(64).optional(), name: z.string().trim().min(1).max(200).optional() })
      .safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'bad_request', message: 'That is not a reading list file.' });
    const parsed = parseCbl(b.data.xml);
    if (!parsed || !parsed.entries.length) return reply.code(400).send({ error: 'not_cbl', message: 'That is not a reading list (.cbl) file, or it lists no issues.' });
    const uid = userIdOf(req);
    let target: { id: string; name: string } | null;
    if (b.data.collectionId) {
      const own = await ownListFor(uid, b.data.collectionId);
      if (!own) return reply.code(404).send({ error: 'not_found' });
      if (kindOf(own) === 'smart') return reply.code(409).send({ error: 'smart_list' });
      target = { id: own.id, name: own.name };
    } else {
      target = await one<{ id: string; name: string }>(
        'INSERT INTO collections (user_id, name) VALUES ($1, $2) RETURNING id, name', [uid, b.data.name ?? parsed.name]);
    }
    const r = await appendEntries(target!.id, parsed.entries, vc(req));
    return { ok: true, id: target!.id, name: target!.name, total: r.added, held: r.held, truncated: parsed.truncated, max: MAX_ENTRIES };
  });

  // The order as this viewer is shown it: every entry, which ones they may open and have read, and where Continue goes.
  app.get('/api/collections/:id/order', async (req, reply) => {
    const { id } = req.params as { id: string };
    const uid = userIdOf(req);
    const list = await listFor(uid, id);
    if (!list) return reply.code(404).send({ error: 'not_found' });
    return orderFor(list.id, vc(req), list.user_id === uid);
  });

  // The order as a .cbl, for Kavita, Komga or ComicRack (and to move it to another server).
  app.get('/api/collections/:id/order.cbl', async (req, reply) => {
    const { id } = req.params as { id: string };
    const list = await listFor(userIdOf(req), id);
    if (!list) return reply.code(404).send({ error: 'not_found' });
    const safe = list.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 60) || 'reading-list';
    return reply.header('content-type', 'application/xml; charset=utf-8')
      .header('content-disposition', `attachment; filename="${encodeURIComponent(safe)}.cbl"`)
      .send(writeCbl(list.name, await orderEntries(list.id)));
  });

  // Add chapters to the end of the order (the manga way: picked in the app). Only chapters the caller may open.
  app.post('/api/collections/:id/order', async (req, reply) => {
    const b = z.object({ bookIds: z.array(z.string().min(1).max(200)).min(1).max(2000) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'bad_request' });
    const list = await ownedList(req, reply);
    if (!list) return reply;
    const { entries, matches } = await entriesForBooks(b.data.bookIds, vc(req));
    const r = await appendEntries(list.id, entries, vc(req), matches);
    return { ok: true, added: r.added, skipped: b.data.bookIds.length - r.added };
  });

  // Look again for the entries whose chapter the library does not hold (it may have them by now).
  app.post('/api/collections/:id/order/match', async (req, reply) => {
    const list = await ownedList(req, reply);
    if (!list) return reply;
    return { ok: true, ...(await rematch(list.id, vc(req))) };
  });

  // Take entries out (by position, as GET .../order numbers them).
  app.post('/api/collections/:id/order/remove', async (req, reply) => {
    const b = z.object({ positions: z.array(z.number().int().min(0)).min(1).max(MAX_ENTRIES) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'bad_request' });
    const list = await ownedList(req, reply);
    if (!list) return reply;
    return { ok: true, removed: await removeEntries(list.id, b.data.positions) };
  });

  // Put the entries in a new order: their current positions, in the order wanted.
  app.put('/api/collections/:id/order', async (req, reply) => {
    const b = z.object({ positions: z.array(z.number().int().min(0)).min(1).max(MAX_ENTRIES) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'bad_request' });
    const list = await ownedList(req, reply);
    if (!list) return reply;
    await reorder(list.id, b.data.positions);
    return { ok: true };
  });

  // The reading orders a chapter is in, each with the next entry this viewer may open: the reader's "Next in reading order"
  // at the chapter's end (web lib/useReadingOrderNext.ts). An empty list for a chapter in no order, or one they may not open.
  app.get('/api/books/:id/reading-orders', async (req) => {
    const { id } = req.params as { id: string };
    return { content: await ordersAfter(id.slice(0, 200), vc(req)) };
  });
}
