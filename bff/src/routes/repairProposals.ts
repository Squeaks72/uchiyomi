/**
 * Repair proposals (2026-12-08, lib/repairProposals.ts): what the unattended nightly Fix everything left for an admin's
 * OK instead of doing -- merges, deletes, renumbers -- listed, approved one by one or all at once, or dismissed.
 *
 * Registered from inside routes/admin.ts, after its `authenticate` + `requireAdmin` hooks, so every route here is
 * admin-only structurally. A proposal names series by title; for an admin who hides 18+ (or whose reach is narrower) a
 * proposal about a series they may not see named reads `proposal.hidden` instead, as Fix everything's own lines do
 * (lib/autofix.ts scrubAutofixRun).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { q } from '../lib/db';
import { userIdOf, roleOf } from '../lib/auth';
import { nameableIds, viewCtxFor, hideAdult } from '../lib/visibility';
import { say, saidOf, englishOf, type Said } from '../lib/said';
import {
  listProposals, proposalSeriesIds, PROPOSAL_STATUSES, type ProposalRow, type ProposalStatus,
} from '../lib/repairProposals';
import { applyProposal, approveProposals, dismissRepairProposal, undoProposal, undoRun } from '../lib/autofix';
import { runJournal, undoCounts, UNDO_DAYS, type JournalRow } from '../lib/repairJournal';
import { nameableDeletedIds } from '../lib/deleteFromLibrary';

/** A proposal on the wire (bff/openapi.yaml RepairProposal). */
export interface ProposalView {
  id: string;
  runId: string | null;
  check: string;
  kind: string;
  targets: ProposalRow['targets'];
  summary: string;
  summarySaid: Said | null;
  createdAt: string;
  status: ProposalStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  result: Record<string, unknown> | null;
  /** 2026-12-14: an applied proposal's changes in the undo journal -- still undoable (`done`), and undone. */
  undo?: { done: number; undone: number };
}

/** One change in a run's undo journal (bff/openapi.yaml RepairJournalEntry). */
export interface JournalView {
  id: string;
  kind: string;
  at: string;
  said: Said | null;
  state: string;
  why: string | null;
}

const HIDDEN = saidOf(say('proposal.hidden'));

async function views(req: FastifyRequest, rows: ProposalRow[]): Promise<ProposalView[]> {
  const ids = [...new Set(rows.flatMap(proposalSeriesIds))];
  const undo = await undoCounts(rows.filter((r) => r.status === 'applied').map((r) => r.id), 'proposal').catch(() => new Map());
  const named = ids.length ? await nameableIds(ids, await viewCtxFor(userIdOf(req), roleOf(req), { hideAdult: hideAdult(req) })) : new Set<string>();
  const who = new Map((await q<{ id: string; username: string | null }>(
    'SELECT id::text AS id, username FROM users WHERE id::text = ANY($1::text[])',
    [[...new Set(rows.map((r) => r.decided_by).filter((x): x is string => !!x))]]).catch(() => [])).map((u) => [u.id, u.username]));
  return rows.map((r) => {
    const shown = proposalSeriesIds(r).every((id) => named.has(id));
    const said = (r.details?.said as Said | undefined) ?? null;
    return {
      id: r.id, runId: r.run_id, check: r.check_id, kind: r.kind, targets: r.targets,
      summary: shown ? r.summary : englishOf(HIDDEN) ?? '', summarySaid: shown ? said : HIDDEN,
      createdAt: new Date(r.created_at).toISOString(), status: r.status,
      decidedBy: r.decided_by ? who.get(r.decided_by) ?? null : null,
      decidedAt: r.decided_at ? new Date(r.decided_at).toISOString() : null,
      result: r.result,
      ...(undo.get(r.id) ? { undo: { done: undo.get(r.id)!.done, undone: undo.get(r.id)!.undone } } : {}),
    };
  });
}

const ID = z.string().regex(/^[0-9a-f-]{36}$/i);

/** A run's journal as an admin reads it: a line naming a series their reach hides reads `proposal.hidden`. */
async function journalViews(req: FastifyRequest, rows: JournalRow[]): Promise<JournalView[]> {
  const ids = [...new Set(rows.flatMap((r) => r.series_ids ?? []))];
  const ctx = ids.length ? await viewCtxFor(userIdOf(req), roleOf(req), { hideAdult: hideAdult(req) }) : null;
  const named = ctx ? await nameableIds(ids, ctx) : new Set<string>();
  // A series deleted from the library (lib/deleteFromLibrary.ts) is judged as its undo snapshot keeps it.
  if (ctx) for (const id of await nameableDeletedIds(ids.filter((x) => !named.has(x)), ctx)) named.add(id);
  return rows.map((r) => ({
    id: r.id, kind: r.kind, at: new Date(r.at).toISOString(),
    said: (r.series_ids ?? []).every((id) => named.has(id)) ? r.said : HIDDEN,
    state: r.state, why: typeof r.result?.why === 'string' ? r.result.why : null,
  }));
}

/** What an undo answers, the same for a run and a proposal. */
function undoReply(reply: import('fastify').FastifyReply, r: Awaited<ReturnType<typeof undoRun>>) {
  if ('notFound' in r) return reply.code(404).send({ error: 'not_found' });
  if ('busy' in r) return reply.code(409).send({ error: 'busy', running: r.busy });
  return { ok: true, ...r };
}

export default async function repairProposalRoutes(app: FastifyInstance) {
  /** The proposals, newest first: `status` narrows them (pending, applied, …); pending ones past 14 days turn stale first. */
  app.get('/api/admin/repair/proposals', async (req, reply) => {
    const qs = z.object({ status: z.enum(PROPOSAL_STATUSES as [ProposalStatus, ...ProposalStatus[]]).optional(), limit: z.coerce.number().int().min(1).max(500).optional() })
      .safeParse(req.query ?? {});
    if (!qs.success) return reply.code(400).send({ error: 'bad_request' });
    const rows = await listProposals(qs.data.status ?? null, qs.data.limit ?? 100);
    return { content: await views(req, rows) };
  });

  /**
   * Approve one: re-validated, then carried out as the nightly would have (lib/autofix.ts applyProposal). 200 with the
   * proposal as it ended -- `applied`, `stale` (the situation moved; nothing was done) or `failed`. 409 `busy` beside a
   * run or a download in its folder (still pending), 409 `decided` when it was decided already, 404 when there is none.
   */
  app.post('/api/admin/repair/proposals/:id/approve', async (req, reply) => {
    const id = ID.safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(404).send({ error: 'not_found' });
    const ctx = await viewCtxFor(userIdOf(req), roleOf(req), { hideAdult: false });
    const r = await applyProposal(id.data, userIdOf(req) ?? null, { req, ctx });
    if ('notFound' in r) return reply.code(404).send({ error: 'not_found' });
    if ('busy' in r) return reply.code(409).send({ error: 'busy', running: r.busy });
    if ('decided' in r) return reply.code(409).send({ error: 'decided', proposal: (await views(req, [r.decided]))[0] });
    return { ok: true, proposal: (await views(req, [r.proposal]))[0] };
  });

  /** Dismiss one: nothing is done, and the nightly does not propose it again for 30 days. */
  app.post('/api/admin/repair/proposals/:id/dismiss', async (req, reply) => {
    const id = ID.safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(404).send({ error: 'not_found' });
    const r = await dismissRepairProposal(id.data, userIdOf(req) ?? null, { req });
    if ('notFound' in r) return reply.code(404).send({ error: 'not_found' });
    if ('decided' in r) return reply.code(409).send({ error: 'decided', proposal: (await views(req, [r.decided]))[0] });
    return { ok: true, proposal: (await views(req, [r.proposal]))[0] };
  });

  /**
   * Approve several, oldest first: `ids`, or every pending one. Each as the single approve; it stops at the first `busy`
   * (the rest stay pending) and says so. 200 with what became of each it reached.
   */
  app.post('/api/admin/repair/proposals/approve-all', async (req, reply) => {
    const b = z.object({ ids: z.array(ID).max(500).optional() }).strict().safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: 'bad_request' });
    const ctx = await viewCtxFor(userIdOf(req), roleOf(req), { hideAdult: false });
    const r = await approveProposals(b.data.ids ?? null, userIdOf(req) ?? null, { req, ctx });
    return { ok: !r.busy, results: r.results, ...(r.busy ? { busy: r.busy } : {}) };
  });

  /**
   * 2026-12-14 (lib/repairJournal.ts): undo what approving a proposal changed. 200 with what was put back, and what could
   * not be and why; 409 `busy` beside a run; 404 when there is no such proposal.
   */
  app.post('/api/admin/repair/proposals/:id/undo', async (req, reply) => {
    const id = ID.safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(404).send({ error: 'not_found' });
    return undoReply(reply, await undoProposal(id.data, userIdOf(req) ?? null, { req }));
  });

  /**
   * A Fix everything run's undo journal: every change it made itself, oldest first, with whether each can still be undone
   * (`done`), was (`undone`), could not be (`failed`, with why) or is past the two weeks undo is kept (`expired`).
   */
  app.get('/api/admin/repair/runs/:id/journal', async (req, reply) => {
    const id = ID.safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(404).send({ error: 'not_found' });
    const rows = await runJournal(id.data);
    return { content: await journalViews(req, rows), undoDays: UNDO_DAYS };
  });

  /** "Undo this run": put back every change the run made itself, newest first. As the proposal's undo answers. */
  app.post('/api/admin/repair/runs/:id/undo', async (req, reply) => {
    const id = ID.safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(404).send({ error: 'not_found' });
    return undoReply(reply, await undoRun(id.data, userIdOf(req) ?? null, { req }));
  });
}
