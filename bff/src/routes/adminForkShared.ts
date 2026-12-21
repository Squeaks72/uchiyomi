// Fork (Squeaks72/uchiyomi): the few helpers of upstream's routes/admin.ts that the fork's own admin route files
// (adminSeriesTools.ts, adminLibraryMoves.ts, adminUpkeep.ts) need too. They live inside adminRoutes there, where a
// child plugin cannot reach them, so these are the same definitions, kept in step with admin.ts by hand.
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { runsInside } from '../lib/updater';
import { suwayomiConfigured } from '../lib/sources';
import { HIDE_MAX } from '../lib/hiddenChapters';
import { claimWriterFolders } from '../lib/bulkNewest';
import { jobBusy } from './sources';

/** Synchronous two-sided hand-off between updateSeries and destructive route writers (admin.ts claimSeriesWriter). */
export const claimSeriesWriter = (seriesIds: readonly string[], folders: readonly string[]) =>
  claimWriterFolders(folders, jobBusy, () => seriesIds.some((id) => runsInside(id) > 0));

/** 400 rather than a confusing 502 when there is no extension engine (admin.ts needExt). */
export const needExt = (reply: FastifyReply) =>
  suwayomiConfigured() ? null : reply.code(400).send({ error: 'not_configured', message: 'No extension server is configured.' });

/** The numbers of a hide / remove request (admin.ts hideNumbersBody). */
export const hideNumbersBody = z.array(z.number().finite().min(0).max(1e6)).min(1).max(HIDE_MAX);
